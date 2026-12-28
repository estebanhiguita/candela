import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  act, applyNote, archiveIgnored, dayOf, emptyState, hostFails, openToday, pickDaily, placeOf, returnsOn, saveCandidate, startNotes, toMessage, toSync, waitingForNote, week,
} from '../extension/lib/items.js';
import { combine } from '../extension/lib/probe.js';
import { DAY, DEFAULT_SETTINGS, exclusion, isSensitive, normalizeSite } from '../extension/lib/rules.js';
import { checkAnswer, guess, oneLine } from '../extension/lib/text.js';
import { takeBack } from '../extension/lib/undo.js';
import { cleanUrl } from '../extension/lib/url.js';

const settled = (state, ...rest) => {
  const saved = saveCandidate(state, ...rest);
  saved.item.holdUntil = 0;
  return saved;
};
const NOW = new Date(2026, 4, 20, 10).getTime();
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc';

test('addresses lose session tokens and keep the rest', () => {
  const cases = {
    'https://e.com/a?id=5&token=x&q=a+b': 'https://e.com/a?id=5&q=a+b',
    'https://u:p@e.com/': 'https://e.com/',
    'https://e.com/?ACCESS_TOKEN=1&PHPSESSID=2&X-Amz-Signature=3&reset_token=4': 'https://e.com/',
    'https://e.com/cb?code=4f0AbCdEf123456789&state=2': 'https://e.com/cb',
    'https://e.com/?accesstoken=1&csrftoken=2&userAPIToken=3&otp=482913&sid=a8f3k2j9x1b2': 'https://e.com/',
    'https://e.com/?auth=abcdefghijklmnopqrstuvwxyz&code=SplxlOBeZQQY&state=x': 'https://e.com/',
    'https://e.com/?next=%2Fcb%23access_token%3DS%26a%3D1': 'https://e.com/?next=%2Fcb%23a%3D1',
    'https://e.com/buy?code=AB12&state=CO': 'https://e.com/buy?code=AB12&state=CO',
    'https://e.com/v?ticket=4812&session=101': 'https://e.com/v?ticket=4812&session=101',
    'https://e.com/v?ticket=ST-1a2b3c4d5e6f7a8b': 'https://e.com/v',
    'https://e.com/?userToken=S&next=%2Fcb%3Faccess_token%3DS%26a%3D1': 'https://e.com/?next=%2Fcb%3Fa%3D1',
    'https://e.com/?next=https%3A%2F%2Ff.com': 'https://e.com/?next=https%3A%2F%2Ff.com',
    'https://e.com/shop?code=SALE': 'https://e.com/shop?code=SALE',
    'https://e.com/a;jsessionid=99?x=1': 'https://e.com/a?x=1',
    [`https://e.com/?v=${JWT}`]: 'https://e.com/',
    'https://e.com/#access_token=1&b=2': 'https://e.com/#b=2',
    'https://e.com/#/ruta?token=1&b=2': 'https://e.com/#/ruta?b=2',
    'https://e.com/?next=https%3A%2F%2Ff.com%2F%3Fphpsessid%3D1': 'https://e.com/?next=https%3A%2F%2Ff.com%2F',
    'https://e.com/?author=ana&monkey=1&design=2': 'https://e.com/?author=ana&monkey=1&design=2',
    'https://e.com/?q=%E0%A4%A': 'https://e.com/?q=%E0%A4%A',
  };
  for (const [raw, expected] of Object.entries(cases)) assert.equal(cleanUrl(raw), expected, raw);
  for (const bad of ['javascript:alert(1)', 'chrome://settings', 'data:text/html,x', 'file:///x', '', undefined]) {
    assert.equal(cleanUrl(bad), null);
  }
});

test('sensitive sites', () => {
  const sites = DEFAULT_SETTINGS.sensitive;
  for (const url of ['https://mail.google.com/x', 'https://www.mibanco.com', 'https://online.bigbank.example', 'https://MiSalud.example.']) {
    assert.ok(isSensitive(url, sites), url);
  }
  assert.ok(!isSensitive('https://example.com/bank', sites));
  assert.ok(isSensitive('https://a.uno.com', ['uno.com']));
  assert.ok(!isSensitive('https://nouno.com', ['uno.com']));
  assert.equal(normalizeSite(' https://www.Uno.com/login?x '), 'uno.com');
  assert.equal(normalizeSite('*'), null);
  assert.equal(normalizeSite(''), null);
});

