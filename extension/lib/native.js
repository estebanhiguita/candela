import { applyNote, startNotes, toMessage, toSync } from './items.js';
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
    return reply?.ok ? reply : { ...reply, ok: false, error: reply?.error ?? 'internal' };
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

const PLACES = ['obsidian', 'folder', 'none'];

/** The name of the notes that answered when they are not the ones known here, or null. */
function otherNotes(reply, known) {
  if (reply.place === 'none' || !(reply.ok || reply.error === 'other_notes')) return null;
  // An old program does not name them, and the ones it used are the same after updating it.
  const name = reply.notes ?? '';
  return name === known || (!known && reply.unnamed) ? null : name;
}

const HOMES = { true: 'Archivo.md', false: 'Tareas.md' };

async function exchange() {
  const state = await load();
  const notes = state.host.notes ?? '';
  const messages = toSync(state, Date.now()).map(toMessage);
  let reply = messages.length ? { ok: true } : await send({ type: 'ping' });
  let missing = [];
  const joined = new Set();
  for (let at = 0; reply.ok && at < messages.length; at += BATCH) {
    // A note that was not there deleted nothing, though the first batch wrote it again.
    const batch = messages.slice(at, at + BATCH)
      .map((sent) => (sent.base && !sent.lookup && missing.includes(HOMES[sent.base.archived]) ? { ...sent, base: null } : sent));
    reply = await send({ type: 'sync', notes, items: batch });
    if (!reply.ok || !Array.isArray(reply.results) || reply.place === 'none' || otherNotes(reply, notes) !== null) break;
    missing = [...missing, ...(reply.missing ?? [])];
    const byId = new Map(reply.results.map((result) => [result.id, result]));
    await update((s) => {
      // Stored, in case the next batches do not get an answer.
      for (const item of Object.values(s.items)) if (item.base && !item.gone && missing.includes(HOMES[item.base.archived]) && !joined.has(item.id)) item.base = null;
      for (const { id } of batch) joined.add(id);
      for (const sent of batch) {
        if (byId.has(sent.id)) applyNote(s, sent, byId.get(sent.id), Date.now());
      }
    });
  }
  return { reply, other: otherNotes(reply, notes) };
}

/** Bring the note and the saved pages together. What fails stays waiting. */
export function syncNotes() {
  return navigator.locks.request('notes', async () => {
    let { reply, other } = await exchange();
    // The owner chose another folder: everything is written there again.
    for (let turn = 0; other !== null && turn < 2; turn += 1) {
      await update((state) => startNotes(state, other));
      ({ reply, other } = await exchange());
    }
    await update((state) => {
      const { place, notes } = state.host;
      state.host = {
        ok: reply.ok, error: reply.ok ? '' : reply.error, at: Date.now(), notes: reply.ok && reply.notes ? reply.notes : notes,
        place: PLACES.includes(reply.place) ? reply.place : place,
      };
    });
    return reply.ok;
  });
}
