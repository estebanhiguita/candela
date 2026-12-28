// Life of a saved page. Pure functions over the stored state.
import { DAY, DEFAULT_SETTINGS } from './rules.js';
import { hostOf } from './url.js';

export const ARCHIVE_AFTER = 30 * DAY;
const SNOOZE_DAYS = 3;
export const DAILY = 3;
/** How long a decision can be taken back. New lines wait this long for the note. */
export const UNDO_TIME = 20_000;

export function emptyState() {
  return {
    version: 1, items: {}, candidates: [], dismissed: {}, settings: { ...DEFAULT_SETTINGS },
    daily: { date: '', ids: [] }, scannedOn: '', openedOn: '', skipped: { draft: 0, unknown: 0 },
    host: { ok: false, error: 'not_checked' },
  };
}

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `pst-${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}`;
}

/** The owner's day starts at the chosen morning hour, not at midnight. */
export function dayOf(now, morningHour) {
  const date = new Date(now);
  date.setHours(date.getHours() - morningHour);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** The first of the owner's mornings at or after a moment, some days later. */
export function morning(time, morningHour, days = 0) {
  const date = new Date(time);
  date.setHours(date.getHours() - morningHour);
  date.setDate(date.getDate() + days);
  date.setHours(morningHour, 0, 0, 0);
  return date.getTime();
}

/** When a page postponed now can be proposed again. */
export const postponedTo = (now, morningHour) => morning(now, morningHour, SNOOZE_DAYS);

/** When a postponed page can be proposed again, or 0 if it is not postponed. */
export function returnsOn(item, now, morningHour) {
  if (!(item.snoozeUntil > now)) return 0;
  const start = morning(item.snoozeUntil, morningHour);
  return start < item.snoozeUntil ? morning(item.snoozeUntil, morningHour, 1) : start;
}

export const isPending = (item) => !item.done && !item.archived;

/** The item of a page. Several may share a cleaned address: the title tells them apart. */
export function findSaved(state, { key, title }) {
  return Object.values(state.items)
    .filter((i) => i.keys.includes(key) && !i.gone)
    .sort((a, b) => (b.title === title) - (a.title === title) || b.touchedAt - a.touchedAt)[0];
}

/** Add a page, or bring back the item that already holds the same address. */
export function saveCandidate(state, candidate, now, waitForSummary, known = findSaved(state, candidate)) {
  const waiting = waitForSummary && candidate.ai === 'pending';
  const before = known ? snapshot(known) : null;
  const item = known ?? {
    // The exact address, and the cleaned one it will have when opened again.
    id: newId(), keys: [candidate.key, candidate.cleanKey], url: candidate.url, title: candidate.title, createdAt: now, base: null,
    summary: candidate.summary, noSummary: candidate.noSummary, kind: candidate.kind,
    task: candidate.task, minutes: candidate.minutes, words: candidate.words,
    ai: waiting ? 'pending' : 'settled', text: waiting ? candidate.text : '', proposedAt: 0,
  };
  Object.assign(item, { done: false, archived: false, reason: '', touchedAt: now, shownAt: 0, snoozeUntil: 0 });
  // Not written to the note until the decision is final.
  item.holdUntil = now + 60_000;
  state.items[item.id] = item;
  return { item, change: { before, after: snapshot(item) } };
}

/**
 * The item of the page on screen, or null. Different pages may share an address
 * once cleaned, and the access code of one may be renewed: then the title decides.
 */
export function findExact(state, { key, cleanKey, title }) {
  // Without the count of unread messages. One saved before it loaded has no title yet.
  const plain = (text) => text.replace(/^\(\d+\+?\)\s*/, '');
  const alike = (i) => plain(i.title) === plain(title) || i.title === hostOf(i.url);
  const items = Object.values(state.items).filter((i) => !i.gone).sort((a, b) => b.touchedAt - a.touchedAt);
  return items.find((i) => i.keys[0] === key && alike(i))
    ?? items.find((i) => alike(i) && (i.keys.includes(key) || i.keys.includes(cleanKey)))
    ?? items.find((i) => i.keys[0] === key) ?? null;
}

/**
 * Save a page because the owner pointed at it. One that was already waiting keeps
 * its day and its place in Hoy; one that was finished or archived comes back.
 */
export function saveByHand(state, candidate, now, waitForSummary) {
  const old = findExact(state, candidate);
  const was = old && { ...old };
  const { item, change } = saveCandidate(state, candidate, now, waitForSummary, old);
  if (!was) return { item, change, known: '' };
  if (isPending(was)) Object.assign(item, { shownAt: was.shownAt, snoozeUntil: was.snoozeUntil });
  const extra = {};
  // Saved before without being able to read it.
  if (was.noSummary && was.ai !== 'pending' && (candidate.text || candidate.summary)) {
    const waiting = waitForSummary && candidate.ai === 'pending';
    const fresh = {
      title: was.title === hostOf(was.url) ? candidate.title : was.title,
      summary: candidate.summary || was.summary, noSummary: candidate.noSummary, kind: candidate.kind, task: candidate.task,
      minutes: candidate.minutes, words: candidate.words, ai: waiting ? 'pending' : 'settled', text: waiting ? candidate.text : '',
    };
    for (const name of Object.keys(fresh)) extra[name] = was[name];
    Object.assign(item, fresh);
    Object.assign(change.before, extra);
  }
  change.after = snapshot(item);
  for (const name of Object.keys(extra)) change.after[name] = item[name];
  return { item, change, known: isPending(was) ? 'same' : 'back' };
}

/** What a decision can change, to be able to take it back. */
export function snapshot({ done, archived, reason, touchedAt, shownAt, snoozeUntil, proposedAt, doneAt = 0 }) {
  return { done, archived, reason, touchedAt, shownAt, snoozeUntil, proposedAt, doneAt };
}

export function act(state, id, action, now) {
  const item = state.items[id];
  if (!item) return null;
  const before = snapshot(item);
  // Choosing when to see a page keeps its place in the list. So does reading
  // again one that was already decided, which is not a new decision.
  if (action !== 'snooze' && action !== 'today' && (action !== 'open' || isPending(item))) item.touchedAt = now;
  item.shownAt = 0;
  if (action === 'snooze') item.snoozeUntil = postponedTo(now, state.settings.morningHour);
  // Due now: if the day changes before it is seen, it goes first.
  else if (action === 'today') Object.assign(item, { snoozeUntil: now, proposedAt: now, shownAt: now });
  else if (action === 'done') Object.assign(item, { done: true, doneAt: now });
  else if (action === 'release') Object.assign(item, { archived: true, reason: 'released' });
  else if (action === 'restore') {
    Object.assign(item, { done: false, archived: false, reason: '', snoozeUntil: 0 });
    if (item.gone) {
      // Its line was deleted by hand: come back as a new one.
      delete state.items[id];
      Object.assign(item, { id: newId(), gone: false, base: null });
      state.items[item.id] = item;
    }
  } else if (action !== 'open') return null;
  if (action !== 'open') state.daily.ids = state.daily.ids.filter((other) => other !== id);
  if (action === 'today') state.daily.ids.push(id);
  return { item, change: { before, after: snapshot(item) } };
}

/** Ignored means proposed and left without an answer, not merely waiting its turn. */
export function archiveIgnored(state, now) {
  for (const item of Object.values(state.items)) {
    if (isPending(item) && item.shownAt && now - item.shownAt >= ARCHIVE_AFTER) {
      Object.assign(item, { archived: true, reason: 'ignored' });
    }
  }
}

/** The pages of today that still wait for a decision. */
export function openToday(state, now) {
  return state.daily.ids.map((id) => state.items[id])
    .filter((item) => item && isPending(item) && item.snoozeUntil <= now);
}

/** Up to three pages for today, giving every one its turn. Fixed until tomorrow. */
export function pickDaily(state, now) {
  const today = dayOf(now, state.settings.morningHour);
  if (state.daily.date === today) return;
  // First the pages brought to today by hand, then the postponed ones.
  const byHand = (item) => item.snoozeUntil > 0 && item.shownAt > 0;
  const due = (item) => (byHand(item) ? 0 : item.snoozeUntil ? 1 : 2);
  const rank = { hacer: 0, consultar: 1, leer: 2 };
  const ready = Object.values(state.items)
    .filter((item) => isPending(item) && item.snoozeUntil <= now && !(item.holdUntil > now));
  // Those brought this very morning, before this ran, all stay.
  const kept = ready.filter((item) => byHand(item) && dayOf(item.snoozeUntil, state.settings.morningHour) === today);
  const chosen = ready
    .sort((a, b) => due(a) - due(b) || a.proposedAt - b.proposedAt || rank[a.kind] - rank[b.kind] || a.createdAt - b.createdAt)
    .slice(0, Math.max(DAILY, kept.length));
  for (const item of chosen) Object.assign(item, { proposedAt: now, shownAt: item.shownAt || now, snoozeUntil: 0 });
  state.daily = { date: today, ids: chosen.map((item) => item.id) };
}

/** What the last seven days left behind. */
export function week(state, now) {
  const recent = (time) => time > now - 7 * DAY;
  const items = Object.values(state.items);
  const read = items.filter((item) => item.done && recent(item.doneAt));
  return {
    closed: items.filter((item) => recent(item.createdAt)).length,
    done: read.length,
    minutes: read.reduce((sum, item) => sum + item.minutes, 0),
  };
}

// --- Notes -------------------------------------------------------------------

export const flags = (item) => ({ done: item.done, archived: item.archived });
const same = (a, b) => Boolean(a && b) && a.done === b.done && a.archived === b.archived;

/**
 * Items to compare with the note, including those whose line was deleted: it
 * may come back. A summary in progress holds a new line for a day at most.
 */
export function toSync(state, now) {
  return Object.values(state.items).filter(
    (item) => !(item.holdUntil > now) && !(item.ai === 'pending' && !item.base && now - item.createdAt < DAY),
  );
}

/** Whether some note ever had a line of these pages. */
const written = (items) => Object.values(items).some((item) => item.base && !item.gone);

/** Where the owner keeps the notes: obsidian, folder, none, or '' when nothing has said it yet. */
export function placeOf({ host, items }) {
  if (host.place) return host.place;
  // Up to version 1.7 the program only knew Obsidian, and did not say it.
  const silent = ['not_checked', 'not_installed', 'host_failed'].includes(host.error);
  return host.ok || !silent || written(items) ? 'obsidian' : '';
}

/** The notes are now others: what was known of the lines of the previous ones does not hold. */
export function startNotes(state, name) {
  const items = Object.values(state.items).filter((item) => !item.gone);
  const before = state.host.notes;
  const { [name]: known = {}, ...others } = state.earlier ?? {};
  // Remembered as a number, in case the owner goes back to them.
  if (before) others[before] = Object.fromEntries(items.filter((item) => item.base).map((item) => [item.id, item.base.done + 2 * item.base.archived]));
  state.earlier = Object.fromEntries(Object.entries(others).slice(-3));
  for (const item of items) item.base = Object.hasOwn(known, item.id) ? { done: known[item.id] % 2 === 1, archived: known[item.id] > 1 } : null;
  state.host = { ...state.host, notes: name };
}

export function waitingForNote(state) {
  if (placeOf(state) === 'none') return 0;
  return Object.values(state.items).filter((i) => !i.gone && !same(i.base, flags(i))).length;
}

/** These pass without help, so they only matter while something waits. */
const PASSING = ['timeout', 'icloud_pending', 'busy'];

/** Whether the owner should know. Not keeping notes at all is fine. */
export function hostFails(state) {
  const { ok, error } = state.host;
  if (ok || error === 'not_checked' || placeOf(state) === 'none') return false;
  if (error === 'not_installed') return written(state.items);
  return !PASSING.includes(error) || waitingForNote(state) > 0;
}

export function toMessage(item) {
  return {
    id: item.id, lookup: Boolean(item.gone), want: item.gone ? item.base : flags(item), base: item.base, title: item.title, url: item.url,
    kind: item.kind, task: item.task, minutes: item.minutes, summary: item.summary,
    noSummary: item.noSummary,
  };
}

/** Apply the note's answer. A change made while waiting for it is kept for the next round. */
export function applyNote(state, sent, result, now) {
  const item = state.items[sent.id];
  if (!item) return;
  if (result.status === 'deleted') {
    if (!item.gone && item.base) Object.assign(item, { gone: true, archived: true, reason: 'deleted' });
    return;
  }
  if (result.status !== 'ok') return;
  const base = { done: result.done === true, archived: result.archived === true };
  const before = { ...flags(item) };
  // Each flag on its own: ticking a box there and releasing here are both kept.
  for (const flag of ['done', 'archived']) {
    if (item.gone || item[flag] === sent.want[flag]) item[flag] = base[flag];
  }
  Object.assign(item, { base, gone: false });
  if (item.done && !before.done) item.doneAt = now;
  if (item.archived && !before.archived) item.reason = 'moved';
  if ((before.done && !item.done) || (before.archived && !item.archived)) {
    Object.assign(item, { reason: '', touchedAt: now, shownAt: 0, snoozeUntil: 0 });
  }
}
