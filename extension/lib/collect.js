// Finds forgotten tabs, and closes them only on request and once saved.
import { saveCandidate, UNDO_TIME } from './items.js';
import { probe } from './probe.js';
import { DAY, exclusion, isReadable, isSensitive, lastSeen } from './rules.js';
import { load, update } from './store.js';
import { guess, oneLine } from './text.js';
import { cleanUrl, hostOf, urlKey, wasTrimmed } from './url.js';

export const PROBE = 'probe:';
const CLOSE_WAIT = 5000;

/** Reading tabs, closing them and forgetting them never overlap. */
export const exclusive = (work) => navigator.locks.request('tabs', work);

export async function getSeen() {
  return (await chrome.storage.session.get('seen')).seen ?? {};
}

/** Remember that these tabs were on screen just now. */
export function markSeen(ids) {
  return navigator.locks.request('seen', async () => {
    const seen = await getSeen();
    for (const id of ids) seen[id] = Date.now();
    await chrome.storage.session.set({ seen });
  });
}

export async function groupByUrl(tabs) {
  const groups = new Map();
  for (const tab of tabs) {
    const key = await urlKey(tab.url);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(tab);
  }
  return groups;
}

export const isFresh = (record, tabs, seen, now) =>
  Boolean(record) && tabs.every((tab) => lastSeen(tab, seen, now) <= record.at);

/**
 * Look into tabs right after the owner leaves them, while still loaded: Chrome
 * unloads tabs long before three days pass, and an unloaded page cannot be
 * checked. The answer stays valid until some tab with that address is seen again.
 */
export function probeTabs(filter = () => true) {
  return exclusive(async () => {
    const { settings } = await load();
    await readTabs((await chrome.tabs.query({})).filter(filter), settings);
  });
}

export async function readTabs(tabs, settings) {
  const seen = await getSeen();
  const groups = [...(await groupByUrl(tabs.filter((tab) => isReadable(tab, settings))))];
  const stored = await chrome.storage.local.get(groups.map(([key]) => PROBE + key));
  const work = groups.filter(([key, group]) =>
    !group.some((tab) => tab.active) && !isFresh(stored[PROBE + key], group, seen, Date.now()));
  for (let at = 0; at < work.length; at += 5) {
    await Promise.all(work.slice(at, at + 5).map(async ([key, group]) => {
      const started = Date.now();
      const answers = await Promise.all(group.map((tab) => probe(tab)));
      if (answers.some((answer) => answer.state === 'unknown')) {
        await chrome.storage.local.remove(PROBE + key);
        return;
      }
      const draft = answers.some((answer) => answer.state === 'draft');
      const record = draft ? { at: started, state: 'draft' } : { at: started, ...answers[0] };
      await chrome.storage.local.set({ [PROBE + key]: record });
    }));
  }
}

/**
 * Forget what was read from tabs that closed. It waits a day, because after a
 * crash the tabs come back a while later and can no longer be checked. What is
 * open but may not be read is forgotten at once. Returns what was forgotten.
 */
async function pruneProbes(tabs, settings, wait = DAY) {
  const readable = await groupByUrl(tabs.filter((tab) => isReadable(tab, settings)));
  const open = await groupByUrl(tabs.filter((tab) => tab.url));
  const all = await chrome.storage.local.getKeys();
  const { missing = {} } = await chrome.storage.local.get('missing');
  const { dismissed } = await load();
  const known = [...all.filter((n) => n.startsWith(PROBE)).map((n) => n.slice(PROBE.length)), ...Object.keys(dismissed)];
  const now = Date.now();
  const still = {};
  const old = new Set();
  for (const key of known) {
    if (readable.has(key)) continue;
    const since = missing[key] ?? now;
    if (open.has(key) || now - since >= wait) old.add(key);
    else still[key] = since;
  }
  await chrome.storage.local.remove([...old].map((key) => PROBE + key));
  await chrome.storage.local.set({ missing: still });
  return old;
}

