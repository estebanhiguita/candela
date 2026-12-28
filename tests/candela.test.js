import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alarm, answer, emptyCandela, remark, told, TOUR, wasTold } from '../extension/lib/candela.js';
import { emptyState } from '../extension/lib/items.js';
import { emptyMemory } from '../extension/lib/memory.js';
import { DAY } from '../extension/lib/rules.js';

const NOW = new Date(2026, 4, 20, 10).getTime();
const item = (id, extra = {}) => ({
  id, title: `Página ${id}`, task: '', url: `https://${id}.example/`, kind: 'leer', minutes: 5, createdAt: NOW - 4 * DAY, touchedAt: NOW - 4 * DAY,
  done: false, archived: false, reason: '', snoozeUntil: 0, doneAt: 0, keys: [id], base: null, ...extra,
});
function make({ today = [], saved = [], candidates = [], host = { ok: true, error: '' }, settings = {}, memory = {}, ...rest } = {}) {
  const state = emptyState();
  for (const entry of [...today, ...saved]) state.items[entry.id] = entry;
  state.daily.ids = today.map((entry) => entry.id);
  Object.assign(state, { candidates, host });
  Object.assign(state.settings, settings);
  return { route: 'hoy', state, memory: { ...emptyMemory(), state: 'calm', ...memory }, idle: null, popup: false, cord: true, candela: emptyCandela(), now: NOW, ...rest };
}
const candidate = (host, days = 5) => ({ key: `${host}${days}`, url: `https://${host}/${days}`, title: `Sobre ${host}`, task: '', seenAt: NOW - days * DAY, tabIds: [1] });
const runs = (said) => said.acts.map(({ run }) => run);
const page = (key, extra = {}) => ({ key, tabIds: [key.length], why: '', ...extra });

test('Hoy: adds up real minutes and offers the shortest only when there is one', () => {
  const said = remark(make({ today: [item('a', { minutes: 10 }), item('b', { minutes: 6 }), item('c', { minutes: 3 })] }));
  assert.equal(said.text, 'Las tres de hoy suman unos 19 minutos.');
  assert.deepEqual(said.acts[0], { label: 'Empezar por la más corta', run: 'front', arg: 'c' });
  // It is already on top, there is a tie, or nobody knows how long one takes.
  assert.deepEqual(runs(remark(make({ today: [item('a', { minutes: 2 }), item('b')] }))), ['hush']);
  assert.deepEqual(runs(remark(make({ today: [item('a', { minutes: 9 }), item('b'), item('c')] }))), ['hush']);
  const unknown = remark(make({ today: [item('a', { minutes: 0 }), item('b')] }));
  assert.ok(!/minuto/.test(unknown.text) && /Hoy hay dos/.test(unknown.text));
  assert.equal(remark(make({ today: [item('a')] })).text, 'Solo queda esta para hoy.');
});

test('Hoy without pages: finished, with some saved, or empty', () => {
  const finished = remark(make({ saved: [item('a', { done: true, doneAt: NOW - 1000 }), item('b')] }));
  assert.deepEqual([finished.key, finished.mood, runs(finished)[0]], ['hoy:fin', 'glad', 'sleep']);
  assert.equal(remark(make({ saved: [item('a', { done: true, doneAt: NOW - 2 * DAY }), item('b')] })).key, 'hoy:nada', 'yesterday does not count');
  assert.match(remark(make({ saved: [item('a'), item('b')] })).text, /^Tienes 2 guardadas\./);
  assert.match(remark(make({ saved: [item('a')] })).text, /^Tienes una guardada\./);
  assert.match(remark(make()).text, /^Para empezar/);
});

