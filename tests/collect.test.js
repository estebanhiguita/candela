import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY } from '../extension/lib/rules.js';

const area = (data) => ({
  get: async (names) => structuredClone(names === undefined ? data
    : Object.fromEntries([names].flat().filter((n) => n in data).map((n) => [n, data[n]]))),
  set: async (values) => { Object.assign(data, structuredClone(values)); },
  remove: async (names) => { for (const name of [names].flat()) delete data[name]; },
  getKeys: async () => Object.keys(data),
});

const local = {};
let tabs = [];
globalThis.chrome = {
  storage: { local: area(local), session: area({}) },
  tabs: { query: async () => structuredClone(tabs) },
  scripting: {
    executeScript: async () => [{ result: { draft: false, frames: 0, page: { title: 'T', description: '', text: 'x', words: 1 } } }],
  },
};
const locks = new Map();
Object.defineProperty(globalThis, 'navigator', {
  value: {
    locks: {
      request: (name, work) => {
        const run = (locks.get(name) ?? Promise.resolve()).then(work);
        locks.set(name, run.catch(() => {}));
        return run;
      },
    },
  },
});
const { forgetSensitive, scan } = await import('../extension/lib/collect.js');
const probes = () => Object.keys(local).filter((name) => name.startsWith('probe:')).length;
const old = { id: 1, url: 'https://example.com/a', title: 'T', status: 'complete', lastAccessed: Date.now() - 5 * DAY };

test('a session restored late keeps its answers', async () => {
  tabs = [old];
  await scan();
  assert.equal(local.state.candidates.length, 1);
  tabs = [];
  await scan();
  assert.equal(local.state.candidates.length, 0);
  tabs = [{ ...old, id: 9, status: 'unloaded', discarded: true }];
  await scan();
  assert.deepEqual(local.state.candidates[0].tabIds, [9]);
});

test('what was read is forgotten a day after closing', async () => {
  tabs = [];
  await scan();
  assert.equal(probes(), 1);
  for (const key of Object.keys(local.missing)) local.missing[key] -= DAY;
  await scan();
  assert.equal(probes(), 0);
});

test('a site marked as private is forgotten at once', async () => {
  tabs = [old];
  await scan();
  local.state.settings.sensitive = ['example.com'];
  await forgetSensitive();
  assert.deepEqual([probes(), local.state.candidates.length], [0, 0]);
});
