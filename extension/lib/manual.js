// Saves the tabs that the owner points at, without waiting for them to be
// forgotten. It is their decision, so being active, recent, pinned or playing
// does not stop it. What they may be writing still does.
import { closeTab, exclusive, getSeen, PROBE, toCandidate } from './collect.js';
import { saveByHand, UNDO_TIME } from './items.js';
import { probe } from './probe.js';
import { isSensitive, lastSeen } from './rules.js';
import { load, update } from './store.js';
import { nameOf, oneLine } from './text.js';
import { isWeb, urlKey } from './url.js';

/** Where the tab is, or where it is going when it has not arrived anywhere yet. */
const addressOf = (tab) => (isWeb(tab.url) ? tab.url : tab.pendingUrl);

/** The tab, giving a page that is about to finish loading a moment to do it. */
async function settled(id) {
  for (let n = 0; ; n += 1) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (tab?.status !== 'loading' || tab.discarded || n >= 15) return tab;
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
}

/** What can be told about a page. `why` is the reason to leave its tab open, if any. */
async function look(tab, key, settings) {
  // Never looked into, so nobody knows whether something is being written there.
  if (isSensitive(addressOf(tab), settings.sensitive)) return { why: 'private' };
  if (!isWeb(tab.url) || (tab.pendingUrl && tab.pendingUrl !== tab.url)) return { why: 'unknown' };
  let answer;
  if (tab.discarded || tab.frozen || tab.status !== 'complete') {
    // It cannot answer now, but it did when the owner left it.
    const record = (await chrome.storage.local.get(PROBE + key))[PROBE + key];
    if (record && lastSeen(tab, await getSeen(), Date.now()) <= record.at) answer = record;
  } else answer = await probe(tab);
  const { state = 'unknown', page } = answer ?? {};
  return { why: state === 'clean' ? '' : state, page };
}

async function describe(tab, key, page) {
  const known = page ?? { title: nameOf({ ...tab, url: addressOf(tab) }), text: '' };
  const made = await toCandidate(key, [{ id: tab.id, url: addressOf(tab) }], known, Date.now());
  // Nothing to summarize, nor to count its words.
  if (!made.text) Object.assign(made, { ai: 'settled', text: '' });
  if (!page && made.kind === 'leer') made.minutes = 0;
  // The list of forgotten pages may already have its summary.
  const old = (await load()).candidates.find((entry) => entry.key === key);
  if (old?.ai !== 'settled' || old.text !== made.text || old.title !== made.title) return made;
  const { summary, noSummary, kind, task, minutes, ai } = old;
  return { ...made, summary, noSummary, kind, task, minutes, ai };
}

/** Closing the only tab would close its window: a new one takes its place. */
async function keepWindow(tab) {
  const others = (await chrome.tabs.query({ windowId: tab.windowId })).filter(({ id }) => id !== tab.id);
  if (others.length) return { ok: true };
  const made = await chrome.tabs.create({ windowId: tab.windowId, active: false }).catch(() => null);
  return { ok: Boolean(made), id: made?.id };
}

/** Why it could not be closed, or nothing when it was. */
async function shut(id, key, settings, record, item) {
  // Saving took a moment, enough to write something or to go elsewhere.
  const now = await chrome.tabs.get(id).catch(() => null);
  if (!now || (await urlKey(addressOf(now) ?? '')) !== key) return 'moved';
  const { why } = await look(now, key, settings);
  if (why) return why;
  const spare = await keepWindow(now);
  if (!spare.ok) return 'only';
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab || tab.url !== now.url) {
    if (tab && spare.id) await chrome.tabs.remove(spare.id).catch(() => {});
    return 'moved';
  }
  const { windowId, index, active, pinned, groupId } = tab;
  record.tabs.push({ id, item, url: tab.url, windowId, index, active, pinned, groupId });
  // If it asks, the new tab stays: answering yes later would close the window.
  return await closeTab(id) ? '' : 'asks';
}

/**
 * Save these tabs, one entry per page, and close them if `close` is set. `wanted`
 * holds the id of each tab and the address that the owner was looking at.
 * Returns what happened to each one and how to take it back.
 */
