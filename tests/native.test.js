import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyState } from '../extension/lib/items.js';
import { syncNotes } from '../extension/lib/native.js';

/** The extension's side alone, with an invented program that answers what it is told. */
function fake(count, answer) {
  const base = { done: false, archived: false };
  const store = { state: emptyState() };
  store.state.host.notes = 'n';
  for (let n = 0; n < count; n += 1) store.state.items[`p${n}`] = { id: `p${n}`, base, done: false, archived: false, createdAt: 0, holdUntil: 0 };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (_, run) => run() } } });
  globalThis.chrome = {
    storage: { local: { get: async () => structuredClone(store), set: async (values) => Object.assign(store, structuredClone(values)) } },
    runtime: { sendNativeMessage: async (_, message) => answer(message) },
  };
  return store;
}
const written = ({ items }) => items.map(({ id, base }) => (base ? { id, status: 'deleted' } : { id, status: 'ok', done: false, archived: false }));

test('a note that was missing deleted nothing, even if the sync stops halfway', async () => {
  let calls = 0;
  const store = fake(450, (message) => {
    calls += 1;
    if (calls === 2) return { ok: false, error: 'busy', place: 'folder' };
    if (calls === 1) return { ok: true, place: 'folder', notes: 'n', missing: ['Tareas.md'], results: message.items.map(({ id }) => ({ id, status: 'ok', done: false, archived: false })) };
    return { ok: true, place: 'folder', notes: 'n', missing: [], results: message.items.map(({ id }) => (Number(id.slice(1)) < 200 ? { id, status: 'ok', done: false, archived: false } : written({ items: message.items.filter((i) => i.id === id) })[0])) };
  });
  assert.equal(await syncNotes(), false);
  assert.equal(await syncNotes(), true);
  const items = Object.values(store.state.items);
  assert.equal(items.filter((item) => item.gone || item.archived || !item.base).length, 0);
});

test('an answer about other notes is never applied', async () => {
  const store = fake(3, ({ items }) => ({ ok: true, place: 'folder', notes: 'otras', missing: [], results: written({ items: items ?? [] }) }));
  await syncNotes();
  assert.equal(Object.values(store.state.items).filter((item) => item.gone).length, 0);
  assert.equal(store.state.host.notes, 'otras');
});
