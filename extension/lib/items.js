// Life of a saved page. Pure functions over the stored state.
import { DAY, DEFAULT_SETTINGS } from './rules.js';

export const ARCHIVE_AFTER = 30 * DAY;
export const SNOOZE = 3 * DAY;
export const DAILY = 3;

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
  const known = Object.values(state.items).find((i) => i.url === candidate.url && !i.gone);
  const item = known ?? {
    id: newId(), url: candidate.url, title: candidate.title, createdAt: now, base: null,
    summary: candidate.summary, noSummary: candidate.noSummary, kind: candidate.kind,
    task: candidate.task, minutes: candidate.minutes, words: candidate.words,
    ai: waiting ? 'pending' : 'settled', text: waiting ? candidate.text : '', proposedAt: 0,
  };
  Object.assign(item, { done: false, archived: false, reason: '', touchedAt: now, snoozeUntil: 0 });
  state.items[item.id] = item;
  return item;
}

export function act(state, id, action, now) {
  const item = state.items[id];
  if (!item) return null;
  item.touchedAt = now;
  if (action === 'snooze') item.snoozeUntil = now + SNOOZE;
  else if (action === 'done') item.done = true;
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
  return item;
}

export function archiveIgnored(state, now) {
  for (const item of Object.values(state.items)) {
    if (isPending(item) && now - Math.max(item.touchedAt, item.snoozeUntil) >= ARCHIVE_AFTER) {
      Object.assign(item, { archived: true, reason: 'ignored' });
    }
  }
}

/** Up to three pages for today, giving every one its turn. Fixed until tomorrow. */
export function pickDaily(state, now) {
  const today = dayOf(now, state.settings.morningHour);
  if (state.daily.date === today) return;
  const rank = { hacer: 0, consultar: 1, leer: 2 };
  const chosen = Object.values(state.items)
    .filter((item) => isPending(item) && item.snoozeUntil <= now)
    .sort((a, b) => a.proposedAt - b.proposedAt || rank[a.kind] - rank[b.kind] || a.createdAt - b.createdAt)
    .slice(0, DAILY);
  for (const item of chosen) item.proposedAt = now;
  state.daily = { date: today, ids: chosen.map((item) => item.id) };
}

// --- Notes -------------------------------------------------------------------

export const flags = (item) => ({ done: item.done, archived: item.archived });
const same = (a, b) => Boolean(a && b) && a.done === b.done && a.archived === b.archived;

/** Items the note must know about. A summary in progress holds a line for a day at most. */
export function toSync(state, now) {
  return Object.values(state.items).filter(
    (item) => !item.gone && !(item.ai === 'pending' && !item.base && now - item.createdAt < DAY),
  );
}

export function waitingForNote(state) {
  return Object.values(state.items).filter((i) => !i.gone && !same(i.base, flags(i))).length;
}

export function toMessage(item) {
  return {
    id: item.id, want: flags(item), base: item.base, title: item.title, url: item.url,
    kind: item.kind, task: item.task, minutes: item.minutes, summary: item.summary,
    noSummary: item.noSummary,
  };
}

/** Apply the note's answer. A change made while waiting for it is kept for the next round. */
export function applyNote(state, sent, result, now) {
  const item = state.items[sent.id];
  if (!item) return;
  if (result.status === 'deleted') {
    Object.assign(item, { gone: true, archived: true, reason: 'deleted', base: null });
    return;
  }
  if (result.status !== 'ok') return;
  item.base = { done: result.done === true, archived: result.archived === true };
  if (!same(flags(item), sent.want) || same(flags(item), item.base)) return;
  const reopened = (item.done && !result.done) || (item.archived && !result.archived);
  Object.assign(item, item.base);
  if (item.archived && !item.reason) item.reason = 'moved';
  if (reopened) Object.assign(item, { touchedAt: now, snoozeUntil: 0 });
}
