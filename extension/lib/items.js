// Life of a saved page. Pure functions over the stored state.
import { DAY, DEFAULT_SETTINGS } from './rules.js';

export const ARCHIVE_AFTER = 30 * DAY;
export const SNOOZE = 3 * DAY;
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

export const isPending = (item) => !item.done && !item.archived;

/** Add a page, or bring back the item that already holds the same address. */
export function saveCandidate(state, candidate, now, waitForSummary) {
  const waiting = waitForSummary && candidate.ai === 'pending';
  const [known] = Object.values(state.items)
    .filter((i) => i.keys.includes(candidate.key) && !i.gone)
    // Several pages may share a cleaned address: the title tells them apart.
    .sort((a, b) => (b.title === candidate.title) - (a.title === candidate.title) || b.touchedAt - a.touchedAt);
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

/** What a decision can change, to be able to take it back. */
export function snapshot({ done, archived, reason, touchedAt, shownAt, snoozeUntil, doneAt = 0 }) {
  return { done, archived, reason, touchedAt, shownAt, snoozeUntil, doneAt };
}

export function act(state, id, action, now) {
  const item = state.items[id];
  if (!item) return null;
  const before = snapshot(item);
  item.touchedAt = now;
  item.shownAt = 0;
  if (action === 'snooze') item.snoozeUntil = now + SNOOZE;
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
  const due = (item) => (item.snoozeUntil ? 0 : 1);
  const rank = { hacer: 0, consultar: 1, leer: 2 };
  const chosen = Object.values(state.items)
    .filter((item) => isPending(item) && item.snoozeUntil <= now && !(item.holdUntil > now))
    .sort((a, b) => due(a) - due(b) || a.proposedAt - b.proposedAt || rank[a.kind] - rank[b.kind] || a.createdAt - b.createdAt)
    .slice(0, DAILY);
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

export function waitingForNote(state) {
  return Object.values(state.items).filter((i) => !i.gone && !same(i.base, flags(i))).length;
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
