// Takes back the last decision. The record lives in session storage, which is
// kept in memory only, because it holds the exact addresses of closed tabs.
import { exclusive } from './collect.js';
import { UNDO_TIME } from './items.js';
import { update } from './store.js';
import { isWeb } from './url.js';

/** Remember how to take back a decision. Only the last one can be. */
export async function remember(record) {
  const token = crypto.randomUUID();
  await chrome.storage.session.set({ undo: { token, at: Date.now(), ...record } });
  return token;
}

const last = async () => (await chrome.storage.session.get('undo')).undo;
const isLive = (record, now) => Boolean(record) && now - record.at <= UNDO_TIME;

/** What can still be taken back, for a window that opens later. */
export async function undoable() {
  const record = await last();
  const left = record ? record.at + UNDO_TIME - Date.now() : 0;
  return left > 0 ? { token: record.token, left } : null;
}

/** Drop the exact addresses as soon as they are no longer useful. */
export async function forgetExpired() {
  const record = await last();
  if (record && !isLive(record, Date.now())) await chrome.storage.session.remove('undo');
}

/** Hand over the record once, judged by when the owner asked. */
const claim = (token) => navigator.locks.request('undo', async () => {
  const record = await last();
  if (record?.token !== token || !isLive(record, Date.now())) return null;
  await chrome.storage.session.remove('undo');
  return record;
});

/** Put the state back as it was. Exported for the tests. */
export function takeBack(state, record, openIds, stay = new Set()) {
  // Any setting changed since is a newer decision.
  const { before: old = {}, after: set = {} } = record.settings ?? {};
  for (const name of Object.keys(old)) {
    if (JSON.stringify(state.settings[name]) === JSON.stringify(set[name])) state.settings[name] = old[name];
  }
  for (const [id, { before, after, recovered }] of Object.entries(record.items ?? {})) {
    const item = state.items[id];
    // It came from a file like this: nobody deleted its line meanwhile.
    if (recovered && item?.gone) {
      delete state.items[id];
      continue;
    }
    // A line deleted by hand meanwhile is a newer decision.
    if (!item || item.gone) continue;
    if (before) {
      // So is any value that changed since, for example a box ticked in the note.
      for (const name of Object.keys(before)) if (item[name] === after[name]) item[name] = before[name];
      item.holdUntil = 0;
    }
    // Its tab never closed, but may still do so if its page is asking.
    else if (stay.has(id)) item.holdUntil = 0;
    // Its line is already in the note, which is never erased from here.
    else if (item.base) Object.assign(item, { archived: true, reason: 'released', holdUntil: 0 });
    else delete state.items[id];
  }
  if (record.daily && record.daily.date === state.daily.date) state.daily.ids = record.daily.ids;
  for (const candidate of record.kept ?? []) {
    delete state.dismissed[candidate.key];
    const known = state.candidates.some((entry) => entry.key === candidate.key);
    if (!known && candidate.tabIds.every((id) => openIds.has(id))) state.candidates.push(candidate);
  }
}

async function reopen({ url, windowId, index, active = false, pinned = false, groupId = -1 }) {
  if (!isWeb(url)) return false;
  // Its window may have closed with it.
  const made = await chrome.tabs.create({ url, active, pinned, windowId, index }).catch(() => null)
    ?? await chrome.tabs.create({ url, active: false }).catch(() => null);
  if (made && groupId >= 0) await chrome.tabs.group({ groupId, tabIds: made.id }).catch(() => {});
  return Boolean(made);
}

/** Returns how many tabs were opened again and how many pages stay saved, or null when it is too late. */
export async function undo(token) {
  const record = await claim(token);
  if (!record) return null;
  // Waiting for a long search must not let these lines reach the note.
  await update((state) => {
    for (const id of Object.keys(record.items ?? {})) {
      if (state.items[id]?.holdUntil) state.items[id].holdUntil = Date.now() + 5 * 60_000;
    }
  });
  // Holding "notes" waits for a write in progress, so no line is left orphaned.
  return exclusive(() => navigator.locks.request('notes', async () => {
    const before = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
    // A page that asked whether to leave it may have closed later, or not at all.
    const stay = new Set((record.tabs ?? []).filter((tab) => before.has(tab.id)).map((tab) => tab.item));
    // The last one closed goes first: each place was noted with the ones before already gone.
    const tabs = (record.tabs ?? []).filter((tab) => !before.has(tab.id)).reverse();
    let opened = 0;
    for (const tab of tabs) if (await reopen(tab)) opened += 1;
    // What was saved stays saved unless every tab is back.
    if (opened < tabs.length) {
      await update((state) => {
        for (const id of Object.keys(record.items ?? {})) if (state.items[id]) state.items[id].holdUntil = 0;
      });
      throw new Error('not reopened');
    }
    const openIds = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
    await update((state) => takeBack(state, record, openIds, stay));
    // Those are still saved, because their tab may yet close.
    return { opened, kept: [...stay].filter((id) => !record.items[id]?.before).length };
  }));
}
