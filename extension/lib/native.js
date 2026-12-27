import { applyNote, toMessage, toSync } from './items.js';
import { load, update } from './store.js';

const HOST = 'dev.pestanas.notes';
const BATCH = 200;

async function send(message, timeout = 60_000) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), timeout);
  });
  try {
    const call = chrome.runtime.sendNativeMessage(HOST, { protocol: 1, ...message });
    const reply = await Promise.race([call, late]);
    return reply?.ok ? reply : { ok: false, error: reply?.error ?? 'internal' };
  } catch (error) {
    const text = String(error?.message);
    if (/not found/i.test(text)) return { ok: false, error: 'not_installed' };
    return { ok: false, error: text === 'timeout' ? 'timeout' : 'host_failed' };
  } finally {
    clearTimeout(timer);
  }
}

/** How short of memory the Mac is. It does not need the notes, nor waits for them. */
export async function readMemory() {
  const reply = await send({ type: 'memory' }, 10_000);
  // Up to version 1.3 the program does not know this request.
  if (!reply.ok) return { ok: false, error: reply.error === 'bad_request' ? 'old_program' : reply.error };
  const { level, swap, available, total } = reply.memory ?? {};
  const sound = [1, 2, 4].includes(level) && [swap, available, total].every((n) => Number.isFinite(n) && n >= 0) && total > 0;
  return sound ? { ok: true, memory: { level, swap, available, total } } : { ok: false, error: 'internal' };
}

/** Bring the note and the saved pages together. What fails stays waiting. */
export function syncNotes() {
  return navigator.locks.request('notes', async () => {
    const messages = toSync(await load(), Date.now()).map(toMessage);
    let reply = messages.length ? { ok: true } : await send({ type: 'ping' });
    for (let at = 0; reply.ok && at < messages.length; at += BATCH) {
      const batch = messages.slice(at, at + BATCH);
      reply = await send({ type: 'sync', items: batch });
      if (!reply.ok || !Array.isArray(reply.results)) break;
      const byId = new Map(reply.results.map((result) => [result.id, result]));
      await update((state) => {
        for (const sent of batch) {
          if (byId.has(sent.id)) applyNote(state, sent, byId.get(sent.id), Date.now());
        }
      });
    }
    await update((state) => {
      state.host = { ok: reply.ok, error: reply.ok ? '' : reply.error, at: Date.now() };
    });
    return reply.ok;
  });
}
