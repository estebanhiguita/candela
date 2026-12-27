import {
  choose, forgetSensitive, getSeen, listIsCurrent, markSeen, probeTabs, renameTab, saveAndClose, scan,
} from './lib/collect.js';
import { act, archiveIgnored, dayOf, openToday, pickDaily, UNDO_TIME } from './lib/items.js';
import { syncNotes } from './lib/native.js';
import { DEFAULT_SETTINGS, normalizeSite } from './lib/rules.js';
import { load, update } from './lib/store.js';
import { forgetExpired, remember, undo, undoable } from './lib/undo.js';
import { isWeb } from './lib/url.js';

const PAGE = 'ui/dashboard.html';

async function showDashboard(active, view = 'hoy') {
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  if (open) {
    if (!active) return;
    await chrome.tabs.update(open.tabId, { active: true, url: chrome.runtime.getURL(`${PAGE}#${view}`) });
    await chrome.windows.update(open.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: `${PAGE}#${view}`, active });
}

async function refreshBadge() {
  const state = await load();
  const count = openToday(state, Date.now()).length + state.candidates.length;
  await chrome.action.setBadgeBackgroundColor({ color: '#0b6b4f' });
  await chrome.action.setBadgeText({ text: count ? String(count) : '' });
}

/** Everything periodic. Runs every half hour and only does the daily part once a day. */
function tick() {
  return navigator.locks.request('tick', async () => {
    await forgetExpired();
    const active = await chrome.tabs.query({ active: true });
    await markSeen(active.map((tab) => tab.id));
    const { settings, scannedOn } = await load();
    const today = dayOf(Date.now(), settings.morningHour);
    if (scannedOn === today && (await listIsCurrent())) await probeTabs();
    else {
      await scan();
      await update((state) => { state.scannedOn = today; });
    }
    // Read the note first: what was ticked there must not be proposed again.
    await syncNotes();
    await update((state) => {
      archiveIgnored(state, Date.now());
      pickDaily(state, Date.now());
    });
    await syncNotes();
    await refreshBadge();

    const state = await load();
    const something = state.daily.ids.length || state.candidates.length;
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    if (something && state.openedOn !== today && windows.length) {
      await update((s) => { s.openedOn = today; });
      await showDashboard(false);
    }
  });
}

/** When the owner switches tabs, check the one just left while it is still loaded. */
async function onActivated({ tabId, windowId }) {
  const previous = await navigator.locks.request('active', async () => {
    const { active = {} } = await chrome.storage.session.get('active');
    const before = active[windowId];
    await chrome.storage.session.set({ active: { ...active, [windowId]: tabId } });
    return before;
  });
  await markSeen([tabId, previous].filter(Boolean));
  if (!previous || previous === tabId) return;
  const left = await chrome.tabs.get(previous).catch(() => null);
  if (!left?.url || left.active) return;
  await probeTabs((tab) => tab.url === left.url);
}

const handlers = {
  scan: () => scan(),
  async opened() {
    if (!(await listIsCurrent())) await scan();
    await syncNotes();
  },
  sync: () => syncNotes(),
  choose: ({ keys, keep }) => choose(keys, keep === true),
  show: ({ view }) => showDashboard(true, view),
  async close({ approved, keep, waitForSummary }) {
    const { outcome, record } = await saveAndClose(approved, keep, waitForSummary === true);
    // Doing nothing must not replace what can still be undone.
    if (!record.tabs.length && !record.kept.length && !Object.keys(record.items).length) return { ...outcome, undo: null };
    const token = await remember(record);
    // If the worker stops before this, the next periodic check does it.
    setTimeout(() => forgetExpired().then(syncNotes).then(refreshBadge), UNDO_TIME + 2500);
    return { ...outcome, undo: token };
  },
  undoable: () => undoable(),
  async undo({ token }) {
    const opened = await undo(token);
    syncNotes().then(refreshBadge);
    return { done: opened !== null, opened };
  },
  async act({ id, action }) {
    const result = await update((state) => {
      const daily = structuredClone(state.daily);
      const changed = act(state, id, action, Date.now());
      return changed && { ...changed, daily };
    });
    if (!result) return {};
    const { item, change, daily } = result;
    if (action === 'open') {
      if (isWeb(item.url)) await chrome.tabs.create({ url: item.url });
      return {};
    }
    // A line deleted by hand comes back under another id: nothing to return to.
    const token = item.id === id ? await remember({ items: { [id]: change }, daily }) : null;
    syncNotes().then(refreshBadge);
    return { undo: token };
  },
  async settings({ settings }) {
    const sensitive = settings.sensitive.map(normalizeSite).filter(Boolean);
    await update((state) => {
      state.settings = {
        staleDays: Math.min(365, Math.max(1, Math.round(settings.staleDays) || DEFAULT_SETTINGS.staleDays)),
        morningHour: Math.min(23, Math.max(0, Math.round(settings.morningHour) || 0)),
        sensitive: [...new Set(sensitive)],
        shortcuts: settings.shortcuts !== false,
      };
    });
    await forgetSensitive();
  },
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = Object.hasOwn(handlers, message?.type) ? handlers[message.type] : null;
  if (!handler || !sender.url?.startsWith(chrome.runtime.getURL(PAGE))) return false;
  handler(message)
    .then(async (value) => {
      await refreshBadge();
      reply({ ok: true, value });
    })
    .catch(() => reply({ ok: false }));
  return true;
});

chrome.tabs.onActivated.addListener(onActivated);
chrome.tabs.onRemoved.addListener((id) => navigator.locks.request('seen', async () => {
  const seen = await getSeen();
  delete seen[id];
  await chrome.storage.session.set({ seen });
}));
chrome.tabs.onReplaced.addListener(renameTab);
chrome.alarms.onAlarm.addListener(() => tick());
chrome.runtime.onStartup.addListener(() => tick());
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') await showDashboard(true);
  await tick();
});
chrome.alarms.get('tick').then((alarm) => alarm ?? chrome.alarms.create('tick', { periodInMinutes: 30 }));