test('Por cerrar: the biggest site, or the oldest page', () => {
  const list = [candidate('www.huerta.example', 4), candidate('www.huerta.example', 5), candidate('www.huerta.example', 6), candidate('faros.example', 9)];
  const said = remark(make({ route: 'cerrar', candidates: list }));
  assert.equal(said.text, 'Tres son de huerta.example. ¿Las vemos juntas?');
  assert.deepEqual(runs(said), ['gather', 'hush']);
  assert.match(remark(make({ route: 'cerrar', candidates: list.slice(2) })).text, /es «Sobre faros\.example»: 9 días\.$/);
  assert.match(remark(make({ route: 'cerrar', candidates: [...list, candidate('huerta.example', 3)] })).text, /^Tres son de www\.huerta\.example\./);
  // Without "www" it is another group on the shelf, so it is not counted here.
  assert.ok(!runs(remark(make({ route: 'cerrar', candidates: [candidate('huerta.example', 3), ...list.slice(1)] }))).includes('gather'));
  // All of one site: putting them together would change nothing.
  assert.ok(!runs(remark(make({ route: 'cerrar', candidates: list.slice(0, 3) }))).includes('gather'));
  assert.equal(remark(make({ route: 'cerrar', candidates: [candidate('a.example', 0)] })), null);
  // In the popup she explains what its text leaves out.
  assert.match(remark(make({ route: 'cerrar', popup: true, candidates: [candidate('a.example', 0)] })).text, /^Toca un libro/);
  assert.equal(remark(make({ route: 'cerrar' })).key, 'cerrar:nada');
});

test('Guardadas: the one waiting longest, never one of today or postponed', () => {
  const said = remark(make({ route: 'guardadas', today: [item('hoy', { createdAt: NOW - 30 * DAY })], saved: [
    item('luego', { createdAt: NOW - 20 * DAY, snoozeUntil: NOW + DAY }), item('vieja', { createdAt: NOW - 12 * DAY }), item('nueva'), item('hecha', { createdAt: NOW - 40 * DAY, done: true })] }));
  assert.equal(said.text, 'De las que no están en Hoy ni pospuestas, la que más lleva esperando es «Página vieja»: 12 días.');
  assert.match(remark(make({ route: 'guardadas', saved: [item('vieja', { createdAt: NOW - 12 * DAY }), item('nueva')] })).text, /^La que más lleva/);
  assert.deepEqual(said.acts[0], { label: 'Traerla a hoy', run: 'today', arg: 'vieja' });
  assert.equal(remark(make({ route: 'guardadas', saved: [item('a', { createdAt: NOW })] })), null);
  assert.equal(remark(make({ route: 'guardadas' })).key, 'guardadas:nada');
  assert.equal(remark(make({ route: 'ajustes' })), null);
});

test('Memoria: calm, tight, at the limit and unseen', () => {
  const idle = { pages: [page('a', { tabIds: [1, 2] }), page('b'), page('c', { why: 'unknown' })], drafts: 0 };
  const calm = remark(make({ route: 'memoria', idle }));
  assert.deepEqual([calm.key, calm.mood], ['memoria:calm', 'glad']);
  for (const state of ['tight', 'limit']) {
    const said = remark(make({ route: 'memoria', idle, memory: { state } }));
    assert.match(said.text, /^¿Duermo las 3 que más llevas sin mirar\?/, 'tabs, not pages, and only the safe ones');
    assert.deepEqual([said.mood, said.key, runs(said)], ['worry', `memoria:${state}`, ['free', 'hush']]);
  }
  assert.equal(remark(make({ route: 'memoria', memory: { state: 'tight' } })), null, 'nothing until the tabs are known');
  assert.match(remark(make({ route: 'memoria', idle: { pages: [] }, memory: { state: 'tight' } })).text, /No encuentro/);
  assert.equal(remark(make({ route: 'memoria', idle: { pages: [], left: 2 }, memory: { state: 'tight' } })), null, 'all left awake on purpose');
  assert.deepEqual(runs(alarm(make({ route: 'memoria', idle: { pages: [] }, memory: { state: 'tight', notice: NOW } }))), ['quiet'], 'it can be put off');
  assert.equal(remark(make({ route: 'memoria', memory: { state: 'unknown', error: 'off' } })).key, 'memoria:blind');
  assert.equal(remark(make({ route: 'memoria', memory: { state: 'unknown' } })), null, 'still reading');
});

