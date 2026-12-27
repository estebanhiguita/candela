import { activate, availability, canActivate, isReady, summarizePending } from '../lib/ai.js';
import { isPending, waitingForNote } from '../lib/items.js';
import { load } from '../lib/store.js';
import { hostOf } from '../lib/url.js';

const view = document.getElementById('view');
const notice = document.getElementById('notice');
const KIND = { leer: 'Leer', hacer: 'Hacer', consultar: 'Consultar' };
const VIEWS = { hoy: today, cerrar: review, guardadas: saved, ajustes: settings };
const HOST_TEXT = {
  not_checked: 'Todavía no se ha comprobado la conexión.',
  not_installed: 'El programa local no está instalado. Las tareas se guardan aquí y se escribirán cuando lo instales.',
  folder_missing: 'No se encuentra la bóveda. Vuelve a instalar el programa local y elige la carpeta.',
  no_access: 'macOS no dio permiso para usar la carpeta. Revísalo en Ajustes del Sistema, Privacidad y seguridad, Archivos y carpetas.',
  icloud_pending: 'iCloud todavía no ha descargado la nota. Abre Obsidian un momento; se intentará de nuevo.',
  busy: 'La nota se está editando. Se intentará de nuevo en unos minutos.',
  timeout: 'La bóveda tardó demasiado en responder. Se intentará de nuevo.',
  not_text: 'La nota tiene un formato que no se puede leer. No se cambió nada.',
};

let ai = { summarizer: 'unavailable', model: 'unavailable' };
let progress = '';
let filter = 'pendientes';
let dirty = false;
let shown = '';

/** Build an element. Text is always inserted as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name in el) el[name] = value;
    else el.setAttribute(name, value);
  }
  el.append(...children.flat().filter((child) => child !== null && child !== false));
  return el;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

let noticeTimer;
function say(text) {
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 6000);
}

async function ask(message) {
  const reply = await chrome.runtime.sendMessage(message).catch(() => null);
  if (!reply?.ok) say('No se pudo completar. No se perdió nada; inténtalo de nuevo.');
  return reply;
}

function button(text, action, props = {}) {
  let busy = false;
  return h('button', {
    type: 'button',
    ...props,
    onclick: async (event) => {
      // The list moves after each action, so a second quick click would land on another page.
      if (busy || event.detail > 1) return;
      busy = true;
      try {
        await action();
      } finally {
        busy = false;
      }
    },
  }, text);
}

/** Identifies a button across renders, to keep the keyboard in its place. */
const keyOf = (el) => `${el.closest('li')?.dataset.id ?? ''}|${el.textContent}`;

const act = (item, action, text) => async () => {
  if ((await ask({ type: 'act', id: item.id, action }))?.ok && text) say(text);
};

function describe(entry) {
  const waiting = entry.ai === 'pending' && isReady(ai);
  return [
    h('div', { className: 'meta' },
      h('span', { className: `kind ${entry.kind}` }, KIND[entry.kind]),
      h('span', {}, `${entry.minutes} min`),
      h('span', {}, hostOf(entry.url)),
      waiting ? h('span', {}, 'Resumiendo…') : entry.noSummary && h('span', {}, 'Sin resumen')),
    h('h3', {}, entry.task || entry.title),
    entry.task ? h('p', { className: 'soft small' }, entry.title) : null,
    entry.summary ? h('p', { className: 'summary' }, entry.summary) : null,
  ];
}

function aiNote() {
  if (isReady(ai) || !(canActivate(ai) || progress)) return null;
  return h('div', { className: 'note' },
    h('p', {}, 'Chrome puede resumir las páginas en este Mac. Necesita descargar su modelo una vez (varios GB).'),
    progress
      ? h('p', { className: 'soft' }, progress)
      : h('button', { type: 'button', onclick: startAi }, 'Activar resúmenes'));
}

async function startAi() {
  progress = 'Descargando el modelo…';
  // Called before anything else, while the click still counts.
  const work = activate((loaded) => {
    progress = `Descargando el modelo: ${Math.round(loaded * 100)} %`;
    render();
  });
  render();
  const ok = await work;
  progress = '';
  ai = await availability();
  say(ok ? 'Resúmenes activados.' : 'Chrome no pudo activar los resúmenes en este Mac.');
  await render();
  summarize();
}

