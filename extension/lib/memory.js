// Decides, from a few readings, how short of memory the Mac is. Pure functions.

const MINUTE = 60_000;
const GB = 2 ** 30;
export const CRITICAL = 4;
const WARNING = 2;
/** Readings kept; older ones say nothing, for example after the Mac slept. */
const KEEP = 12;
const STALE = 10 * MINUTE;
/** One spike means nothing: how many readings in a row, and over how long. */
const LIMIT_RUN = [3, 8_000];
const TIGHT_RUN = [2, 20_000];
/** Swap that grows this much over the last readings comes before the warning. */
const SWAP_TOTAL = GB;
const SWAP_STEP = 256 * 2 ** 20;
/** How long a dismissed notice stays away, unless the Mac recovers before. */
export const DISMISSED = 120 * MINUTE;
export const PAUSE = 10 * MINUTE;
const RECOVERED = 5 * MINUTE;

export const emptyMemory = () => ({
  state: 'unknown', error: '', readings: [], calmSince: 0, notice: 0, quietUntil: 0, heard: {}, report: null, result: null, untold: false, misses: 0,
});

const last = (readings) => readings.at(-1);
const grown = (readings, n) => readings.slice(-n).map((r, at, all) => (at ? r.swap - all[at - 1].swap : 0)).slice(1);

/** Whether the latest readings all pass, being enough and over enough time. */
function run(readings, [count, time], test) {
  const from = readings.findLastIndex((reading) => !test(reading)) + 1;
  return readings.length - from >= count && last(readings).at - readings[from].at >= time;
}

function swapping(readings) {
  const steps = grown(readings, 4);
  return steps.length === 3 && steps.every((step) => step > 0) && steps.reduce((a, b) => a + b, 0) >= SWAP_TOTAL;
}

/** Add a reading and draw conclusions. */
export function advance(memory, reading, now) {
  const recent = memory.readings.filter((r) => now - r.at < STALE && r.at <= now);
  // Asking twice at once, for example from two windows, is a single reading.
  if (recent.length && now - last(recent).at < 4000) recent.pop();
  const readings = [...recent, { ...reading, at: now }].slice(-KEEP);
  const level = (min) => (r) => r.level >= min;
  let { state } = memory;
  if (run(readings, LIMIT_RUN, level(CRITICAL))) state = 'limit';
  else if (run(readings, TIGHT_RUN, level(WARNING)) || swapping(readings)) state = 'tight';
  else if ((state === 'unknown' && reading.level < WARNING) || (readings.length > 1 && readings.slice(-2).every((r) => r.level < WARNING))) state = 'calm';
  const next = { ...memory, state, error: '', misses: 0, readings, calmSince: state === 'calm' ? memory.calmSince || now : 0 };
  if (state === 'calm') {
    if (memory.notice) Object.assign(next, { notice: 0, quietUntil: now + PAUSE });
    if (now - next.calmSince >= RECOVERED) next.quietUntil = 0;
  }
  return next;
}

/** What will not pass by itself: asking often is useless. */
export const LASTING = ['off', 'not_installed', 'old_program', 'unsupported'];

/**
 * A look without an answer. Short of memory the program may be late, which is no
 * reason to forget what is known; after a few in a row nothing can be said.
 */
export function failed(memory, error) {
  const misses = memory.misses + 1;
  if (!LASTING.includes(error) && memory.state !== 'unknown' && misses < 4) return { ...memory, misses };
  return { ...memory, misses, state: 'unknown', error, readings: [], calmSince: 0, notice: 0 };
}

/** Minutes until the next look: rarely when calm, often when something moves. */
export function pace(memory) {
  const [step = 0] = grown(memory.readings, 2);
  const tense = memory.state === 'tight' || memory.state === 'limit' || last(memory.readings)?.level > 1 || step >= SWAP_STEP;
  return tense ? 0.5 : 3;
}

/** Whether to keep looking every few seconds, to tell a spike from the real thing. */
export const unsure = (memory) => memory.state !== 'limit' && last(memory.readings)?.level === CRITICAL;

export const mayTell = (memory, now) => ['tight', 'limit'].includes(memory.state) && !memory.notice && now >= memory.quietUntil;

/** The middle one of several readings, because the number moves by itself. */
export const middle = (readings) => [...readings].sort((a, b) => a.available - b.available)[Math.floor(readings.length / 2)];

/** What changed between two readings, or 0 when it is within the usual swing. */
export function gained(before, after) {
  const change = after.available - before.available;
  return Math.abs(change) >= Math.max(256 * 2 ** 20, after.total * 0.03) ? change : 0;
}