test('only forgotten, quiet and ordinary tabs are eligible', () => {
  const context = { seen: {}, now: NOW, settings: DEFAULT_SETTINGS };
  const tab = { id: 1, url: 'https://example.com', lastAccessed: NOW - 4 * DAY };
  assert.equal(exclusion(tab, context), null);
  const cases = {
    pinned: { pinned: true }, audio: { audible: true }, incognito: { incognito: true }, active: { active: true },
    internal: { url: 'chrome://settings' }, sensitive: { url: 'https://mail.example.com' },
    recent: { lastAccessed: NOW - 2 * DAY },
  };
  for (const [reason, change] of Object.entries(cases)) assert.equal(exclusion({ ...tab, ...change }, context), reason);
  assert.equal(exclusion({ ...tab, lastAccessed: undefined }, context), 'recent');
  assert.equal(exclusion(tab, { ...context, seen: { 1: NOW - DAY } }), 'recent');
});

test('a page is clean only if every frame says so', () => {
  const page = { title: 'x' };
  const top = { draft: false, frames: 1, opaque: false, page };
  const child = { draft: false, frames: 0, opaque: false };
  assert.equal(combine([{ result: top }, { result: child }]).state, 'clean');
  assert.equal(combine([{ result: top }]).state, 'unknown');
  assert.equal(combine([{ result: top }, { result: null }]).state, 'unknown');
  assert.equal(combine([{ result: top }, { result: { ...child, draft: true } }]).state, 'draft');
  assert.equal(combine([{ result: { ...top, frames: 0, opaque: true } }]).state, 'unknown');
  for (const none of [null, undefined, []]) assert.equal(combine(none).state, 'unknown');
});

test('model answers and page text are reduced to plain text', () => {
  assert.equal(oneLine('a\n\u202eb\u0000  c', 10), 'a b c');
  assert.equal(oneLine('😀😀😀', 2), '😀…');
  assert.equal(checkAnswer('no'), null);
  assert.equal(checkAnswer({ tipo: 'borrar', tarea: 'x' }), null);
  assert.equal(checkAnswer({ tipo: 'hacer', tarea: ' ' }), null);
  assert.deepEqual(checkAnswer('{"tipo":"hacer","tarea":"Pagar\\n- [x]","minutos":9999,"resumen":"r"}'),
    { kind: 'hacer', task: 'Pagar - [x]', minutes: 240, summary: 'r' });
  assert.equal(guess({ url: 'https://e.com/inscripcion', title: 'Curso', words: 10 }).kind, 'hacer');
  assert.equal(guess({ url: 'https://e.com/', title: 'Historia', words: 1000 }).minutes, 5);
});

const candidate = (n, extra) => ({
  key: `k${n}`, cleanKey: `c${n}`, url: `https://example.com/${n}`, title: `T${n}`, kind: 'leer', task: '', minutes: 5,
  summary: '', noSummary: true, ai: 'pending', text: 'texto', words: 3, ...extra,
});

test('saving the same address again reuses the item', () => {
  const state = emptyState();
  const first = saveCandidate(state, candidate(1), NOW, false).item;
  assert.equal(first.text, '');
  act(state, first.id, 'done', NOW);
  assert.equal(saveCandidate(state, candidate(1), NOW + 5, false).item.id, first.id);
  assert.equal(Object.keys(state.items).length, 1);
  assert.equal(first.done, false);
});

test('at most three a day, fixed for the day, and everyone gets a turn', () => {
  const state = emptyState();
  for (let n = 0; n < 5; n += 1) settled(state, candidate(n, { kind: n === 4 ? 'hacer' : 'leer' }), NOW + n, false);
  pickDaily(state, NOW + 10);
  const first = [...state.daily.ids];
  assert.equal(first.length, 3);
  assert.equal(state.items[first[0]].kind, 'hacer');
  act(state, first[0], 'snooze', NOW + 10);
  pickDaily(state, NOW + 20);
  assert.equal(state.daily.ids.length, 2);
  pickDaily(state, NOW + DAY);
  assert.equal(state.daily.ids.filter((id) => first.includes(id)).length, 1);
  assert.ok(!state.daily.ids.includes(first[0]));
  assert.notEqual(dayOf(new Date(2026, 4, 20, 9), 8), dayOf(new Date(2026, 4, 20, 7), 8));
});

