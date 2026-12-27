import { emptyState } from './items.js';

export async function load() {
  const { state } = await chrome.storage.local.get('state');
  const base = emptyState();
  if (!state) return base;
  return { ...base, ...state, settings: { ...base.settings, ...state.settings } };
}

/** Change the state. The lock is shared by the worker and every open page. */
export function update(change) {
  return navigator.locks.request('state', async () => {
    const state = await load();
    const result = await change(state);
    await chrome.storage.local.set({ state });
    return result;
  });
}
