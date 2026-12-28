// What the lamp, called Candela like the extension, chooses to say. Pure rules: every number, name
// and date comes from the stored state. She is a way of telling and nothing else,
// so anything important is also told without her.
import { DAY } from './rules.js';
import { dayOf, hostFails, isPending, morning, openToday, placeOf, returnsOn } from './items.js';
import { inWords, oneLine, plural } from './text.js';
import { hostOf } from './url.js';

export const emptyCandela = () => ({ shown: true, asleep: false, met: false, offered: false, told: { day: '', keys: [] } });

export async function loadCandela() {
  return { ...emptyCandela(), ...(await chrome.storage.local.get('candela')).candela };
}

/** Kept apart from the pages: hers are not worth a risk to them. */
export function changeCandela(change) {
  return navigator.locks.request('candela', async () => {
    const now = await loadCandela();
    const candela = { ...now, ...change(now) };
    await chrome.storage.local.set({ candela });
    return candela;
  });
}

const today = (state, now) => dayOf(now, state.settings.morningHour);
/** Nothing is repeated until the owner's next day. */
export const wasTold = (candela, key, state, now) => candela.told.day === today(state, now) && candela.told.keys.includes(key);
export function told(candela, key, state, now) {
  const day = today(state, now);
  const keys = candela.told.day === day ? candela.told.keys : [];
  return { told: { day, keys: [...new Set([...keys, key])] } };
}

/** How many pages are proposed for sleeping at once, the least recently used first. */
const SUGGESTED = 10;
export const suggested = (idle) => (idle?.pages ?? []).filter((page) => !page.why).slice(0, SUGGESTED);
export const tabsIn = (list) => list.reduce((sum, page) => sum + page.tabIds.length, 0);

/** Whether something was finished or archived by hand since this morning. */
export function worked(state, now) {
  const since = morning(now, state.settings.morningHour);
  return Object.values(state.items)
    .some((item) => (item.done && item.doneAt >= since) || (item.archived && item.reason === 'released' && item.touchedAt >= since));
}

const name = (item) => `«${oneLine(item.task || item.title, 48)}»`;
const by = (test) => (a, b) => test(a) - test(b);
const upper = (text) => text[0].toUpperCase() + text.slice(1);
const about = (minutes) => `${minutes === 1 ? '' : 'unos '}${plural(minutes, 'minuto', 'minutos')}`;
const LATER = { label: 'Ahora no', run: 'hush' };
const FINE = { label: 'Entendido', run: 'hush' };

/** The one that takes least, when that is known of all and there is only one. */
function shortest(items) {
  if (items.length < 2 || !items.every((item) => item.minutes > 0)) return null;
  const [first, second] = [...items].sort(by((item) => item.minutes));
  return first.minutes < second.minutes ? first : null;
}

const HOY = {
  pages({ items }) {
    if (items.length === 1) return { key: 'hoy:una', mood: 'calm', text: 'Solo queda esta para hoy.', acts: [FINE] };
    const quick = shortest(items);
    const all = items.every((item) => item.minutes > 0);
    if (!all) return { key: 'hoy', mood: 'calm', text: `Hoy hay ${inWords(items.length)}. Toca un libro para verlo arriba.`, acts: [FINE] };
    return {
      key: 'hoy', mood: 'calm',
      text: `Las ${inWords(items.length)} de hoy suman unos ${items.reduce((sum, item) => sum + item.minutes, 0)} minutos.`,
      acts: quick && quick !== items[0] ? [{ label: 'Empezar por la más corta', run: 'front', arg: quick.id }, FINE] : [FINE],
    };
  },
  none({ state, now }) {
    if (worked(state, now)) return { key: 'hoy:fin', mood: 'glad', text: 'Buen trabajo. Si quieres, apago la luz.', acts: [{ label: 'Apagar la luz', run: 'sleep' }, LATER] };
    const saved = Object.values(state.items).filter(isPending).length;
    if (saved) return { key: 'hoy:nada', mood: 'calm', text: `${saved === 1 ? 'Tienes una guardada' : `Tienes ${saved} guardadas`}. Desde Guardadas puedes traer a hoy la que quieras.`, acts: [FINE] };
    return { key: 'hoy:nada', mood: 'calm', text: 'Para empezar, abre una página y pulsa el icono de la extensión. Desde ahí la guardas.', acts: [FINE] };
  },
};