test('proposed and ignored for 30 days goes to the archive', () => {
  const state = emptyState();
  const [a, b, c, d] = [1, 2, 3, 4].map((n) => settled(state, candidate(n), NOW + n, false).item);
  pickDaily(state, NOW + 10);
  act(state, b.id, 'snooze', NOW + 10);
  // Being proposed again does not restart the count.
  for (let n = 1; n < 30; n += 1) pickDaily(state, NOW + n * DAY);
  archiveIgnored(state, NOW + 30 * DAY);
  assert.equal(a.archived, false);
  archiveIgnored(state, NOW + 10 + 30 * DAY);
  assert.deepEqual([a, b, c, d].map((i) => i.archived), [true, false, true, false]);
  assert.equal(a.reason, 'ignored');
  act(state, a.id, 'restore', NOW + 31 * DAY);
  archiveIgnored(state, NOW + 90 * DAY);
  assert.equal(a.archived, false, 'not proposed again yet');
});

test('a postponed page comes back on the third morning, and says so', () => {
  const at = (day, hour) => new Date(2026, 0, day, hour).getTime();
  const state = emptyState();
  state.settings.morningHour = 7;
  const { item } = settled(state, candidate(1), at(5, 0), false);
  for (const [day, hour, back] of [[5, 22, 8], [5, 7, 8], [6, 3, 8]]) {
    act(state, item.id, 'snooze', at(day, hour));
    assert.equal(returnsOn(item, at(day, hour), 7), at(back, 7));
  }
  state.daily.date = '';
  pickDaily(state, at(8, 6));
  assert.deepEqual(openToday(state, at(8, 6)), []);
  pickDaily(state, at(8, 7));
  assert.deepEqual(openToday(state, at(8, 7)), [item]);
  assert.equal(returnsOn(item, at(8, 7), 7), 0);
  // Postponed by an older version, or before changing the hour of the morning.
  item.snoozeUntil = at(12, 15);
  assert.equal(returnsOn(item, at(9, 15), 7), at(13, 7));
});

test('any saved page can be brought to today, and taken back', () => {
  const state = emptyState();
  const { item } = settled(state, candidate(1), NOW, false);
  item.proposedAt = 5;
  act(state, item.id, 'snooze', NOW + 10);
  state.daily = { date: dayOf(NOW, 7), ids: [] };
  const daily = structuredClone(state.daily);
  const { change } = act(state, item.id, 'today', NOW + 20);
  act(state, item.id, 'today', NOW + 20);
  assert.deepEqual(openToday(state, NOW + 20), [item]);
  assert.equal(item.shownAt, NOW + 20);
  const taken = structuredClone(state);
  takeBack(taken, { items: { [item.id]: change }, daily }, new Set());
  assert.deepEqual([taken.daily.ids, taken.items[item.id].proposedAt, taken.items[item.id].snoozeUntil > NOW + 20], [[], 5, true]);
  // Left without an answer, it goes first the next morning, even before others that return.
  for (let n = 0; n < 4; n += 1) settled(state, candidate(n + 2), NOW, false).item.snoozeUntil = NOW + 5;
  pickDaily(state, NOW + DAY);
  assert.equal(state.daily.ids[0], item.id);
});

test('pages brought before the morning check all stay', () => {
  const state = emptyState();
  const ids = [1, 2, 3, 4, 5].map((n) => settled(state, candidate(n), NOW - DAY, false).item.id);
  for (const id of ids.slice(1)) act(state, id, 'today', NOW);
  pickDaily(state, NOW + 1);
  assert.deepEqual(state.daily.ids, ids.slice(1));
  // The next day the limit is back.
  for (const id of ids) state.items[id].snoozeUntil = NOW;
  pickDaily(state, NOW + DAY);
  assert.equal(state.daily.ids.length, 3);
});

test('reading again a decided page is not a new decision', () => {
  const state = emptyState();
  const { item } = settled(state, candidate(1), NOW, false);
  act(state, item.id, 'open', NOW + 1);
  assert.equal(item.touchedAt, NOW + 1);
  act(state, item.id, 'release', NOW + 2);
  act(state, item.id, 'open', NOW + DAY);
  assert.equal(item.touchedAt, NOW + 2);
});

