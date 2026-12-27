// Tabs that nobody has used for a while: which can sleep, and putting them to
// sleep. chrome.tabs.discard() with an id protects nothing, not even pinned tabs
// or half-written text, so every rule has to be checked here.
import { exclusive, getSeen, groupByUrl, isFresh, PROBE, readTabs, saveAndClose, toCandidate } from './collect.js';
import { probe } from './probe.js';
import { DAY, exclusion, lastSeen } from './rules.js';
import { load } from './store.js';
import { guess, oneLine } from './text.js';
import { hostOf, isWeb, urlKey } from './url.js';

/** Unused for this long. */
export const IDLE = 60 * 60_000;
/** The same rules as for closing, but in hours instead of days. */
const soon = (settings) => ({ ...settings, staleDays: IDLE / DAY });

const heardLately = (tab, heard, now) => now - (heard[tab.id] ?? 0) < IDLE;
const maySleep = (tab, context) => !tab.discarded && tab.autoDiscardable !== false && !exclusion(tab, context);

/** Runs inside every frame. Whether the page is in a call, plays something or may notify. */
export async function inspectUse() {
  for (const el of document.querySelectorAll('audio, video')) {
    if (el.srcObject?.active || (!el.paused && !el.muted)) return true;
  }
  if (document.pictureInPictureElement || globalThis.Notification?.permission === 'granted') return true;
  // A silent call shows nothing else, but it needed one of these.
  for (const name of ['microphone', 'camera']) {
    const answer = await navigator.permissions?.query({ name }).catch(() => null);
    if (answer?.state === 'granted') return true;
  }
  return false;
}

/** Not being able to tell counts as being in use. A frozen page cannot be. */
async function inUse(tab, timeout = 2000) {
  if (tab.frozen) return false;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, timeout, null); });
  try {
    const run = chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: inspectUse });
    const answers = await Promise.race([run, late]);
    return !answers?.length || answers.some(({ result }) => result !== false);
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}

/** What an unreadable page can still be called. Chrome fills a missing title with the address. That may carry a token. */
function nameOf(tab) {
  const title = oneLine(tab.title ?? '', 200);
  const host = hostOf(tab.url);
  const address = isWeb(title) || (!/\s/.test(title) && title.startsWith(host.replace(/^www\./, '')));
  return title && !address ? title : host;
}

/**
 * The tabs that may sleep, the least recently used first. `why` tells what
 * keeps one out of the automatic step: "unknown" writing or "used" pages.
 * Those with something written are only counted.
 */
export const findIdle = (heard) => exclusive(() => listIdle(heard));

async function listIdle(heard) {
  const { settings, candidates, dismissed } = await load();
  const tabs = await chrome.tabs.query({});
  const now = Date.now();
  const context = { seen: await getSeen(), now, settings: soon(settings) };
  const idle = tabs.filter((tab) => maySleep(tab, context));
  const addresses = new Set(idle.map((tab) => tab.url));
  const same = tabs.filter((tab) => addresses.has(tab.url));
  await readTabs(same, settings);
  const seen = await getSeen();
  const everyone = await groupByUrl(same);
  const groups = await groupByUrl(idle);
  const stored = await chrome.storage.local.get([...groups.keys()].map((key) => PROBE + key));
  const kept = new Set(candidates.filter((c) => c.keep).map((c) => c.key));
  let drafts = 0;
  const pages = await Promise.all([...groups].map(async ([key, group]) => {
    const record = stored[PROBE + key];
    const fresh = isFresh(record, everyone.get(key), seen, now);
    if (fresh && record.state === 'draft') {
      drafts += group.length;
      return null;
    }
    const seenAt = Math.max(...group.map((tab) => lastSeen(tab, seen, now)));
    if (!fresh) {
      const title = nameOf(group[0]);
      return { key, tabIds: group.map((tab) => tab.id), title, url: group[0].url, seenAt, ...guess({ url: group[0].url, title }), why: 'unknown', closable: false };
    }
    const used = group.some((tab) => heardLately(tab, heard, now)) || (await Promise.all(group.map((tab) => inUse(tab)))).includes(true);
    // What the owner chose to leave open is not offered for closing.
    const closable = !used && !kept.has(key) && !(dismissed[key] >= seenAt);
    return { ...(await toCandidate(key, group, record.page, seenAt)), why: used ? 'used' : '', closable };
  }));
  return { pages: pages.filter(Boolean).sort((a, b) => a.seenAt - b.seenAt), drafts };
}

/**
 * Put these tabs to sleep, checking each one at the last moment. `asked` marks
 * the ones the owner chose knowing that they could not be checked. `still` tells,
 * right before each one, whether there is a reason to go on.
 */
export const putToSleep = (wanted, heard, still = async () => true) => exclusive(async () => {
  const slept = [];
  for (const { id, key, asked } of wanted) {
    const { settings } = await load();
    const allowed = async () => {
      const tab = await chrome.tabs.get(id).catch(() => null);
      const context = { seen: await getSeen(), now: Date.now(), settings: soon(settings) };
      return tab && maySleep(tab, context) && (await urlKey(tab.url)) === key ? tab : null;
    };
    const tab = await allowed();
    if (!tab) continue;
    if (!asked && (heardLately(tab, heard, Date.now()) || await inUse(tab))) continue;
    let { state } = tab.frozen ? { state: 'unknown' } : await probe(tab);
    if (state === 'unknown') {
      const record = (await chrome.storage.local.get(PROBE + key))[PROBE + key];
      // A page that is loaded and does not answer may have changed by itself.
      if (record?.state === 'draft') state = 'draft';
      else if (tab.frozen && isFresh(record, [tab], await getSeen(), Date.now())) state = record.state;
    }
    if (state === 'draft' || (state !== 'clean' && !asked)) continue;
    if (!(await still())) break;
    // Reading the page took a moment, enough for the owner to come back to it.
    if (!(await allowed())) continue;
    const done = await chrome.tabs.discard(id).catch(() => null);
    if (done?.discarded) slept.push(nameOf(tab));
  }
  return slept;
});

/** Save these pages and close their tabs, on the same path as the forgotten ones. */
export async function closeIdle(approved, waitForSummary, heard) {
  const { pages } = await findIdle(heard);
  const candidates = pages.filter((page) => page.closable).map(({ why, closable, ...candidate }) => candidate);
  return saveAndClose(approved, [], waitForSummary, { candidates, adapt: soon });
}