function today(state) {
  const items = state.daily.ids.map((id) => state.items[id]).filter((item) => item && isPending(item) && item.snoozeUntil <= Date.now());
  const ready = state.candidates.length;
  return [
    h('h1', {}, items.length ? 'Para hoy' : 'Nada pendiente para hoy'),
    h('p', { className: 'soft' }, items.length
      ? `${plural(items.length, 'página', 'páginas')}, unos ${items.reduce((sum, i) => sum + i.minutes, 0)} minutos en total.`
      : 'Cada mañana aparecen aquí hasta tres páginas guardadas.'),
    aiNote(),
    h('ul', { className: 'list' }, items.map((item) => h('li', { className: 'card', 'data-id': item.id },
      describe(item),
      h('div', { className: 'actions' },
        button('Hacer ahora', act(item, 'open'), { className: 'primary' }),
        button('Ya está', act(item, 'done', 'Marcada como hecha.')),
        button('Posponer 3 días', act(item, 'snooze', 'Volverá en tres días.')),
        button('Soltar', act(item, 'release', 'Quedó en el archivo, por si la necesitas.')))))),
    ready ? h('div', { className: 'note' },
      h('p', {}, `Hay ${plural(ready, 'pestaña olvidada', 'pestañas olvidadas')} por revisar.`),
      button('Revisar', () => { location.hash = 'cerrar'; })) : null,
  ];
}

function review(state) {
  const list = state.candidates;
  const tabs = list.reduce((sum, c) => sum + c.tabIds.length, 0);
  const { draft, unknown } = state.skipped;
  const days = plural(state.settings.staleDays, 'día', 'días');
  return [
    h('h1', {}, list.length ? `${plural(tabs, 'pestaña', 'pestañas')} sin mirar hace ${days}` : 'No hay pestañas por cerrar'),
    h('p', { className: 'soft' }, list.length
      ? 'Quita las que quieras dejar abiertas. Las demás se guardan primero y después se cierran.'
      : `Aquí aparecen las que pasan ${days} sin que las mires.`),
    h('div', { className: 'actions' }, button('Buscar ahora', () => ask({ type: 'scan' }).then(summarize))),
    aiNote(),
    h('ul', { className: 'list' }, list.map((c) => h('li', { className: 'card row', 'data-id': c.key },
      h('div', {}, describe(c),
        c.trimmed ? h('p', { className: 'soft small' }, 'Se guarda sin la clave de acceso que trae su dirección; al reabrirla puede pedirte entrar.') : null,
        c.tabIds.length > 1 ? h('p', { className: 'soft small' }, `Abierta ${c.tabIds.length} veces`) : null),
      button('Quitar', () => ask({ type: 'dismiss', key: c.key }), { 'aria-label': `Quitar de la lista: ${c.title}` })))),
    draft + unknown ? h('p', { className: 'soft small', style: 'margin-top:20px' }, [
      draft ? `${plural(draft, 'pestaña quedó', 'pestañas quedaron')} fuera porque ${draft === 1 ? 'tiene' : 'tienen'} algo escrito.` : '',
      unknown ? `${plural(unknown, 'pestaña quedó', 'pestañas quedaron')} fuera porque no se pudo saber si ${unknown === 1 ? 'tiene' : 'tienen'} algo escrito. Si la miras una vez, se podrá revisar después.` : '',
    ].filter(Boolean).join(' ')) : null,
    list.length ? h('div', { className: 'bar' },
      h('span', {}, 'Podrás reabrirlas desde Guardadas.'),
      button(`Guardar y cerrar ${tabs}`, () => close(list), { className: 'primary' })) : null,
  ];
}

async function close(list) {
  const approved = list.map(({ key, tabIds }) => ({ key, tabIds }));
  const reply = await ask({ type: 'close', approved, waitForSummary: isReady(ai) });
  if (!reply?.ok) return;
  const { closed, kept } = reply.value;
  say(`${plural(closed, 'pestaña guardada y cerrada', 'pestañas guardadas y cerradas')}.`
    + (kept ? ` ${plural(kept, 'sigue abierta porque cambió', 'siguen abiertas porque cambiaron')}.` : ''));
  summarize();
}

const REASON = {
  ignored: 'Archivada tras 30 días sin atenderla', released: 'La soltaste',
  deleted: 'La borraste de la nota', moved: 'La moviste en Obsidian',
};

