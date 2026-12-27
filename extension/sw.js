import { dismiss, forgetSensitive, getSeen, markSeen, probeTabs, saveAndClose, scan } from './lib/collect.js';
import { act, archiveIgnored, dayOf, pickDaily } from './lib/items.js';
import { syncNotes } from './lib/native.js';
import { DEFAULT_SETTINGS, normalizeSite } from './lib/rules.js';
import { load, update } from './lib/store.js';
import { isWeb } from './lib/url.js';

const PAGE = 'ui/dashboard.html';

async function showDashboard(active, view = 'hoy') {
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  if (open) {
    if (!active) return;
    await chrome.tabs.update(open.tabId, { active: true });
    await chrome.windows.update(open.windowId, { focused: true });
    return;
  }
  await chrome.tabs.create({ url: `${PAGE}#${view}`, active });
}

async function refreshBadge() {
  const { daily, candidates } = await load();
  const count = daily.ids.length + candidates.length;
  await chrome.action.setBadgeBackgroundColor({ color: '#0b6b4f' });
  await chrome.action.setBadgeText({ text: count ? String(count) : '' });
}

/** Everything periodic. Runs every half hour and only does the daily part once a day. */
function tick() {
  return navigator.locks.request('tick', async () => {
    const active = await chrome.tabs.query({ active: true });
    await markSeen(active.map((tab) => tab.id));
    const { settings, scannedOn } = await load();
    const today = dayOf(Date.now(), settings.morningHour);
    if (scannedOn === today) await probeTabs(await chrome.tabs.query({}), settings);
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
  const { settings } = await load();
  const twins = (await chrome.tabs.query({})).filter((tab) => tab.url === left.url);
  await probeTabs(twins, settings);
}

const handlers = {
  scan: () => scan(),
  sync: () => syncNotes(),
  dismiss: ({ key }) => dismiss(key),
  async close({ approved, waitForSummary }) {
    const outcome = await saveAndClose(approved, waitForSummary === true);
    syncNotes().then(refreshBadge);
    return outcome;
  },
  async act({ id, action }) {
    const item = await update((state) => act(state, id, action, Date.now()));
    if (action === 'open' && item && isWeb(item.url)) await chrome.tabs.create({ url: item.url });
    syncNotes();
  },
  async settings({ settings }) {
    const sensitive = settings.sensitive.map(normalizeSite).filter(Boolean);
    await update((state) => {
      state.settings = {
        staleDays: Math.min(365, Math.max(1, Math.round(settings.staleDays) || DEFAULT_SETTINGS.staleDays)),
        morningHour: Math.min(23, Math.max(0, Math.round(settings.morningHour) || 0)),
        sensitive: [...new Set(sensitive)],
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
// Chrome gives a tab a new id when it unloads it.
chrome.tabs.onReplaced.addListener((added, removed) => navigator.locks.request('seen', async () => {
  const seen = await getSeen();
  if (seen[removed]) seen[added] = seen[removed];
  delete seen[removed];
  await chrome.storage.session.set({ seen });
}));
chrome.action.onClicked.addListener(() => showDashboard(true));
chrome.alarms.onAlarm.addListener(tick);
chrome.runtime.onStartup.addListener(tick);
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason === 'install') await showDashboard(true);
  await tick();
});
chrome.alarms.get('tick').then((alarm) => alarm ?? chrome.alarms.create('tick', { periodInMinutes: 30 }));
