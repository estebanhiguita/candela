// Finds the open tab of a page, at the moment it is needed, and takes the owner there.
import { getSeen, markSeen } from './collect.js';
import { lastSeen } from './rules.js';
import { load } from './store.js';
import { oneLine } from './text.js';
import { cleanUrl, isWeb, urlKey } from './url.js';

const addressOf = (tab) => tab.url || tab.pendingUrl;

/**
 * The tab with this address, or null. `keys` are the hashes kept with each page:
 * of its exact address and of the cleaned one. Ids are not used, because Chrome
 * may change them and a tab may have moved on to another page. Of several copies,
 * the one used last.
 */
export async function locate({ keys, title }) {
  const tabs = (await chrome.tabs.query({})).filter((tab) => isWeb(addressOf(tab)));
  const matching = async (address, also = () => true) => {
    const hits = await Promise.all(tabs.map(async (tab) => also(tab) && keys.includes(await urlKey(address(tab)))));
    return tabs.filter((_, at) => hits[at]);
  };
  let found = await matching(addressOf);
  // Its access code may have been renewed. Then the title must also be the same,
  // because different pages can share an address once cleaned.
  if (!found.length) found = await matching((tab) => cleanUrl(addressOf(tab)), (tab) => oneLine(tab.title, 200) === title);
  const seen = await getSeen();
  const now = Date.now();
  return found.sort((a, b) => lastSeen(b, seen, now) - lastSeen(a, seen, now))[0] ?? null;
}

/**
 * A tab that sleeps loads by itself once it is seen. If its window stays covered
 * Chrome leaves it empty, so it is loaded from here.
 */
async function wake(id) {
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (tab?.active && tab.discarded) await chrome.tabs.reload(id).catch(() => {});
}

/** Whether the owner was taken there. */
export async function visit(page) {
  const tab = await locate(page);
  if (!tab) return false;
  try {
    await chrome.tabs.update(tab.id, { active: true });
    const { state } = await chrome.windows.get(tab.windowId);
    await chrome.windows.update(tab.windowId, state === 'minimized' ? { state: 'normal', focused: true } : { focused: true });
  } catch {
    // It closed just now.
    return false;
  }
  await markSeen([tab.id]);
  if (tab.discarded) setTimeout(wake, 1000, tab.id);
  return true;
}

/** Whether some tab of the forgotten list was looked at after the list was made. */
export async function listWasVisited() {
  const { candidates } = await load();
  if (!candidates.length) return false;
  const tabs = new Map((await chrome.tabs.query({})).map((tab) => [tab.id, tab]));
  const seen = await getSeen();
  const now = Date.now();
  return candidates.some((entry) => entry.tabIds.some((id) => tabs.has(id) && lastSeen(tabs.get(id), seen, now) > entry.seenAt));
}