export async function toCandidate(key, tabs, page, seenAt) {
  const url = cleanUrl(tabs[0].url);
  // Chrome fills a missing tab title with the address, which may carry a token.
  const title = oneLine(page.title, 200) || hostOf(url);
  return {
    key, cleanKey: await urlKey(url), trimmed: wasTrimmed(tabs[0].url), url, title, tabIds: tabs.map((tab) => tab.id), seenAt, words: page.words, text: page.text,
    summary: oneLine(page.description, 280), noSummary: true, ai: 'pending',
    ...guess({ url, title, words: page.words }),
  };
}

export const scan = () => exclusive(findForgotten);

async function findForgotten() {
  const tabs = await chrome.tabs.query({});
  const { settings } = await load();
  await readTabs(tabs, settings);
  const readable = await groupByUrl(tabs.filter((tab) => isReadable(tab, settings)));
  const forgotten = await pruneProbes(tabs, settings);

  const seen = await getSeen();
  const now = Date.now();
  const stored = await chrome.storage.local.get([...readable.keys()].map((key) => PROBE + key));
  const found = [];
  const skipped = { draft: 0, unknown: 0 };
  for (const [key, group] of readable) {
    const stale = group.filter((tab) => !exclusion(tab, { seen, now, settings }));
    if (!stale.length) continue;
    const record = stored[PROBE + key];
    if (!isFresh(record, group, seen, now)) skipped.unknown += stale.length;
    else if (record.state === 'draft') skipped.draft += stale.length;
    else found.push(await toCandidate(key, stale, record.page, Math.max(...stale.map((t) => lastSeen(t, seen, now)))));
  }
  const open = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
  await update((state) => {
    const before = new Map(state.candidates.map((candidate) => [candidate.key, candidate]));
    for (const key of forgotten) delete state.dismissed[key];
    state.candidates = found
      .map((candidate) => ({ ...candidate, tabIds: candidate.tabIds.filter((id) => open.has(id)) }))
      .filter((candidate) => candidate.tabIds.length && !(state.dismissed[candidate.key] >= candidate.seenAt))
      .map((candidate) => {
        const old = before.get(candidate.key);
        candidate.keep = old?.keep === true;
        return old?.text === candidate.text && old.title === candidate.title ? { ...old, tabIds: candidate.tabIds, seenAt: candidate.seenAt } : candidate;
      });
    state.skipped = skipped;
  });
}

/** Check again, at the moment of closing, that nothing changed since the list was shown. */
async function stillClosable(id, key, settings) {
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (!tab || (await urlKey(tab.url ?? '')) !== key) return false;
  const seen = await getSeen();
  if (exclusion(tab, { seen, now: Date.now(), settings })) return false;
  if (tab.discarded || tab.frozen || tab.status !== 'complete') {
    const record = (await chrome.storage.local.get(PROBE + key))[PROBE + key];
    return record?.state === 'clean' && lastSeen(tab, seen, Date.now()) <= record.at;
  }
  return (await probe(tab)).state === 'clean';
}

/**
 * Save and close what the owner approved. `approved` lists the exact tabs that
 * were on screen, so anything found later is never closed. `keep` lists what was
 * on screen and stays open. `other` replaces the list of forgotten pages, and
 * adapts how long a tab must have been unused.
 */
export const saveAndClose = (approved, keep, waitForSummary, other) =>
  exclusive(() => closeApproved(approved, keep, waitForSummary, other));

