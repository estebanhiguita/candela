import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, emptyState, saveByHand } from '../extension/lib/items.js';
import { makeMenu, pointedAt, tell } from '../extension/lib/manual.js';
import { combine } from '../extension/lib/probe.js';
import { nameOf } from '../extension/lib/text.js';
import { takeBack } from '../extension/lib/undo.js';

const NOW = Date.UTC(2026, 11, 27, 15);
const page = {
  key: 'k', cleanKey: 'c', url: 'https://a.example/', title: 'T', kind: 'leer', task: '', minutes: 4, words: 700,
  summary: 'De la página', noSummary: true, ai: 'pending', text: 'texto',
};
const blank = { ...page, minutes: 0, words: 0, summary: '', ai: 'settled', text: '' };

test('saving again by hand keeps the day of a page and brings back a finished one', () => {
  const state = emptyState();
  const { item, known } = saveByHand(state, page, NOW, false);
  assert.equal(known, '');
  act(state, item.id, 'snooze', NOW);
  const { snoozeUntil } = item;
  assert.equal(saveByHand(state, page, NOW + 1, false).known, 'same');
  assert.equal(item.snoozeUntil, snoozeUntil);
  act(state, item.id, 'today', NOW + 2);
  saveByHand(state, page, NOW + 3, false);
  assert.deepEqual([state.daily.ids, item.shownAt], [[item.id], NOW + 2]);
  act(state, item.id, 'done', NOW + 4);
  const again = saveByHand(state, page, NOW + 5, false);
  assert.deepEqual([again.known, item.done, Object.keys(state.items).length], ['back', false, 1]);
  takeBack(state, { items: { [item.id]: again.change } }, new Set());
  assert.equal(item.done, true);
});

test('a page saved without reading it gets its summary the next time, and undo removes it', () => {
  const state = emptyState();
  const { item } = saveByHand(state, blank, NOW, true);
  assert.deepEqual([item.ai, item.text, item.summary], ['settled', '', '']);
  const { change } = saveByHand(state, page, NOW + 1, true);
  assert.deepEqual([item.ai, item.text, item.summary, item.minutes], ['pending', 'texto', 'De la página', 4]);
  takeBack(state, { items: { [item.id]: change } }, new Set());
  assert.deepEqual([item.ai, item.text, item.summary, item.minutes], ['settled', '', '', 0]);
  // One with a summary is never emptied.
  Object.assign(item, { summary: 'Bueno', noSummary: false });
  saveByHand(state, blank, NOW + 2, true);
  assert.equal(item.summary, 'Bueno');
});

test('one entry for a page whose access code changed, and never two pages in one', () => {
  const state = emptyState();
  const { item } = saveByHand(state, { ...page, key: 'code1' }, NOW, false);
  assert.equal(saveByHand(state, { ...page, key: 'code2' }, NOW + 1, false).item.id, item.id);
  const other = saveByHand(state, { ...page, key: 'c', title: 'Portada' }, NOW + 2, false);
  assert.deepEqual([other.known, other.item.title, item.title], ['', 'Portada', 'T']);
  // Opened again from its cleaned address, with news in its title or saved before it loaded.
  Object.assign(item, { title: '(3) Foro' });
  assert.equal(saveByHand(state, { ...page, key: 'c', title: '(4) Foro' }, NOW + 3, false).item.id, item.id);
  const early = saveByHand(state, { ...blank, key: 'z1', cleanKey: 'z', title: 'a.example' }, NOW + 4, false).item;
  assert.equal(saveByHand(state, { ...page, key: 'z', cleanKey: 'z', title: 'Doc' }, NOW + 5, false).item.id, early.id);
  assert.equal(early.title, 'Doc');
});

test('saving it again corrects the name of a page that had not loaded, and keeps its description', () => {
  const state = emptyState();
  const { item } = saveByHand(state, { ...blank, title: 'a.example', summary: 'Buena' }, NOW, false);
  saveByHand(state, { ...page, summary: '' }, NOW + 1, false);
  assert.deepEqual([item.title, item.summary], ['T', 'Buena']);
});

test('an address is never taken for a title', () => {
  for (const [url, title] of [
    ['http://xn--baco-hqa.example/?access_token=SECRETO', 'bañco.example/?access_token=SECRETO'],
    ['http://a.example/?q=a%20b&access_token=S', 'a.example/?q=a b&access_token=S'], ['http://a.example:81/mis%20datos?t=S', 'a.example:81/mis datos?t=S'],
    ['http://www.a.example/?t=1', 'a.example/?t=1'], ['http://a.example/', 'http://a.example/?t=1'],
  ]) assert.equal(nameOf({ url, title }), new URL(url).hostname);
  for (const title of ['Portada', 'a.example - Inicio', 'Mi banco / Cuentas']) assert.equal(nameOf({ url: 'http://a.example/', title }), title);
});

test('what is being written never comes with the page', () => {
  const answer = { draft: true, frames: 0, opaque: false, page: { title: 'T', description: 'D', text: 'mi borrador', words: 2 } };
  assert.deepEqual(combine([{ result: answer }]), { state: 'draft', page: { title: 'T', description: 'D', text: '', words: 2 } });
});

test('tells what happened to one and to several', () => {
  const result = { title: 'T', saved: true, closed: true, private: false, known: '', why: '' };
  assert.deepEqual(tell([result], true), { text: 'Guardada y cerrada: «T».', trouble: false });
  assert.deepEqual(tell([{ ...result, closed: false }], false), { text: 'Guardada, sigue abierta: «T».', trouble: false });
  assert.equal(tell([{ ...result, closed: false, why: 'failed' }], true).text, 'Guardada: «T». Sigue abierta porque algo falló al cerrarla.');
  const many = [result, { ...result, closed: false, private: true, why: 'private' }, { ...result, saved: false, closed: false, why: 'failed' }];
  assert.deepEqual(tell(many, true), {
    text: '1 guardada y cerrada. 1 guardada, sigue abierta: ahí no se mira si escribiste algo. De un sitio privado, solo el título y la dirección. 1 no se pudo guardar y sigue abierta.',
    trouble: true,
  });
});

test('before Chrome 150 there is no menu for tabs, and nothing breaks', async () => {
  let asked = 0;
  globalThis.chrome = { contextMenus: { removeAll: async () => {}, create: () => { asked += 1; throw new TypeError('Value must be one of action, all'); } } };
  await makeMenu();
  assert.equal(asked, 1);
});

test('the clicked tab, or every selected one if it is among them', async () => {
  const strip = [{ id: 1, highlighted: true }, { id: 2, highlighted: true }, { id: 3, highlighted: false }];
  globalThis.chrome = { tabs: { query: async () => strip.filter((tab) => tab.highlighted) } };
  assert.deepEqual((await pointedAt(strip[1])).map((tab) => tab.id), [1, 2]);
  assert.deepEqual((await pointedAt(strip[2])).map((tab) => tab.id), [3]);
});
