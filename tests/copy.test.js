import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeCopy, preview, readCopy, recover } from '../extension/lib/copy.js';
import { act, archiveIgnored, emptyState, flags, hostFails, newId, toSync } from '../extension/lib/items.js';
import { DAY, isSensitive } from '../extension/lib/rules.js';
import { takeBack } from '../extension/lib/undo.js';
import { urlKey } from '../extension/lib/url.js';

const NOW = new Date(2026, 4, 20, 10).getTime();
async function add(state, url, extra = {}) {
  const key = await urlKey(url);
  const item = {
    id: newId(), keys: [key, key], url, title: `Sobre ${url}`, createdAt: NOW - 9 * DAY, base: { done: false, archived: false }, summary: 'Resumen.', noSummary: false,
    kind: 'leer', task: '', minutes: 5, words: 900, ai: 'settled', text: '', proposedAt: 0, done: false, archived: false, reason: '', touchedAt: NOW - 9 * DAY,
    shownAt: 0, snoozeUntil: 0, holdUntil: 0, ...extra,
  };
  state.items[item.id] = item;
  return item;
}
async function full() {
  const state = emptyState();
  await add(state, 'https://a.example/uno', { shownAt: NOW - 8 * DAY });
  await add(state, 'https://a.example/dos', { done: true, doneAt: NOW - DAY });
  await add(state, 'https://a.example/tres', { archived: true, reason: 'released' });
  await add(state, 'https://a.example/cuatro', { kind: 'hacer', task: 'Pagar', snoozeUntil: NOW + 2 * DAY, text: 'texto secreto', ai: 'pending' });
  await add(state, 'https://a.example/cinco', { archived: true, gone: true, reason: 'deleted' });
  // Two that share the address left after removing the exact part.
  await add(state, 'https://a.example/app', { title: 'Factura 1', keys: ['x', await urlKey('https://a.example/app')] });
  await add(state, 'https://a.example/app', { title: 'Factura 2', keys: ['y', await urlKey('https://a.example/app')] });
  Object.assign(state.settings, { staleDays: 7, autoSleep: false, sensitive: ['mio.example', '*banco*'] });
  return state;
}
const file = (pages, extra = {}) => JSON.stringify({ app: 'pestanas-chrome', format: 1, made: new Date(NOW).toISOString(), pages, settings: {}, ...extra });
const page = (extra = {}) => ({ id: newId(), url: 'https://b.example/', title: 'B', kind: 'leer', createdAt: NOW - DAY, ...extra });

test('a copy comes back whole in an empty extension, and only once', async () => {
  const old = await full();
  const text = makeCopy(old, NOW);
  assert.ok(!/texto secreto|"keys"|"base"/.test(text));
  const copy = await readCopy(text, NOW + 60 * DAY);
  assert.deepEqual([copy.pages.length, copy.broken, copy.made], [7, 0, NOW]);
  const state = emptyState();
  const { outcome } = recover(state, copy, NOW + 60 * DAY);
  assert.deepEqual([outcome.added, outcome.known, outcome.settings.sort(), outcome.sites], [7, 0, ['autoSleep', 'staleDays'], 1]);
  for (const item of Object.values(old.items)) {
    const back = state.items[item.id];
    for (const name of ['url', 'title', 'summary', 'kind', 'task', 'minutes', 'createdAt', 'reason']) assert.equal(back[name], item[name], name);
    assert.deepEqual(flags(back), flags(item));
  }
  assert.ok(state.settings.sensitive.includes('mio.example') && state.settings.sensitive.includes('*paypal*'));
  assert.ok(!hostFails({ ...state, host: { ok: false, error: 'not_installed' } }), 'nothing to warn about without the program');
  // The time spent in the file is not time without an answer.
  archiveIgnored(state, NOW + 60 * DAY);
  assert.equal(Object.values(state.items).filter((item) => !item.done && !item.archived).length, 4);
  const again = structuredClone(state);
  assert.deepEqual(recover(state, copy, NOW + 61 * DAY).outcome, { added: 0, known: 7, sites: 0, settings: [] });
  assert.deepEqual(state, again, 'the second time changes nothing');
});

test('what is already here wins over the copy', async () => {
  const old = await full();
  const copy = await readCopy(makeCopy(old, NOW), NOW);
  const state = emptyState();
  const [first] = Object.values(old.items);
  // Decided after making the copy.
  state.items[first.id] = { ...first, done: true, title: 'Con otro nombre' };
  // Saved again with another id and title, after removing the extension.
  const same = await add(state, 'https://a.example/dos', { title: 'Dos, renovada' });
  const bill = await add(state, 'https://a.example/app', { title: 'Factura 1' });
  state.settings.staleDays = 2;
  const before = structuredClone(state);
  assert.deepEqual([preview(state, copy, NOW).added, preview(state, copy, NOW).known], [4, 3]);
  assert.deepEqual(state, before, 'looking does not change anything');
  const { outcome } = recover(state, copy, NOW);
  assert.deepEqual([outcome.added, outcome.known, outcome.settings], [4, 3, ['autoSleep']]);
  for (const id of [first.id, same.id, bill.id]) assert.deepEqual(state.items[id], before.items[id]);
  assert.equal(state.settings.staleDays, 2);
  assert.ok(Object.values(state.items).some((item) => item.title === 'Factura 2'), 'another page of the same address is not lost');
});