function saved(state) {
  const all = Object.values(state.items).sort((a, b) => b.touchedAt - a.touchedAt);
  const groups = {
    pendientes: all.filter(isPending),
    hechas: all.filter((i) => i.done),
    archivo: all.filter((i) => i.archived && !i.done),
  };
  const names = { pendientes: 'Pendientes', hechas: 'Hechas', archivo: 'Archivo' };
  return [
    h('h1', {}, 'Guardadas'),
    h('div', { className: 'actions', role: 'group', 'aria-label': 'Filtro' }, Object.keys(groups).map((name) =>
      h('button', {
        type: 'button', className: name === filter ? 'primary' : '', 'aria-pressed': String(name === filter),
        onclick: () => { filter = name; render(); },
      }, `${names[name]} (${groups[name].length})`))),
    groups[filter].length ? null : h('p', { className: 'soft', style: 'margin-top:24px' }, 'No hay nada aquí.'),
    h('ul', { className: 'list' }, groups[filter].map((item) => h('li', { className: 'card', 'data-id': item.id },
      describe(item),
      item.archived && REASON[item.reason] ? h('p', { className: 'soft small' }, REASON[item.reason]) : null,
      h('div', { className: 'actions' },
        button('Reabrir', act(item, 'open')),
        isPending(item)
          ? [button('Ya está', act(item, 'done', 'Marcada como hecha.')),
            button('Soltar', act(item, 'release', 'Quedó en el archivo, por si la necesitas.'))]
          : button('Volver a pendientes', act(item, 'restore', 'Volvió a pendientes.')))))),
  ];
}

function settings(state) {
  const { staleDays, morningHour, sensitive } = state.settings;
  const waiting = waitingForNote(state);
  const days = h('input', { id: 'days', type: 'number', min: 1, max: 365, value: staleDays });
  const hour = h('input', { id: 'hour', type: 'number', min: 0, max: 23, value: morningHour });
  const sites = h('textarea', { id: 'sites', value: sensitive.join('\n'), spellcheck: false });
  const save = async () => {
    const values = { staleDays: Number(days.value), morningHour: Number(hour.value), sensitive: sites.value.split('\n') };
    if (!(await ask({ type: 'settings', settings: values }))?.ok) return;
    dirty = false;
    shown = '';
    say('Ajustes guardados.');
    render();
  };
  return [
    h('h1', {}, 'Ajustes'),
    h('h2', {}, 'Obsidian'),
    h('p', {}, state.host.ok
      ? 'Conectado: las tareas se escriben en tu bóveda.'
      : HOST_TEXT[state.host.error] ?? 'El programa local no respondió bien. Vuelve a instalarlo si sigue pasando.'),
    waiting ? h('p', { className: 'soft' }, `${plural(waiting, 'cambio espera', 'cambios esperan')} para escribirse en la nota.`) : null,
    button('Comprobar ahora', () => ask({ type: 'sync' })),
    h('h2', {}, 'Resúmenes'),
    aiNote() ?? h('p', {}, isReady(ai)
      ? 'Activados. Se hacen dentro de este Mac.'
      : 'Este Chrome no ofrece resúmenes en el Mac. Las páginas se guardan con su descripción.'),
    h('form', { oninput: () => { dirty = true; }, onsubmit: (event) => { event.preventDefault(); save(); } },
      h('label', { htmlFor: 'days' }, 'Días sin mirar una pestaña'), days,
      h('label', { htmlFor: 'hour' }, 'Hora en que empieza tu mañana (0 a 23)'), hour,
      h('label', { htmlFor: 'sites' }, 'Sitios que nunca se leen ni se cierran'),
      h('p', { className: 'soft small' }, 'Uno por línea. Un dominio incluye todo lo que cuelga de él; el asterisco reemplaza cualquier texto.'),
      sites,
      h('div', { className: 'actions' }, h('button', { type: 'submit', className: 'primary' }, 'Guardar ajustes'))),
  ];
}

const currentView = () => {
  const name = location.hash.slice(1);
  return Object.hasOwn(VIEWS, name) ? name : 'hoy';
};

async function render() {
  const name = currentView();
  if (name === 'ajustes' && dirty) return;
  const state = await load();
  if (name !== currentView()) return;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${name}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  // Skip bookkeeping changes: rebuilding the page moves things under the pointer.
  const { host, scannedOn, openedOn, ...rest } = state;
  const signature = JSON.stringify([name, filter, ai, progress, host.ok, host.error, rest]);
  if (signature === shown) return;
  shown = signature;
  const focused = view.contains(document.activeElement) && document.activeElement !== view
    ? keyOf(document.activeElement) : null;
  view.replaceChildren(...VIEWS[name](state).flat().filter(Boolean));
  if (focused !== null) {
    const same = [...view.querySelectorAll('button')].find((el) => keyOf(el) === focused);
    (same ?? view).focus({ preventScroll: true });
  }
}

async function summarize() {
  if (await summarizePending(load)) ask({ type: 'sync' });
}

window.addEventListener('hashchange', () => {
  dirty = false;
  shown = '';
  render().then(() => { view.focus(); window.scrollTo(0, 0); });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.state) return;
  render();
  // The daily search runs in the background and may leave pages to summarize.
  if (changes.state.newValue?.candidates.some((c) => c.ai === 'pending')) summarize();
});

await render();
ai = await availability();
await render();
ask({ type: 'opened' }).then(summarize);
summarize();