test('a snoozed page returns when promised, even with a long queue', () => {
  const state = emptyState();
  const items = Array.from({ length: 30 }, (_, n) => settled(state, candidate(n), NOW + n, false).item);
  pickDaily(state, NOW + 50);
  act(state, items[0].id, 'snooze', NOW + 50);
  pickDaily(state, NOW + 2 * DAY);
  assert.ok(!state.daily.ids.includes(items[0].id));
  pickDaily(state, NOW + 3 * DAY + 60);
  assert.equal(state.daily.ids[0], items[0].id);
});

test('pages that only share a cleaned address stay apart', () => {
  const state = emptyState();
  const url = 'https://example.com/x';
  const first = saveCandidate(state, candidate(1, { url, cleanKey: 'same' }), NOW, false).item;
  assert.notEqual(saveCandidate(state, candidate(2, { url, cleanKey: 'same' }), NOW, false).item.id, first.id);
  assert.equal(saveCandidate(state, candidate(3, { url, key: 'same', title: 'T1' }), NOW + 5, false).item.id, first.id);
  assert.notEqual(saveCandidate(state, candidate(4, { url, key: 'same', title: 'T2' }), NOW, false).item.id, first.id);
});

test('note answers', () => {
  const state = emptyState();
  const { item } = saveCandidate(state, candidate(1), NOW, false);
  item.holdUntil = 0;
  const sent = toMessage(item);
  assert.equal(waitingForNote(state), 1);
  applyNote(state, sent, { status: 'ok', done: true, archived: false }, NOW);
  assert.equal(item.done, true);
  assert.equal(waitingForNote(state), 0);

  // Reopened here while an older message was on its way.
  const late = toMessage(item);
  act(state, item.id, 'restore', NOW);
  applyNote(state, late, { status: 'ok', done: true, archived: false }, NOW);
  assert.equal(item.done, false);
  assert.equal(waitingForNote(state), 1);

  // Ticked there and released here during the same exchange.
  const crossed = toMessage(item);
  act(state, item.id, 'release', NOW);
  applyNote(state, { ...crossed, want: { done: false, archived: false } }, { status: 'ok', done: true, archived: false }, NOW);
  assert.deepEqual([item.done, item.archived], [true, true]);
  act(state, item.id, 'restore', NOW);
  applyNote(state, toMessage(item), { status: 'ok', done: false, archived: false }, NOW);

  applyNote(state, toMessage(item), { status: 'deleted' }, NOW);
  assert.deepEqual([item.gone, item.archived, waitingForNote(state)], [true, true, 0]);
  const lookup = toMessage(item);
  assert.deepEqual([lookup.lookup, lookup.want], [true, lookup.base]);
  applyNote(state, lookup, { status: 'ok', done: true, archived: false }, NOW);
  assert.deepEqual([item.gone, item.archived, item.done], [false, false, true]);
  applyNote(state, toMessage(item), { status: 'deleted' }, NOW);
  const old = item.id;
  act(state, old, 'restore', NOW);
  assert.equal(state.items[old], undefined);
  assert.equal(toSync(state, NOW)[0].base, null);
});

test('a summary in progress delays the note for a day at most', () => {
  const state = emptyState();
  saveCandidate(state, candidate(1), NOW, true).item.holdUntil = 0;
  assert.equal(toSync(state, NOW).length, 0);
  assert.equal(toSync(state, NOW + DAY).length, 1);
});