function aboutReview({ state, popup, now }) {
  const list = state.candidates;
  if (!list.length) return { key: 'cerrar:nada', mood: 'glad', text: 'Por aquí no hay nada que hacer.', acts: [FINE] };
  // The same groups as «Por sitio».
  const site = (entry) => hostOf(entry.url);
  const [host, group] = [...Map.groupBy(list, site)].sort(by(([, pages]) => -pages.length))[0];
  // Without "www", unless that would name another group too.
  const bare = host.replace(/^www\./, '');
  const called = list.some((entry) => site(entry) !== host && site(entry).replace(/^www\./, '') === bare) ? host : bare;
  const touch = popup ? 'Toca un libro para dejarlo abierto. ' : '';
  if (group.length > 2 && group.length < list.length) {
    return {
      key: 'cerrar', mood: 'calm', text: `${touch}${upper(inWords(group.length))} son de ${called}. ¿${popup ? 'Las junto' : 'Las vemos juntas'}?`,
      acts: [{ label: 'Juntarlas', run: 'gather' }, LATER],
    };
  }
  const old = [...list].sort(by((entry) => entry.seenAt))[0];
  const days = Math.floor((now - old.seenAt) / DAY);
  if (days > 0) return { key: 'cerrar', mood: 'calm', text: `${touch}La que más lleva sin que la mires es ${name(old)}: ${plural(days, 'día', 'días')}.`, acts: [FINE] };
  return popup ? { key: 'cerrar', mood: 'calm', text: touch.trim(), acts: [FINE] } : null;
}

function aboutSaved({ state, now }) {
  const pending = Object.values(state.items).filter(isPending);
  if (!pending.length) return { key: 'guardadas:nada', mood: 'calm', text: 'También puedes guardar cualquier pestaña desde el icono de la extensión.', acts: [FINE] };
  const here = new Set(openToday(state, now));
  const old = pending.filter((item) => !here.has(item) && !returnsOn(item, now, state.settings.morningHour)).sort(by((item) => item.createdAt))[0];
  const days = old ? Math.floor((now - old.createdAt) / DAY) : 0;
  if (!days) return null;
  const oldest = pending.every((item) => item.createdAt >= old.createdAt);
  return {
    key: 'guardadas', mood: 'calm', text: `${oldest ? 'La' : 'De las que no están en Hoy ni pospuestas, la'} que más lleva esperando es ${name(old)}: ${plural(days, 'día', 'días')}.`,
    acts: [{ label: 'Traerla a hoy', run: 'today', arg: old.id }, LATER],
  };
}

const TENSE = { tight: 'Tu Mac va justo de memoria', limit: 'Tu Mac está al límite de memoria' };

/** Offers to put tabs to sleep. On the page of the memory its title already says how the Mac is. */
function offerSleep({ memory, idle, route }) {
  if (!idle) return null;
  const count = tabsIn(suggested(idle));
  // With some unticked by hand, these may not be the ones that wait the longest.
  const which = idle.left ? `${count === 1 ? 'una' : count} de las que llevas sin mirar` : count === 1 ? 'la que más llevas sin mirar' : `las ${count} que más llevas sin mirar`;
  const lead = route === 'memoria' ? '' : `${TENSE[memory.state] ?? TENSE.tight}. `;
  const no = { label: 'Ahora no', run: memory.notice ? 'quiet' : 'hush' };
  const key = `memoria:${memory.state}`;
  if (count) {
    return {
      key, mood: 'worry', text: `${lead}¿Duermo ${which}? ${count === 1 ? 'Sigue' : 'Siguen'} en su sitio.`,
      acts: [{ label: `Dormir ${count}`, run: 'free' }, no],
    };
  }
  if (!idle.pages.length) {
    // On that page the owner may have chosen to leave them all awake.
    if (route !== 'memoria' || idle.left) return null;
    return { key, mood: 'worry', text: 'No encuentro pestañas que dormir. Cerrar otras aplicaciones también ayuda.', acts: [{ ...FINE, run: no.run }] };
  }
  return {
    key, mood: 'worry', text: `${lead}Hay pestañas que quizá puedan dormir, pero pueden estar en uso. Elige tú cuáles.`,
    acts: route === 'memoria' ? [no] : [{ label: 'Ver cuáles', run: 'go', arg: 'memoria' }, no],
  };
}

function aboutMemory(context) {
  const { memory } = context;
  if (memory.state in TENSE) return offerSleep(context);
  if (memory.state === 'calm') return { key: 'memoria:calm', mood: 'glad', text: 'Ahora no hace falta dormir ninguna. Si el Mac se queda corto, te aviso.', acts: [FINE] };
  if (memory.error) return { key: 'memoria:blind', mood: 'calm', text: 'Sin ver la memoria no te puedo avisar, pero sí dormir las que elijas.', acts: [FINE] };
  return null;
}

/** The Mac needs an answer. It follows the rules of the notice, not those of her comments. */
export const alarm = (context) => (context.memory.notice > 0 ? offerSleep(context) : null);