test('the notice of memory: told by her with the way to put it off, up to ten', () => {
  const many = { pages: Array.from({ length: 14 }, (_, n) => page(`p${n}`, { tabIds: [n] })), drafts: 0 };
  const said = alarm(make({ idle: many, memory: { state: 'tight', notice: NOW } }));
  assert.equal(said.text, 'Tu Mac va justo de memoria. ¿Duermo las 10 que más llevas sin mirar? Siguen en su sitio.');
  assert.deepEqual(said.acts, [{ label: 'Dormir 10', run: 'free' }, { label: 'Ahora no', run: 'quiet' }]);
  assert.match(alarm(make({ idle: { pages: [page('a')], left: 2 }, memory: { state: 'tight', notice: NOW } })).text, /¿Duermo una de las que llevas sin mirar\? Sigue/, 'the one that waits the longest may be unticked');
  assert.match(alarm(make({ idle: many, memory: { state: 'limit', notice: NOW } })).text, /^Tu Mac está al límite/);
  assert.equal(alarm(make({ idle: many, memory: { state: 'tight', notice: 0 } })), null, 'put off');
  assert.equal(alarm(make({ memory: { state: 'tight', notice: NOW } })), null);
  assert.equal(alarm(make({ idle: { pages: [] }, memory: { state: 'tight', notice: NOW } })), null, 'the notice of the screen tells it');
  const unsure = alarm(make({ idle: { pages: [page('a', { why: 'used' })] }, memory: { state: 'tight', notice: NOW } }));
  assert.deepEqual(unsure.acts.map(({ label }) => label), ['Ver cuáles', 'Ahora no']);
});

test('Obsidian: before any remark, once a day, and never in Ajustes', () => {
  const context = make({ today: [item('a')], host: { ok: false, error: 'no_access' } });
  assert.equal(remark(context).key, 'obsidian');
  assert.equal(remark({ ...context, route: 'ajustes' }), null);
  const candela = { ...context.candela, ...told(context.candela, 'obsidian', context.state, NOW) };
  assert.equal(remark({ ...context, candela }).key, 'hoy:una');
  assert.equal(remark({ ...context, candela, now: NOW + DAY }).key, 'obsidian');
  // Not using it at all is fine.
  assert.equal(remark(make({ today: [item('a')], host: { ok: false, error: 'not_installed' } })).key, 'hoy:una');
});

test('nothing is repeated until the next morning, which is not midnight', () => {
  const { state } = make();
  const late = new Date(2026, 4, 20, 23).getTime();
  let candela = emptyCandela();
  for (const key of ['hoy', 'cerrar', 'hoy']) candela = { ...candela, ...told(candela, key, state, late) };
  assert.deepEqual(candela.told.keys, ['hoy', 'cerrar']);
  assert.ok(wasTold(candela, 'hoy', state, new Date(2026, 4, 21, 2).getTime()));
  const next = new Date(2026, 4, 21, 9).getTime();
  assert.ok(!wasTold(candela, 'hoy', state, next));
  assert.deepEqual(told(candela, 'memoria:calm', state, next).told.keys, ['memoria:calm']);
});

