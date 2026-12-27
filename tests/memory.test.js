import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, DISMISSED, emptyMemory, failed, gained, mayTell, middle, pace, unsure } from '../extension/lib/memory.js';

const GB = 2 ** 30;
/** Feeds readings as [seconds since the previous one, level, swap in GB]. */
function feed(steps, memory = emptyMemory(), now = 1e12) {
  for (const [wait, level, swap = 0] of steps) {
    now += wait * 1000;
    memory = advance(memory, { level, swap: swap * GB, available: GB, total: 36 * GB }, now);
  }
  return { memory, now };
}
const state = (...steps) => feed(steps).memory.state;

test('a brief spike changes nothing', () => {
  assert.equal(state([0, 1], [180, 2], [30, 1]), 'calm');
  assert.equal(state([0, 1], [180, 4], [5, 4], [5, 1]), 'calm');
  assert.equal(state([0, 1], [180, 4], [1, 4], [1, 4], [1, 4]), 'calm', 'asking at once is one reading');
  assert.equal(state([0, 4]), 'unknown', 'nor does it say that all is well');
  assert.equal(state([0, 4], [5, 1]), 'calm');
});

test('readings in a row do', () => {
  assert.equal(state([0, 1], [180, 2], [30, 2]), 'tight');
  assert.equal(state([0, 1], [180, 4], [5, 4], [5, 4]), 'limit');
  assert.equal(state([0, 4], [5, 4], [5, 4], [5, 2]), 'limit', 'one lower reading is not a recovery');
  assert.equal(state([0, 4], [5, 4], [5, 4], [5, 2], [30, 2]), 'tight');
  assert.equal(state([0, 2], [30, 2], [30, 1], [30, 1]), 'calm');
  assert.equal(state([0, 1], [180, 2], [700, 2]), 'calm', 'the Mac was asleep in between');
});

test('swap growing fast is an early sign, slow or old swap is not', () => {
  assert.equal(state([0, 1, 0], [30, 1, 0.4], [30, 1, 0.8], [30, 1, 1.2]), 'tight');
  assert.equal(state([0, 1, 0], [30, 1, 0.1], [30, 1, 0.2], [30, 1, 0.3]), 'calm');
  assert.equal(state([0, 1, 8], [30, 1, 8], [30, 1, 8], [30, 1, 8]), 'calm');
  assert.equal(state([0, 1, 0], [30, 1, 1.5], [30, 1, 1.5], [30, 1, 1.5]), 'calm', 'a single jump');
});

test('it looks rarely when calm and often when something moves', () => {
  assert.equal(pace(feed([[0, 1], [180, 1]]).memory), 3);
  assert.equal(pace(feed([[0, 1], [180, 2]]).memory), 0.5);
  assert.equal(pace(feed([[0, 1, 0], [180, 1, 0.3]]).memory), 0.5);
  assert.equal(pace(feed([[0, 2], [30, 2], [30, 1]]).memory), 0.5);
  assert.equal(unsure(feed([[0, 4]]).memory), true);
  assert.equal(unsure(feed([[0, 4], [5, 4], [5, 4]]).memory), false);
});

test('a dismissed notice waits for a recovery or for a while', () => {
  let { memory, now } = feed([[0, 2], [30, 2]]);
  assert.equal(mayTell(memory, now), true);
  assert.equal(mayTell({ ...memory, notice: now }, now), false);
  memory = { ...memory, quietUntil: now + DISMISSED };
  assert.equal(mayTell(memory, now + DISMISSED - 1), false);
  assert.equal(mayTell(memory, now + DISMISSED), true);
  const brief = feed([[30, 1], [30, 1], [30, 2], [30, 2]], memory, now);
  assert.equal(mayTell(brief.memory, brief.now), false, 'a short break is not a recovery');
  const recovered = feed([[30, 1], [30, 1], [200, 1], [150, 1], [30, 2], [30, 2]], memory, now);
  assert.equal(mayTell(recovered.memory, recovered.now), true);
});

test('a notice goes away with the problem', () => {
  const { memory, now } = feed([[0, 2], [30, 2]]);
  assert.equal(feed([[30, 1], [30, 1]], { ...memory, notice: now }, now).memory.notice, 0);
  assert.equal(failed({ ...memory, notice: now }, 'not_installed').notice, 0);
  assert.equal(mayTell(failed(memory, 'off'), now), false);
});

test('a late answer does not make it forget, several do', () => {
  const { memory, now } = feed([[0, 2], [30, 2]]);
  let late = failed({ ...memory, notice: now }, 'timeout');
  assert.deepEqual([late.state, late.notice, pace(late)], ['tight', now, 0.5]);
  assert.equal(feed([[60, 2]], late, now).memory.misses, 0);
  for (let n = 0; n < 3; n += 1) late = failed(late, 'timeout');
  assert.deepEqual([late.state, late.error, late.notice], ['unknown', 'timeout', 0]);
});

test('a change within the usual swing is not a result', () => {
  const at = (available) => ({ available: available * GB, total: 36 * GB });
  assert.equal(gained(at(10), at(10.9)), 0);
  assert.equal(gained(at(10), at(12)), 2 * GB);
  assert.equal(gained(at(10), at(8)), -2 * GB);
  assert.equal(middle([at(9), at(1), at(5)]).available, 5 * GB);
});