test('recovering can be undone, except what changed since', async () => {
  const copy = await readCopy(makeCopy(await full(), NOW), NOW);
  const state = emptyState();
  const mine = await add(state, 'https://mia.example/');
  const before = structuredClone(state);
  const { record } = recover(state, copy, NOW);
  assert.deepEqual(toSync(state, NOW + 20_000).map(({ id }) => id), [mine.id], 'nothing is written while it can be undone');
  assert.ok(toSync(state, NOW + 22_500).length > 7, 'and it is as soon as it cannot');
  const later = structuredClone(state);
  takeBack(state, record, new Set());
  assert.deepEqual(state, before);
  later.settings.staleDays = 30;
  act(later, mine.id, 'done', NOW);
  takeBack(later, record, new Set());
  assert.deepEqual([later.settings.staleDays, later.settings.autoSleep, later.items[mine.id].done, Object.keys(later.items).length], [30, true, true, 1]);
});

test('files that are not a copy, or are damaged, change nothing', async () => {
  const good = makeCopy(await full(), NOW);
  const cases = {
    damaged: ['', '{', good.slice(0, -20), `${'['.repeat(200_000)}`, file('x'), file([{}, 3, null]), file([page()], { format: '1' }), file(Array(100_001).fill(1))],
    other: ['3', 'null', '[]', '{}', '{"app":"otra"}'],
    newer: [file([page()], { format: 2 })],
  };
  for (const [message, files] of Object.entries(cases)) for (const text of files) await assert.rejects(readCopy(text, NOW), { message }, text.slice(0, 40));
  const part = await readCopy(file([page(), page({ url: 'nada' })]), NOW);
  assert.deepEqual([part.pages.length, part.broken], [1, 1]);
});

test('a hostile file cannot bring anything but plain pages', async () => {
  const id = newId();
  const bad = ['javascript:alert(1)', 'chrome://settings', 'file:///etc/passwd', 'data:text/html,x', `https://a.example/${'x'.repeat(5000)}`, 'https://', 7, null].map((url) => page({ url }));
  const ids = ['__proto__', 'constructor', 'pst-1', `${newId()}\n`, `../${newId()}`, {}, null].map((other) => page({ id: other }));
  const copy = await readCopy(file([
    ...bad, ...ids, page({ id }), page({ id, url: 'https://doble.example/' }),
    page({
      url: 'https://yo:clave@c.example/?access_token=abc&q=1', title: `<img src=x>\n\u202eoculto${'x'.repeat(9000)}`, summary: { a: 1 }, kind: 'constructor', minutes: 1e9, words: -4,
      createdAt: 9e15, touchedAt: 'ayer', doneAt: Infinity, snoozeUntil: 9e15, proposedAt: -1, done: 'sí', archived: 1, reason: '__proto__', keys: ['otra'], base: { done: true }, holdUntil: 9e15, text: 'x', ai: 'pending',
    }),
  ]).replace('"settings":{}', `"settings":{"__proto__":{"x":1},"staleDays":-5,"morningHour":"8","shortcuts":"no","otra":1,"sensitive":["*","${'*a'.repeat(40)}","**b**","B.example",5,"${'c'.repeat(300)}"]}`), NOW);
  assert.deepEqual([copy.pages.length, copy.broken], [2, 16]);
  const { item } = copy.pages[1];
  assert.equal(item.url, 'https://c.example/?q=1');
  assert.ok(item.title.length <= 200 && !/[\n\u202e]/.test(item.title));
  assert.deepEqual([item.summary, item.kind, item.minutes, item.words, item.createdAt, item.touchedAt, item.doneAt, item.snoozeUntil, item.proposedAt, item.done, item.archived, item.reason, item.base, item.text, item.ai],
    ['', 'leer', 0, 0, NOW, NOW, 0, 0, 0, false, false, '', null, '', 'settled']);
  assert.deepEqual(item.keys, Array(2).fill(await urlKey(item.url)), 'it cannot pass for another page');
  assert.deepEqual(copy.settings, { sensitive: ['*b*', 'b.example'] });
  const state = emptyState();
  recover(state, copy, NOW);
  assert.ok(isSensitive('https://mail.google.com', state.settings.sensitive), 'it cannot take a private site away');
  assert.equal(Object.getPrototypeOf(state.items), Object.prototype);
  assert.equal({}.x, undefined);
});

test('a very large file is still read in a moment', async () => {
  const nasty = `https://a.example/?${'a_'.repeat(900)}=${'?a='.repeat(300)}`;
  const text = file(Array.from({ length: 3000 }, () => page({ url: nasty })));
  const started = performance.now();
  const copy = await readCopy(text, NOW);
  recover(emptyState(), copy, NOW);
  assert.ok(performance.now() - started < 20_000, `${performance.now() - started}`);
});
