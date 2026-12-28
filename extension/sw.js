import {
  choose, forgetSensitive, getSeen, listIsCurrent, markSeen, probeTabs, renameTab, saveAndClose, scan,
} from './lib/collect.js';
import { act, archiveIgnored, dayOf, openToday, pickDaily, UNDO_TIME } from './lib/items.js';
import { recover } from './lib/copy.js';
import { syncNotes } from './lib/native.js';
import { closeIdle, findIdle } from './lib/idle.js';
import {
  announce, announced, isMenu, makeMenu, pointedAt, saveTabs, takenBack, tell, wanted, wasSeen,
} from './lib/manual.js';
import { DISMISSED } from './lib/memory.js';
import { changeMemory, closeNow, memoryNow, sleepNow, watch } from './lib/optimizer.js';
import { DEFAULT_SETTINGS, normalizeSite } from './lib/rules.js';
import { load, update } from './lib/store.js';
import { forgetExpired, remember, undo, undoable } from './lib/undo.js';
import { isWeb } from './lib/url.js';
import { listWasVisited, locate, visit } from './lib/visit.js';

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
  // After saving by hand there may be no screen of ours to tell it.
  const news = await announced();
  if (news) {
    await chrome.action.setTitle({ title: `Pestañas: ${news.text}` });
    await chrome.action.setBadgeTextColor({ color: '#ffffff' });
    await chrome.action.setBadgeBackgroundColor({ color: news.trouble ? '#c92a12' : '#0a6b48' });
    await chrome.action.setBadgeText({ text: news.trouble ? '!' : '✓' });
    return;
  }
  const { notice, report } = await memoryNow();
  const urgent = Boolean(notice || report);
  await chrome.action.setTitle({ title: urgent ? 'Pestañas: la memoria del Mac' : 'Pestañas' });
  await chrome.action.setBadgeTextColor({ color: urgent ? '#3d0a1c' : '#ffffff' });
  if (urgent) {
    await chrome.action.setBadgeBackgroundColor({ color: '#ffd23f' });
    await chrome.action.setBadgeText({ text: '!' });
    return;
  }
  const state = await load();
  const count = openToday(state, Date.now()).length + state.candidates.length;
  await chrome.action.setBadgeBackgroundColor({ color: '#7a1f33' });
  await chrome.action.setBadgeText({ text: count ? String(count) : '' });
}

/** Looks at the memory. What is new opens in the background, never over what the owner is doing. */
const checkMemory = (options) => watch(async (news) => {
  await refreshBadge();
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  if (news && windows.length) await showDashboard(false, 'memoria');
}, options).catch(() => {});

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

/** Keep what can be undone and prepare what comes after. */
async function closed({ outcome, record }) {
  // Doing nothing must not replace what can still be undone.
  if (!record.tabs.length && !record.kept.length && !Object.keys(record.items).length && !record.settings) return { ...outcome, undo: null };
  const token = await remember(record);
  // If the worker stops before this, the next periodic check does it.
  setTimeout(() => forgetExpired().then(syncNotes).then(refreshBadge), UNDO_TIME + 2500);
  return { ...outcome, undo: token };
}

/** Save what the owner pointed at. The answer is stored, for the icon and for every window. */
async function saveNow(tabs, close) {
  const { summaries } = await chrome.storage.local.get('summaries');
  const { state } = await memoryNow();
  // Chrome's model needs a lot of memory.
  const waitForSummary = summaries === true && !['tight', 'limit'].includes(state);
  const { results, record } = await saveTabs(wanted(tabs.length ? tabs : [{ id: -1 }]), close, waitForSummary);
  const { undo: token } = await closed({ outcome: {}, record });
  await announce({ ...tell(results, close), token });
  await refreshBadge();
}

const handlers = {
  scan: () => scan(),
  async opened() {
    if (!(await listIsCurrent())) await scan();
    await syncNotes();
  },
  // Back in the extension: what was visited meanwhile is no longer forgotten.
  async returned() {
    if (!(await listIsCurrent()) || await listWasVisited()) await scan();
  },
  locate: async ({ page }) => Boolean(await locate(page)),
  visit: ({ page }) => visit(page),
  async open({ url }) {
    if (isWeb(url)) await chrome.tabs.create({ url });
  },
  sync: () => syncNotes(),
  choose: ({ keys, keep }) => choose(keys, keep === true),
  show: ({ view }) => showDashboard(true, view),
  async close({ approved, keep, waitForSummary }) {
    return closed(await saveAndClose(approved, keep, waitForSummary === true));
  },
  memory: () => checkMemory(),
  idle: async () => findIdle((await memoryNow()).heard),
  sleep: ({ tabs }) => sleepNow(tabs),
  async closeIdle({ approved, waitForSummary }) {
    const done = await new Promise((answer, fail) => {
      closeNow((heard) => closeIdle(approved, waitForSummary === true, heard), answer).then(refreshBadge, fail);
    });
    return closed(done);
  },
  quiet: ({ what }) => changeMemory((memory) => (what === 'report'
    ? { ...memory, report: null } : { ...memory, notice: 0, quietUntil: Date.now() + DISMISSED })),
  chromeMemory: () => chrome.tabs.create({ url: 'chrome://settings/performance' }).then(() => {}),
  async undoable() {
    const [left, news] = [await undoable(), await announced()];
    return { undo: left, news };
  },
  seen: ({ at }) => wasSeen(at),
  save: ({ tab, close }) => saveNow([tab], close === true),
  async undo({ token }) {
    const back = await undo(token);
    await takenBack(token);
    syncNotes().then(refreshBadge);
    return { done: back !== null, ...back };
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
  async recover({ copy }) {
    const done = await update((state) => recover(state, copy, Date.now()));
    const answer = await closed(done);
    // As when changing them by hand.
    if (done.outcome.sites) await forgetSensitive();
    if (done.record.settings) checkMemory();
    return answer;
  },
  async settings({ settings }) {
    const sensitive = settings.sensitive.map(normalizeSite).filter(Boolean);
    await update((state) => {
      state.settings = {
        staleDays: Math.min(365, Math.max(1, Math.round(settings.staleDays) || DEFAULT_SETTINGS.staleDays)),
        morningHour: Math.min(23, Math.max(0, Math.round(settings.morningHour) || 0)),
        sensitive: [...new Set(sensitive)],
        shortcuts: settings.shortcuts !== false,
        optimizer: settings.optimizer !== false,
        autoSleep: settings.autoSleep !== false,
      };
    });
    await forgetSensitive();
    checkMemory();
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

chrome.contextMenus.onClicked.addListener(async ({ menuItemId }, tab) => {
  if (isMenu(menuItemId)) await saveNow(await pointedAt(tab), menuItemId === 'save-close');
});
chrome.tabs.onActivated.addListener(onActivated);
chrome.tabs.onRemoved.addListener((id) => navigator.locks.request('seen', async () => {
  const seen = await getSeen();
  delete seen[id];
  await chrome.storage.session.set({ seen });
}));
chrome.tabs.onReplaced.addListener(renameTab);
chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name === 'tick') await tick();
  // Looks never pile up behind a long one.
  await checkMemory({ ifAvailable: true });
});
chrome.runtime.onStartup.addListener(() => tick().then(() => checkMemory()));
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await makeMenu().catch(() => {});
  if (reason === 'install') await showDashboard(true);
  await tick();
  await checkMemory();
});
chrome.alarms.get('tick').then((alarm) => alarm ?? chrome.alarms.create('tick', { periodInMinutes: 30 }));