/** What she would remark on this section, or null when there is nothing worth it. */
export function remark(context) {
  const { route, state, now } = context;
  if (route !== 'ajustes' && hostFails(state) && context.candela && !wasTold(context.candela, 'obsidian', state, now)) return notesTrouble(state);
  if (route === 'hoy') {
    const items = openToday(state, now);
    return items.length ? HOY.pages({ ...context, items }) : HOY.none(context);
  }
  if (route === 'cerrar') return aboutReview(context);
  if (route === 'guardadas') return aboutSaved(context);
  // In Ajustes everything is already written down.
  return route === 'memoria' ? aboutMemory(context) : null;
}

/** The key is older than the notes outside Obsidian, and it is stored. */
const notesTrouble = (state) => ({
  key: 'obsidian', mood: 'worry', text: `${placeOf(state) === 'obsidian' ? 'Obsidian no recibe' : 'Tus notas no reciben'} tus páginas. Aquí siguen a salvo.`,
  acts: [{ label: 'Ver qué hacer', run: 'go', arg: 'ajustes' }, { label: 'Comprobar', run: 'sync' }],
});

// --- When she is spoken to ------------------------------------------------------

/** What each step of the tour shows. */
export const TOUR = ['hoy', 'cerrar', 'memoria'];

function tour(step, { state, memory }) {
  const { staleDays } = state.settings;
  const next = [{ label: 'Siguiente', run: 'tour', arg: step + 1 }, { label: 'Ya entendí', run: 'hush' }];
  if (step === 0) return { mood: 'calm', text: 'Aquí llegan hasta tres páginas cada mañana. La de arriba es la que toca.', acts: next };
  if (step === 1) return { mood: 'calm', text: `Aquí se apilan las que llevas ${plural(staleDays, 'día', 'días')} o más sin mirar. Las guardo antes de cerrarlas.`, acts: next };
  const watched = memory.state !== 'unknown';
  return {
    mood: 'glad', text: watched ? 'Y aquí cuido la memoria del Mac. Si se queda corto, te aviso. Eso es todo.' : 'Y aquí puedes dormir pestañas para liberar memoria. Eso es todo.',
    acts: [{ label: 'Empezar', run: 'begin' }],
  };
}