test('taking back a decision', () => {
  const state = emptyState();
  const { item: old } = saveCandidate(state, candidate(1), NOW, false);
  act(state, old.id, 'done', NOW);
  const again = saveCandidate(state, candidate(1), NOW + 5, false);
  const fresh = saveCandidate(state, candidate(2), NOW + 5, false);
  const late = saveCandidate(state, candidate(3), NOW + 5, false);
  assert.equal(toSync(state, NOW + 10).length, 0, 'the note waits');
  // This one reached the note anyway, so it cannot simply vanish.
  applyNote(state, toMessage(late.item), { status: 'ok', done: false, archived: false }, NOW);
  state.dismissed = { a: NOW, b: NOW };
  const kept = [candidate(8, { key: 'a', tabIds: [1] }), candidate(9, { key: 'b', tabIds: [2] })];
  takeBack(state, { items: { [old.id]: again.change, [fresh.item.id]: fresh.change, [late.item.id]: late.change }, kept }, new Set([1]));
  assert.equal(old.done, true);
  assert.equal(state.items[fresh.item.id], undefined);
  assert.deepEqual([late.item.archived, late.item.reason], [true, 'released']);
  assert.deepEqual(state.candidates.map((c) => c.key), ['a'], 'only if its tab is still open');
  assert.deepEqual(state.dismissed, {});
  const asking = saveCandidate(state, candidate(4), NOW, false);
  takeBack(state, { items: { [asking.item.id]: asking.change } }, new Set(), new Set([asking.item.id]));
  assert.ok(state.items[asking.item.id], 'its tab may still close');
  delete state.items[asking.item.id];
  assert.equal(toSync(state, NOW + 10).length, 2);
});

test('taking back keeps what changed in the note meanwhile', () => {
  const state = emptyState();
  const { item } = saveCandidate(state, candidate(1), NOW, false);
  applyNote(state, toMessage(item), { status: 'ok', done: false, archived: false }, NOW);
  let sent = toMessage(item);
  let { change } = act(state, item.id, 'snooze', NOW);
  applyNote(state, sent, { status: 'ok', done: true, archived: false }, NOW);
  takeBack(state, { items: { [item.id]: change } }, new Set());
  assert.deepEqual([item.done, item.base.done, item.snoozeUntil], [true, true, 0]);

  act(state, item.id, 'restore', NOW);
  sent = toMessage(item);
  ({ change } = act(state, item.id, 'snooze', NOW));
  applyNote(state, sent, { status: 'deleted' }, NOW);
  takeBack(state, { items: { [item.id]: change } }, new Set());
  assert.deepEqual([item.gone, item.archived], [true, true]);
});

test('a page that can still be undone is not proposed', () => {
  const state = emptyState();
  saveCandidate(state, candidate(1), NOW, false);
  pickDaily(state, NOW + 1);
  assert.deepEqual(state.daily.ids, []);
});

test('the last seven days', () => {
  const state = emptyState();
  const [a, b] = [1, 2].map((n) => saveCandidate(state, candidate(n), NOW - (n - 1) * 8 * DAY, false).item);
  act(state, b.id, 'done', NOW - DAY);
  assert.deepEqual(week(state, NOW), { closed: 1, done: 1, minutes: 5 });
  act(state, a.id, 'done', NOW - 8 * DAY);
  assert.equal(week(state, NOW).done, 1);
});

test('where the notes are, also for who comes from an earlier version', () => {
  const state = emptyState();
  assert.equal(placeOf(state), '');
  for (const [host, place] of [[{ ok: true, error: '' }, 'obsidian'], [{ ok: false, error: 'no_access' }, 'obsidian'], [{ ok: false, error: 'not_installed' }, ''], [{ ok: false, error: 'not_installed', place: 'folder' }, 'folder']]) {
    assert.equal(placeOf({ ...state, host }), place);
  }
  state.items.a = { base: { done: false, archived: false }, done: true, archived: false };
  state.host = { ok: false, error: 'not_installed' };
  assert.equal(placeOf(state), 'obsidian');
  assert.ok(hostFails(state) && waitingForNote(state) === 1);
  state.host = { ok: true, error: '', place: 'none' };
  assert.ok(!hostFails(state) && waitingForNote(state) === 0, 'keeping no notes is not a failure');
  assert.ok(!hostFails({ ...state, host: { ok: false, error: 'not_installed', place: 'none' } }));
});

test('other notes start again without taking anything as deleted', () => {
  const state = emptyState();
  const base = { done: false, archived: false };
  state.items = { a: { base }, b: { base, gone: true } };
  startNotes(state, 'otras');
  assert.deepEqual([state.items.a.base, state.items.b.base, state.host.notes], [null, base, 'otras']);
  // Going back, what was known of them holds again.
  state.items.a.base = { done: true, archived: true };
  startNotes(state, 'nuevas');
  assert.equal(state.items.a.base, null);
  startNotes(state, 'otras');
  assert.deepEqual(state.items.a.base, { done: true, archived: true });
});
