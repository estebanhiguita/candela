// A copy of what is saved, as a file of the owner. What comes back from a file is
// untrusted: every value is checked, and nothing that is already here changes.
import { UNDO_TIME } from './items.js';
import { DAY, DEFAULT_SETTINGS, normalizeSite } from './rules.js';
import { KINDS, oneLine } from './text.js';
import { cleanUrl, hostOf, urlKey } from './url.js';

const APP = 'pestanas-chrome';
const FORMAT = 1;
/** Chrome gives the extension 10 MB, so a real copy is never larger than this. */
export const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PAGES = 100_000;
const MAX_SITES = 500;
const REASONS = ['', 'released', 'ignored', 'deleted', 'moved'];
const PAGE = ['id', 'url', 'title', 'summary', 'noSummary', 'kind', 'task', 'minutes', 'words', 'done', 'archived', 'reason', 'gone',
  'createdAt', 'touchedAt', 'doneAt', 'snoozeUntil', 'proposedAt'];

/** Everything saved, without the text of the pages, which is only kept while it is summarized. */
export function makeCopy(state, now) {
  const pages = Object.values(state.items).map((item) => ({
    ...Object.fromEntries(PAGE.filter((name) => item[name] !== undefined).map((name) => [name, item[name]])),
    // Part of its address was removed when saving: others may share what is left.
    trimmed: item.keys[0] !== item.keys[1],
  }));
  return `${JSON.stringify({ app: APP, format: FORMAT, made: new Date(now).toISOString(), pages, settings: state.settings }, null, 1)}\n`;
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const whole = (value, least, most) => (Number.isInteger(value) && value >= least && value <= most ? value : null);
/** A moment that already happened, or 0. */
const past = (value, now) => (Number.isFinite(value) && value > 0 ? Math.min(value, now) : 0);

async function readPage(raw, now) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !/^pst-[a-z0-9]{16}$/.test(raw.id)) return null;
  if (typeof raw.url !== 'string' || raw.url.length > 4000) return null;
  const url = cleanUrl(raw.url);
  if (!url || url.length > 4000 || !hostOf(url)) return null;
  // Of this address and no other, whatever the file says.
  const key = await urlKey(url);
  const done = raw.done === true;
  const gone = raw.gone === true;
  const archived = raw.archived === true || gone;
  const createdAt = past(raw.createdAt, now) || now;
  const kind = KINDS.includes(raw.kind) ? raw.kind : 'leer';
  const summary = oneLine(raw.summary, 280);
  return {
    trimmed: raw.trimmed === true,
    item: {
      id: raw.id, keys: [key, key], url, title: oneLine(raw.title, 200) || hostOf(url), createdAt,
      // One whose line was deleted by hand does not return to the note.
      base: gone ? { done, archived } : null, gone,
      summary, noSummary: raw.noSummary === true || !summary, kind, task: kind === 'hacer' ? oneLine(raw.task, 120) : '',
      minutes: whole(raw.minutes, 0, 600) ?? 0, words: whole(raw.words, 0, 1e8) ?? 0, ai: 'settled', text: '',
      done, archived, reason: archived && REASONS.includes(raw.reason) ? raw.reason : '',
      touchedAt: past(raw.touchedAt, now) || createdAt, doneAt: done ? past(raw.doneAt, now) : 0,
      // The time inside a file does not count as time without an answer.
      shownAt: 0, proposedAt: past(raw.proposedAt, now),
      snoozeUntil: Number.isFinite(raw.snoozeUntil) && raw.snoozeUntil > 0 && raw.snoozeUntil < now + 5 * DAY ? raw.snoozeUntil : 0,
    },
  };
}

function readSettings(raw) {
  if (!isObject(raw)) return {};
  const found = { staleDays: whole(raw.staleDays, 1, 365), morningHour: whole(raw.morningHour, 0, 23) };
  for (const name of ['shortcuts', 'optimizer', 'autoSleep']) found[name] = typeof raw[name] === 'boolean' ? raw[name] : null;
  if (Array.isArray(raw.sensitive)) {
    const sites = raw.sensitive.slice(0, MAX_SITES).filter((site) => typeof site === 'string' && site.length <= 200)
      .map((site) => normalizeSite(site)?.replace(/\*+/g, '*'))
      // Many asterisks take too long to compare with each address.
      .filter((site) => site && site.length <= 100 && site.split('*').length <= 4);
    found.sensitive = [...new Set(sites)];
  }
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null));
}

/** What a file holds, or an error whose message says why it cannot be used. */
export async function readCopy(text, now) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('damaged');
  }
  if (!isObject(raw) || raw.app !== APP) throw new Error('other');
  if (Number.isInteger(raw.format) && raw.format > FORMAT) throw new Error('newer');
  if (raw.format !== FORMAT || !Array.isArray(raw.pages) || raw.pages.length > MAX_PAGES) throw new Error('damaged');
  const pages = [];
  const ids = new Set();
  for (const entry of raw.pages) {
    const page = await readPage(entry, now);
    if (!page || ids.has(page.item.id)) continue;
    ids.add(page.item.id);
    pages.push(page);
  }
  if (raw.pages.length && !pages.length) throw new Error('damaged');
  const made = typeof raw.made === 'string' ? Date.parse(raw.made) : NaN;
  return { made: made > 0 && made < now + DAY ? made : 0, pages, broken: raw.pages.length - pages.length, settings: readSettings(raw.settings) };
}

/** Settings that nobody changed here come back. Private sites are only added, never removed. */
function mergeSettings(settings, copied) {
  const before = {};
  const after = {};
  for (const [name, value] of Object.entries(copied)) {
    const mine = settings[name];
    const next = name === 'sensitive' ? [...new Set([...mine, ...value])] : mine === DEFAULT_SETTINGS[name] ? value : mine;
    if (name === 'sensitive' ? next.length === mine.length : next === mine) continue;
    before[name] = mine;
    after[name] = next;
  }
  return Object.keys(after).length ? { before, after } : null;
}

/**
 * Adds to the state what it does not have. A page that is already here, by its id or
 * by its address, stays as it is, because what is here is newer. Returns how to take it back.
 */
export function recover(state, copy, now) {
  const here = new Map();
  for (const item of Object.values(state.items)) {
    if (!item.gone) for (const key of new Set(item.keys)) here.set(key, [...(here.get(key) ?? []), item]);
  }
  const record = { items: {}, tabs: [], kept: [] };
  let known = 0;
  for (const { item, trimmed } of copy.pages) {
    const [key] = item.keys;
    const alike = (here.get(key) ?? []).some((other) => other.title === item.title || (!trimmed && other.keys[0] === key));
    if (Object.hasOwn(state.items, item.id) || alike) {
      known += 1;
      continue;
    }
    // Not written to the note until it can no longer be taken back.
    state.items[item.id] = { ...item, holdUntil: now + UNDO_TIME + 2000 };
    record.items[item.id] = { before: null, recovered: true };
  }
  const settings = mergeSettings(state.settings, copy.settings);
  if (settings) {
    record.settings = settings;
    state.settings = { ...state.settings, ...settings.after };
  }
  return {
    record,
    outcome: {
      added: copy.pages.length - known, known,
      sites: settings?.after.sensitive ? settings.after.sensitive.length - settings.before.sensitive.length : 0,
      settings: Object.keys(settings?.after ?? {}).filter((name) => name !== 'sensitive'),
    },
  };
}

/** What recovering would do, without doing it. */
export const preview = (state, copy, now) => recover(structuredClone(state), copy, now).outcome;
