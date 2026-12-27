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

export async function forget(token) {
  const { undo } = await chrome.storage.session.get('undo');
  if (undo?.token === token) await chrome.storage.session.remove('undo');
}

/** Put the state back as it was. Exported for the tests. */
export function takeBack(state, record, openIds) {
  for (const [id, before] of Object.entries(record.items ?? {})) {
    const item = state.items[id];
    if (!item) continue;
    if (before) Object.assign(item, before, { holdUntil: 0 });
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

async function reopen({ url, windowId, index }) {
  if (!isWeb(url)) return false;
  // Its window may have closed with it.
  const made = await chrome.tabs.create({ url, active: false, windowId, index }).catch(() => null)
    ?? await chrome.tabs.create({ url, active: false }).catch(() => null);
  return Boolean(made);
}

/** Returns how many tabs were opened again, or null when it is too late. */
export function undo(token) {
  // Holding "notes" waits for a write in progress, so no line is left orphaned.
  return exclusive(() => navigator.locks.request('notes', async () => {
    const { undo: record } = await chrome.storage.session.get('undo');
    if (!record || record.token !== token || Date.now() - record.at > UNDO_TIME) return null;
    await chrome.storage.session.remove('undo');
    let opened = 0;
    // Left to right, so each one lands where it was.
    const tabs = [...(record.tabs ?? [])].sort((a, b) => a.index - b.index);
    for (const tab of tabs) if (await reopen(tab)) opened += 1;
    if (opened < tabs.length) throw new Error('not reopened');
    const openIds = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
    await update((state) => takeBack(state, record, openIds));
    return opened;
  }));
}