export const saveTabs = (wanted, close, waitForSummary) => exclusive(async () => {
  const results = [];
  const record = { items: {}, tabs: [], kept: [] };
  for (const { id, url } of wanted) {
    const result = { title: '', saved: false, closed: false, private: false, known: '', why: '' };
    results.push(result);
    try {
      const { settings } = await load();
      const tab = await settled(id);
      const address = tab && addressOf(tab);
      if (!tab || (url && address !== url)) {
        result.why = 'gone';
        continue;
      }
      if (!isWeb(address) || tab.incognito) {
        result.why = 'internal';
        continue;
      }
      const key = await urlKey(address);
      const { why, page } = await look(tab, key, settings);
      const candidate = await describe(tab, key, page);
      result.title = candidate.title;
      const { item, change, known } = await update((state) => saveByHand(state, candidate, Date.now(), waitForSummary));
      if (!(await load()).items[item.id]) throw new Error('not saved');
      record.items[item.id] = { ...change, before: item.id in record.items ? record.items[item.id].before : change.before };
      Object.assign(result, { saved: true, known, private: why === 'private', why: close ? why : '' });
      if (!close || why) continue;
      result.why = await shut(id, key, settings, record, item.id);
      result.closed = !result.why;
    } catch {
      // Whatever failed, its tab is still open.
      result.why = 'failed';
    }
  }
  const closed = new Set(results.flatMap((result, at) => (result.closed ? [wanted[at].id] : [])));
  await update((state) => {
    for (const id of Object.keys(record.items)) if (state.items[id]) state.items[id].holdUntil = Date.now() + UNDO_TIME + 2000;
    for (const entry of state.candidates) entry.tabIds = entry.tabIds.filter((id) => !closed.has(id));
    state.candidates = state.candidates.filter((entry) => entry.tabIds.length);
  }).catch(() => {});
  return { results, record };
});

// --- Telling it ---------------------------------------------------------------

const OPEN = {
  draft: ['tiene algo escrito sin enviar', 'tienen algo escrito sin enviar'],
  unknown: ['no se pudo comprobar si tiene algo escrito', 'no se pudo comprobar si tienen algo escrito'],
  private: ['ahí no se mira si escribiste algo', 'ahí no se mira si escribiste algo'],
  asks: ['la página pide confirmar antes de cerrarse', 'sus páginas piden confirmar antes de cerrarse'],
  moved: ['cambió mientras se guardaba', 'cambiaron mientras se guardaban'],
  only: ['es la única de su ventana', 'son las únicas de su ventana'],
};
const NOT_SAVED = {
  internal: 'Las páginas de Chrome, los archivos y esta extensión no se pueden guardar.',
  gone: 'La pestaña cambió o se cerró antes de guardarla. No se guardó nada.',
};

function tellOne({ title, saved, closed, private: hidden, known, why }) {
  const name = `«${oneLine(title, 60)}»`;
  if (!saved) return NOT_SAVED[why] ?? `No se pudo guardar ${name}. Sigue abierta; inténtalo de nuevo.`;
  const done = known === 'back' ? 'Volvió a pendientes' : known ? 'Ya estaba guardada y se actualizó' : 'Guardada';
  if (closed) return known ? `${done}. Se cerró ${name}.` : `Guardada y cerrada: ${name}.`;
  const only = hidden ? ' Solo el título y la dirección, porque es un sitio privado.' : '';
  // Asked to stay open, or left open against what was asked.
  if (!why) return `${done}, sigue abierta: ${name}.${only}`;
  return `${done}: ${name}.${only} Sigue abierta porque ${OPEN[why]?.[0] ?? 'algo falló al cerrarla'}.`;
}