const SYNCED = {
  obsidian: ' Si tu bóveda se sincroniza, las notas van con ella.',
  folder: ' Si tu carpeta se sincroniza, las notas van con ella.',
};
const ANSWERS = {
  start: ['¿Por dónde empiezo?', ({ state, now }) => {
    const items = openToday(state, now);
    if (!items.length) return state.candidates.length ? `Hoy no te queda ninguna. En Por cerrar hay ${plural(state.candidates.length, 'página', 'páginas')} esperando.` : 'Hoy no te queda ninguna. Puedes descansar.';
    const quick = shortest(items);
    if (quick) return `Por ${name(quick)}: es la más corta, ${about(quick.minutes)}.`;
    return `Por la de arriba${items[0].minutes > 0 && items.length === 1 ? `: te toma ${about(items[0].minutes)}` : ', o toca otro libro para cambiarla'}.`;
  }],
  arrive: ['¿Cómo llegan aquí?', ({ state }) => {
    const hour = state.settings.morningHour;
    return `Cada mañana, a partir de ${hour === 1 ? 'la' : 'las'} ${hour}, salen hasta tres de tus guardadas. También puedes traer una desde Guardadas.`;
  }],
  ignore: ['¿Y si no hago ninguna?', () => 'No se borra nada. La que pase 30 días propuesta y sin respuesta va al archivo.'],
  lose: ['¿Pierdo algo si cierro una?', () => 'No. Primero la guardo y después se cierra. Si tiene algo escrito, la dejo abierta.'],
  keep: ['¿Cómo dejo una abierta?', () => 'Toca su libro: se aparta un poco y no se cierra. Entre más grueso el libro, más tiempo te toma.'],
  which: ['¿Cuáles salen aquí?', ({ state }) => `Las que pasan ${plural(state.settings.staleDays, 'día', 'días')} sin que las mires. No entran las fijadas, las que suenan ni los sitios privados.`],
  regret: ['¿Y si me arrepiento?', () => 'Tienes 20 segundos para deshacer. Después, la encuentras en Guardadas.'],
  long: ['¿Cuánto tiempo se quedan?', () => 'El que quieras. La que pase 30 días propuesta y sin respuesta va al archivo, pero no se borra.'],
  now: ['¿Puedo guardar una ya mismo?', () => 'Sí. Ponte en su pestaña, pulsa el icono de la extensión y elige «Guardar y cerrar».'],
  notes: [({ state }) => (placeOf(state) === 'obsidian' ? '¿Llegan a Obsidian?' : '¿Dónde quedan guardadas?'), ({ state }) => {
    const place = placeOf(state);
    if (place === 'none' || !place) return 'Aquí, en Chrome. En Ajustes puedes descargar una copia, por si quitas la extensión.';
    if (place === 'folder') return `Aquí, en Chrome${state.host.ok ? ', y en tu carpeta: las pendientes en Tareas.md y las archivadas en Archivo.md' : '. Ahora mismo no llegan a tus notas: en Ajustes está qué hacer'}.`;
    if (state.host.ok) return 'Sí. Las pendientes están en Tareas.md y las archivadas, en Archivo.md.';
    return 'Ahora mismo no. En Ajustes está lo que pasa y qué hacer.';
  }],
  sleep: ['¿Qué es dormir una pestaña?', () => 'Suelta su memoria y se queda en su sitio. Cuando la abres, se vuelve a cargar.'],
  never: ['¿Cuáles no se duermen?', () => 'Las que ves, las fijadas, las que suenan, las de la última hora, las que tienen algo escrito y los sitios privados.'],
  alone: ['¿Duermes alguna sin preguntar?', ({ state: { settings }, memory }) => {
    if (!settings.optimizer || !settings.autoSleep) return 'No. Lo tienes apagado en Ajustes.';
    if (memory.state === 'unknown') return 'Ahora no, porque no veo la memoria. Si la viera, solo lo haría con el Mac al límite.';
    return 'Solo si el Mac llega al límite, y te digo cuáles. Nunca cierro ninguna.';
  }],
  mac: ['¿Cómo va el Mac?', ({ memory }) => {
    if (memory.state === 'calm') return 'Tranquilo, sin apuros de memoria.';
    if (memory.state in TENSE) return `${TENSE[memory.state]}. En Memoria puedes dormir pestañas.`;
    return 'No lo sé: ahora no puedo ver su memoria. En Memoria está el porqué.';
  }],
  privacy: ['¿Quién ve mis páginas?', ({ state }) => `Solo tú: la extensión no envía nada a internet, y los sitios privados ni los leo.${state.host.ok ? SYNCED[placeOf(state)] ?? '' : ''}`],
  quiet: ['¿Cómo te apago?', ({ cord }) => `${cord ? 'Tira de mi cordón y me duermo' : 'Tócame y elige «Apagar la luz»'}. Si no me quieres aquí, desmarca «Lámpara que habla».`],
};
const ASK = {
  hoy: ['start', 'arrive', 'ignore', 'privacy'],
  cerrar: ['lose', 'keep', 'which', 'regret'],
  guardadas: ['long', 'now', 'notes', 'privacy'],
  memoria: ['sleep', 'never', 'alone', 'mac'],
  ajustes: ['quiet', 'notes', 'privacy'],
};

const questionOf = (id, context) => (typeof ANSWERS[id][0] === 'function' ? ANSWERS[id][0](context) : ANSWERS[id][0]);

/** Her side of a conversation that the owner began, or the first greeting. */
export function answer(talk, context) {
  const { id, arg } = talk;
  if (id === 'hello') {
    return { mood: 'glad', text: 'Hola, soy Candela, la lámpara. Alumbro tu pila para que no se te olvide nada. ¿Te la muestro?', acts: [{ label: 'Muéstrame', run: 'tour', arg: 0 }, { label: 'Prefiero explorar', run: 'hush' }] };
  }
  if (id === 'tour') return tour(arg, context);
  if (id === 'ask') {
    return {
      mood: 'calm', text: '¿Qué quieres saber?', list: true,
      acts: [
        ...ASK[context.route].map((question) => ({ label: questionOf(question, context), run: 'answer', arg: question })),
        ...(context.route === 'ajustes' ? [{ label: '¿Me repites el recorrido?', run: 'tour', arg: 0 }] : []),
        // Where she has no cord.
        ...(context.cord ? [] : [{ label: 'Apagar la luz', run: 'sleep' }]),
      ],
    };
  }
  if (id === 'answer') return { mood: 'calm', text: ANSWERS[arg][1](context), acts: [{ label: 'Otra pregunta', run: 'ask' }, { label: 'Gracias', run: 'hush' }] };
  if (id === 'awake') return { mood: 'glad', text: `¡Aquí estoy! Si quieres silencio, ${context.cord ? 'tira otra vez del cordón' : 'tócame y elige «Apagar la luz»'}.`, acts: [FINE] };
  // Said once, with the light already off.
  if (id === 'bye') return { mood: 'off', text: 'Me quedo dormida hasta que me toques. ¿O prefieres que no esté?', acts: [{ label: 'Que no hable más', run: 'remove' }, { label: 'Solo dormir', run: 'hush' }] };
  return null;
}