test('answers depend on what is true now', () => {
  const say = (arg, options) => answer({ id: 'answer', arg }, make(options)).text;
  assert.equal(say('start', { today: [item('a', { minutes: 9 }), item('b', { minutes: 1 })] }), 'Por «Página b»: es la más corta, 1 minuto.');
  assert.match(say('start', { today: [item('a'), item('b')] }), /^Por la de arriba, o toca otro/);
  assert.match(say('start', { candidates: [candidate('a.example')] }), /En Por cerrar hay 1 página/);
  assert.match(say('arrive', { settings: { morningHour: 1 } }), /a partir de la 1,/);
  assert.match(say('which', { settings: { staleDays: 1 } }), /pasan 1 día sin/);
  assert.match(say('notes'), /^Sí\./);
  assert.match(say('notes', { host: { ok: false, error: 'no_access' } }), /^Ahora mismo no\./);
  assert.match(say('alone', { settings: { autoSleep: false } }), /^No\./);
  assert.match(say('alone', { memory: { state: 'unknown' } }), /no veo la memoria/);
  assert.match(say('alone'), /^Solo si el Mac llega al límite/);
  assert.match(say('mac', { memory: { state: 'unknown' } }), /^No lo sé/);
  assert.match(answer({ id: 'tour', arg: 2 }, make({ memory: { state: 'unknown', error: 'off' } })).text, /puedes dormir/, 'no promise to warn');
});

test('she never offers more than two actions, nor says more than fits', () => {
  const idle = { pages: [page('a')], drafts: 0 };
  const cases = [{}, { today: [item('a', { minutes: 9 }), item('b')] }, { saved: [item('a', { title: 'Larga '.repeat(40) })] },
    { candidates: [1, 2, 3].map((n) => candidate('a.example', n)).concat(candidate('b.example')) }, { memory: { state: 'limit', notice: NOW } },
    { host: { ok: false, error: 'timeout' }, saved: [item('a')] }];
  const said = [];
  for (const cord of [true, false]) for (const popup of [true, false]) for (const route of ['hoy', 'cerrar', 'guardadas', 'memoria', 'ajustes']) for (const extra of cases) {
    const context = make({ route, popup, cord, idle, ...extra });
    said.push(remark(context), alarm(context), ...TOUR.map((_, arg) => answer({ id: 'tour', arg }, context)), ...['hello', 'awake', 'bye'].map((id) => answer({ id }, context)));
    const list = answer({ id: 'ask' }, context);
    assert.equal(list.acts.some(({ run }) => run === 'sleep'), !cord, 'a way to put her to sleep everywhere');
    for (const { run, arg } of list.acts) if (run === 'answer') said.push(answer({ id: run, arg }, context));
  }
  for (const entry of said.filter(Boolean)) {
    assert.ok(entry.acts.length > 0 && entry.acts.length <= 2, entry.text);
    assert.ok(entry.text.length <= 150, `${entry.text.length}: ${entry.text}`);
    assert.ok(!/undefined|NaN|null|\p{Extended_Pictographic}/u.test(entry.text), entry.text);
  }
});

test('she speaks of Obsidian only to who keeps the notes there', () => {
  const hosts = { folder: { ok: true, error: '', place: 'folder' }, none: { ok: true, error: '', place: 'none' }, nothing: { ok: false, error: 'not_installed' }, refused: { ok: false, error: 'no_access', place: 'folder' } };
  for (const [name, host] of Object.entries(hosts)) for (const route of ['hoy', 'cerrar', 'guardadas', 'memoria', 'ajustes']) {
    const context = make({ route, host, today: [item('a')], cord: false });
    const list = answer({ id: 'ask' }, context).acts;
    const said = [remark(context), ...list.filter(({ run }) => run === 'answer').map(({ arg }) => answer({ id: 'answer', arg }, context))];
    const words = [...said.filter(Boolean).map(({ text }) => text), ...list.map(({ label }) => label)];
    assert.ok(words.every((text) => typeof text === 'string' && text.length <= 150 && !/Obsidian|bóveda|undefined/.test(text)), `${name} ${route}: ${words}`);
  }
  assert.equal(remark(make({ host: hosts.refused })).text, 'Tus notas no reciben tus páginas. Aquí siguen a salvo.');
  assert.notEqual(remark(make({ host: hosts.none, saved: [item('a', { base: { done: false, archived: false } })] })).key, 'obsidian');
  assert.match(answer({ id: 'answer', arg: 'notes' }, make({ host: hosts.none })).text, /descargar una copia/);
});
