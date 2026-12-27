// Watches the memory of the Mac and frees some from forgotten tabs. The
// readings live in session storage: they mean nothing after a restart.
import { findIdle, IDLE, putToSleep } from './idle.js';
import { advance, CRITICAL, emptyMemory, failed, LASTING, mayTell, middle, pace, PAUSE, unsure } from './memory.js';
import { readMemory } from './native.js';
import { load } from './store.js';

const ALARM = 'memory';
/** Tabs put to sleep before looking again. */
const BATCH = 3;
const RECHECK = 5000;
const SETTLE = 4000;
/** Chrome stops a worker that takes five minutes. The next look continues. */
const MOST = 3 * 60_000;

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const working = (work, options = {}) => navigator.locks.request('memory', options, work);
/** Requests of the owner that wait for the automatic step to make room. */
let waiting = 0;
function first(work) {
  waiting += 1;
  return working(() => {
    waiting -= 1;
    return work();
  });
}

export async function memoryNow() {
  return { ...emptyMemory(), ...(await chrome.storage.session.get('memory')).memory };
}

export function changeMemory(change) {
  return navigator.locks.request('memory-state', async () => {
    const memory = change(await memoryNow());
    await chrome.storage.session.set({ memory });
    return memory;
  });
}

async function look() {
  const reply = await readMemory();
  const audible = await chrome.tabs.query({ audible: true });
  return changeMemory((memory) => {
    const now = Date.now();
    const heard = Object.fromEntries(Object.entries(memory.heard).filter(([, at]) => now - at < IDLE));
    for (const tab of audible) heard[tab.id] = now;
    return { ...(reply.ok ? advance(memory, reply.memory, now) : failed(memory, reply.error)), heard };
  });
}

/** The repeating alarm is only made again when its pace changes. */
async function schedule(minutes) {
  const alarm = await chrome.alarms.get(ALARM);
  if (!minutes) await chrome.alarms.clear(ALARM);
  else if (alarm?.periodInMinutes !== minutes) await chrome.alarms.create(ALARM, { periodInMinutes: minutes });
}

const latest = (memory) => memory.readings.at(-1);

/** At the limit: the oldest safe tabs sleep, a few at a time, until it is over. */
async function relieve(known) {
  const start = Date.now();
  const before = latest(known);
  const { pages } = await findIdle(known.heard);
  const queue = pages.filter((page) => !page.why).flatMap(({ key, tabIds }) => tabIds.map((id) => ({ id, key })));
  // Waiting for a page or for another window may take long: never act on an old reading.
  let over = false;
  const still = async () => {
    let now = await memoryNow();
    if (now.misses || Date.now() - latest(now).at > SETTLE) now = await look();
    const { settings } = await load();
    over = Boolean(waiting || now.misses || latest(now)?.level !== CRITICAL || !settings.optimizer || !settings.autoSleep);
    return !over;
  };
  while (queue.length && Date.now() - start < MOST && !over && await still()) {
    const names = await putToSleep(queue.splice(0, BATCH), (await memoryNow()).heard, still);
    if (!names.length) continue;
    // Told even if the worker stops here.
    await changeMemory((memory) => {
      const old = memory.report;
      return { ...memory, untold: true, report: { at: Date.now(), before: old?.before ?? before, after: null, names: [...(old?.names ?? []), ...names] } };
    });
    await wait(SETTLE);
    const memory = await look();
    if (memory.misses) return;
    const after = latest(memory);
    if (after) await changeMemory((m) => (m.report ? { ...m, report: { ...m.report, after } } : m));
    if (!after || after.level < CRITICAL) return;
  }
}

/** One look, and what follows from it. `tell` is called when there is something new to say. */
export function watch(tell, options) {
  return working(async (lock) => {
    // Another look is already at work.
    if (!lock) return;
    const { settings } = await load();
    if (!settings.optimizer) {
      await schedule(0);
      await changeMemory((memory) => failed(memory, 'off'));
      await tell(false);
      return;
    }
    let memory = await look();
    // Without the program there is nothing to look at; the half-hour check asks again.
    await schedule(LASTING.includes(memory.error) ? 0 : pace(memory));
    for (let n = 0; n < 3 && unsure(memory); n += 1) {
      await wait(RECHECK);
      memory = await look();
    }
    const told = memory.report?.at ?? 0;
    // One lower reading does not end the alarm, but is enough to leave tabs alone.
    if (memory.state === 'limit' && !memory.misses && latest(memory).level === CRITICAL && settings.autoSleep) {
      await relieve(memory);
      memory = await memoryNow();
    }
    const busy = (memory.report?.at ?? 0) !== told;
    // First see what sleeping achieved; the next look may suggest the rest.
    if (!busy && !waiting && mayTell(memory, Date.now())) {
      const { pages } = await findIdle(memory.heard);
      memory = await changeMemory((m) => (pages.length
        ? { ...m, notice: Date.now(), untold: true } : { ...m, quietUntil: Date.now() + PAUSE }));
    }
    if (memory.state !== 'unknown') await schedule(pace(memory));
    // Nothing is opened while tabs are still being put to sleep.
    const news = memory.untold && Boolean(memory.notice || memory.report) && !(busy && memory.state === 'limit');
    if (news) await changeMemory((m) => ({ ...m, untold: false }));
    await tell(news);
  }, options);
}

async function measure() {
  const readings = [];
  for (let n = 0; n < 3; n += 1) {
    if (n) await wait(500);
    const reply = await readMemory();
    if (!reply.ok) return null;
    readings.push(reply.memory);
  }
  return middle(readings);
}

/** Put to sleep what the owner chose, and measure what it changed. */
export function sleepNow(wanted) {
  return first(async () => {
    const before = await measure();
    const names = await putToSleep(wanted, (await memoryNow()).heard);
    return finish({ did: 'sleep', before, names, asked: wanted.length });
  });
}

/** Measure around closing, without holding back its answer. */
export function closeNow(close, answer) {
  return first(async () => {
    const before = await measure();
    let closed;
    try {
      closed = await close((await memoryNow()).heard);
    } catch (error) {
      answer(Promise.reject(error));
      return;
    }
    answer(closed);
    if (closed.outcome.closed) await finish({ did: 'close', before, names: Array(closed.outcome.closed).fill(''), asked: closed.outcome.closed });
  });
}

async function finish({ did, before, names, asked }) {
  if (names.length) await wait(SETTLE);
  const after = names.length ? await measure() : before;
  const result = { at: Date.now(), did, count: names.length, left: asked - names.length, before, after };
  // The suggestion was followed: give it a while before the next one.
  await changeMemory((memory) => ({ ...memory, result, notice: 0, quietUntil: Math.max(memory.quietUntil, Date.now() + PAUSE) }));
  return result;
}
