import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  act, applyNote, archiveIgnored, dayOf, emptyState, pickDaily, saveCandidate, toMessage, toSync, waitingForNote,
} from '../extension/lib/items.js';
import { combine } from '../extension/lib/probe.js';
import { DAY, DEFAULT_SETTINGS, exclusion, isSensitive, normalizeSite } from '../extension/lib/rules.js';
import { checkAnswer, guess, oneLine } from '../extension/lib/text.js';
import { cleanUrl } from '../extension/lib/url.js';

const NOW = new Date(2026, 4, 20, 10).getTime();
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc';

test('addresses lose session tokens and keep the rest', () => {
  const cases = {
    'https://e.com/a?id=5&token=x&q=a+b': 'https://e.com/a?id=5&q=a+b',
    'https://u:p@e.com/': 'https://e.com/',
    'https://e.com/?ACCESS_TOKEN=1&PHPSESSID=2&X-Amz-Signature=3&reset_token=4': 'https://e.com/',
    'https://e.com/cb?code=1&state=2': 'https://e.com/cb',
    'https://e.com/shop?code=SALE': 'https://e.com/shop?code=SALE',
    'https://e.com/a;jsessionid=99?x=1': 'https://e.com/a?x=1',
    [`https://e.com/?v=${JWT}`]: 'https://e.com/',
    'https://e.com/#access_token=1&b=2': 'https://e.com/#b=2',
    'https://e.com/#/ruta?token=1&b=2': 'https://e.com/#/ruta?b=2',
    'https://e.com/?next=https%3A%2F%2Ff.com%2F%3Fsid%3D1': 'https://e.com/?next=https%3A%2F%2Ff.com%2F',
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
  key: `k${n}`, url: `https://example.com/${n}`, title: `T${n}`, kind: 'leer', task: '', minutes: 5,
  summary: '', noSummary: true, ai: 'pending', text: 'texto', words: 3, ...extra,
});

test('saving the same address again reuses the item', () => {
  const state = emptyState();
  const first = saveCandidate(state, candidate(1), NOW, false);
  assert.equal(first.text, '');
  act(state, first.id, 'done', NOW);
  assert.equal(saveCandidate(state, candidate(1), NOW + 5, false).id, first.id);
  assert.equal(Object.keys(state.items).length, 1);
  assert.equal(first.done, false);
});

test('at most three a day, fixed for the day, and everyone gets a turn', () => {
  const state = emptyState();
  for (let n = 0; n < 5; n += 1) saveCandidate(state, candidate(n, { kind: n === 4 ? 'hacer' : 'leer' }), NOW + n, false);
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

test('ignored for 30 days goes to the archive; snoozing counts from its return', () => {
  const state = emptyState();
  const [a, b] = [1, 2].map((n) => saveCandidate(state, candidate(n), NOW, false));
  act(state, b.id, 'snooze', NOW);
  archiveIgnored(state, NOW + 30 * DAY - 1);
  assert.equal(a.archived, false);
  archiveIgnored(state, NOW + 30 * DAY);
  assert.deepEqual([a.archived, a.reason, b.archived], [true, 'ignored', false]);
  act(state, a.id, 'restore', NOW + 31 * DAY);
  archiveIgnored(state, NOW + 31 * DAY);
  assert.equal(a.archived, false);
});

test('note answers', () => {
  const state = emptyState();
  const item = saveCandidate(state, candidate(1), NOW, false);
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

  applyNote(state, toMessage(item), { status: 'deleted' }, NOW);
  assert.deepEqual([item.gone, item.archived, toSync(state, NOW).length], [true, true, 0]);
  const old = item.id;
  act(state, old, 'restore', NOW);
  assert.equal(state.items[old], undefined);
  assert.equal(toSync(state, NOW)[0].base, null);
});

test('a summary in progress delays the note for a day at most', () => {
  const state = emptyState();
  saveCandidate(state, candidate(1), NOW, true);
  assert.equal(toSync(state, NOW).length, 0);
  assert.equal(toSync(state, NOW + DAY).length, 1);
});