/** One message for everything, and whether something did not go as asked. */
export function tell(results, close) {
  const trouble = results.some((result) => !result.saved || (close && !result.closed));
  if (results.length === 1) return { text: tellOne(results[0]), trouble };
  const parts = [];
  const add = (list, one, many) => list.length && parts.push(list.length === 1 ? `1 ${one}.` : `${list.length} ${many}.`);
  const saved = results.filter((result) => result.saved);
  add(saved.filter((result) => result.closed), 'guardada y cerrada', 'guardadas y cerradas');
  add(saved.filter((result) => !result.closed && !result.why), 'guardada, sigue abierta', 'guardadas, siguen abiertas');
  for (const why of new Set(saved.filter((result) => result.why).map((result) => result.why))) {
    const list = saved.filter((result) => result.why === why);
    const [one, many] = OPEN[why] ?? ['algo falló al cerrarla', 'algo falló al cerrarlas'];
    add(list, `guardada, sigue abierta: ${one}`, `guardadas, siguen abiertas: ${many}`);
  }
  const hidden = saved.filter((result) => result.private).length;
  if (hidden) parts.push(`De ${hidden === 1 ? 'un sitio privado' : `${hidden} sitios privados`}, solo el título y la dirección.`);
  const lost = results.filter((result) => !result.saved);
  add(lost.filter((result) => result.why === 'internal'), 'no se puede guardar: es de Chrome, un archivo o de esta extensión', 'no se pueden guardar: son de Chrome, archivos o de esta extensión');
  add(lost.filter((result) => result.why === 'gone'), 'cambió o se cerró antes de guardarla', 'cambiaron o se cerraron antes de guardarlas');
  add(lost.filter((result) => !['internal', 'gone'].includes(result.why)), 'no se pudo guardar y sigue abierta', 'no se pudieron guardar y siguen abiertas');
  return { text: parts.join(' '), trouble };
}

// The last answer, kept in memory only: after a right click there is no screen of
// ours, so the icon shows a sign and the next window that opens tells it.

export async function announce({ text, trouble, token }) {
  // Something that went wrong and nobody has seen is not lost behind the next answer.
  const { saved } = await chrome.storage.session.get('saved');
  const missed = saved?.trouble && !saved.seen ? saved.last : '';
  await chrome.storage.session.set({ saved: {
    at: Date.now(), seen: false, last: trouble || !missed ? text : missed,
    text: missed && missed !== text ? `${text} Antes: ${missed}` : text, trouble: trouble || Boolean(missed), token,
  } });
}

/** What the icon still has to show. What went wrong stays until somebody sees it. */
export async function announced() {
  const { saved } = await chrome.storage.session.get('saved');
  if (!saved) return null;
  const recent = Date.now() - saved.at <= UNDO_TIME;
  if (saved.trouble ? !saved.seen : recent) return saved;
  if (!recent) await chrome.storage.session.remove('saved');
  return null;
}

export async function wasSeen(at) {
  const { saved } = await chrome.storage.session.get('saved');
  if (saved?.at === at) await chrome.storage.session.set({ saved: { ...saved, seen: true } });
}

export async function takenBack(token) {
  const { saved } = await chrome.storage.session.get('saved');
  if (saved?.token === token) await chrome.storage.session.remove('saved');
}

// --- The menu of the tab strip -------------------------------------------------

const MENU = { 'save-close': 'Guardar y cerrar', save: 'Guardar sin cerrar' };

/** Chrome keeps these between sessions. Before Chrome 150 tabs have no such menu. */
export async function makeMenu() {
  await chrome.contextMenus.removeAll();
  for (const [id, title] of Object.entries(MENU)) {
    try {
      chrome.contextMenus.create({ id, title, contexts: ['tab'] }, () => chrome.runtime.lastError);
    } catch {
      return;
    }
  }
}

/**
 * The tabs meant by a click on the menu. Chrome only gives the one that was
 * clicked; as with its own items, if it is selected, so are the others meant.
 */
export async function pointedAt(tab) {
  if (!tab?.highlighted) return tab ? [tab] : [];
  const all = await chrome.tabs.query({ windowId: tab.windowId, highlighted: true });
  return all.some(({ id }) => id === tab.id) ? all : [tab];
}

export const isMenu = (id) => Object.hasOwn(MENU, id);
export const wanted = (tabs) => tabs.map((tab) => ({ id: tab.id, url: addressOf(tab) }));