async function closeApproved(approved, keep, waitForSummary, other) {
  const outcome = { saved: 0, closed: 0, kept: 0, handled: 0 };
  // Unticked in another window after this list was drawn: that wins.
  const unticked = (await load()).candidates.filter((c) => c.keep).map((c) => c.key);
  const spared = approved.map(({ key }) => key).filter((key) => unticked.includes(key));
  const record = { items: {}, tabs: [], kept: await dismiss([...keep, ...spared]) };
  for (const { key, tabIds } of approved) {
    const state = await load();
    const settings = other ? other.adapt(state.settings) : state.settings;
    const candidate = (other ?? state).candidates.find((entry) => entry.key === key && !spared.includes(key) && !entry.keep);
    // Another window already dealt with it.
    if (!candidate) {
      if (!spared.includes(key)) outcome.handled += tabIds.length;
      continue;
    }
    const ids = candidate.tabIds.filter((id) => tabIds.includes(id));
    const checks = await Promise.all(ids.map((id) => stillClosable(id, key, settings)));
    const closable = ids.filter((_, at) => checks[at]);
    outcome.kept += tabIds.length - closable.length;
    if (!closable.length) {
      await update((s) => { s.candidates = s.candidates.filter((entry) => entry.key !== key); });
      continue;
    }
    // Leaves the list and enters the saved pages in one write.
    const { item, change } = await update((s) => {
      const current = s.candidates.find((entry) => entry.key === key) ?? candidate;
      s.candidates = s.candidates.filter((entry) => entry.key !== key);
      return saveCandidate(s, current, Date.now(), waitForSummary);
    });
    if ((await load()).items[item.id]?.url !== candidate.url) throw new Error('not saved');
    // The first copy is the one from before this operation.
    record.items[item.id] = { ...change, before: item.id in record.items ? record.items[item.id].before : change.before };
    outcome.saved += 1;
    for (const id of closable) {
      const tab = await chrome.tabs.get(id).catch(() => null);
      const context = { seen: await getSeen(), now: Date.now(), settings };
      if (!tab || (await urlKey(tab.url ?? '')) !== key || exclusion(tab, context)) {
        outcome.kept += 1;
        continue;
      }
      record.tabs.push({ id, item: item.id, url: tab.url, windowId: tab.windowId, index: tab.index });
      if (await closeTab(id)) outcome.closed += 1;
      else outcome.kept += 1;
    }
  }
  await update((s) => {
    // Counted from here: closing may have taken a while.
    for (const id of Object.keys(record.items)) {
      if (s.items[id]) s.items[id].holdUntil = Date.now() + UNDO_TIME + 2000;
    }
  });
  return { outcome, record };
}

/** A page may ask whether to leave it. Do not let that hold back the others. */
export async function closeTab(id) {
  await Promise.race([
    chrome.tabs.remove(id).catch(() => {}),
    new Promise((resolve) => { setTimeout(resolve, CLOSE_WAIT); }),
  ]);
  return !(await chrome.tabs.get(id).catch(() => null));
}

/** Tab ids change when Chrome unloads a tab. */
export async function renameTab(added, removed) {
  await navigator.locks.request('seen', async () => {
    const seen = await getSeen();
    if (seen[removed]) seen[added] = seen[removed];
    delete seen[removed];
    await chrome.storage.session.set({ seen });
  });
  await update((state) => {
    for (const entry of state.candidates) {
      entry.tabIds = entry.tabIds.map((id) => (id === removed ? added : id));
    }
  });
}

/** Whether the list still points to open tabs; it does not after a restart. */
export async function listIsCurrent() {
  const open = new Set((await chrome.tabs.query({})).map((tab) => tab.id));
  return (await load()).candidates.every((entry) => entry.tabIds.every((id) => open.has(id)));
}

/** Mark what stays open. Stored, because the popup forgets everything when it closes. */
export function choose(keys, keep) {
  return update((state) => {
    for (const entry of state.candidates) if (keys.includes(entry.key)) entry.keep = keep;
  });
}

function dismiss(keys) {
  return update((state) => {
    const kept = state.candidates.filter((entry) => keys.includes(entry.key));
    state.candidates = state.candidates.filter((entry) => !keys.includes(entry.key));
    for (const { key } of kept) state.dismissed[key] = Date.now();
    return kept;
  });
}

/** Drop everything already read from sites that were just marked as sensitive. */
export const forgetSensitive = () => exclusive(dropSensitive);

async function dropSensitive() {
  const { settings } = await load();
  const tabs = await chrome.tabs.query({});
  await pruneProbes(tabs, settings, 0);
  await update((state) => {
    state.candidates = state.candidates.filter((c) => !isSensitive(c.url, settings.sensitive));
  });
}
