// Takes the pictures in docs/screenshots with invented pages, checks that every
// screen fits and has enough contrast, and measures how fast it opens.
//   npm run screens
// Parts of it can run at once: --light or --dark, with --width=1280, --width=760,
// --width=360 or --popup, and --rest for the measurements. --without leaves Candela
// out and keeps no pictures in docs, and --all=folder keeps every one there.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, until } from './harness.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = path.join(root, 'docs', 'screenshots');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pestanas-'));
fs.mkdirSync(shots, { recursive: true });
const DAY = 86_400_000;

const PAGES = [
  ['hacer', 'https://taller-barro.example/marzo', 'Taller de cerámica: inscripciones de marzo', 'Completar la inscripción al taller de cerámica', 10, 'Quedan doce cupos para el taller de los sábados. Pide nombre, horario preferido y un abono antes del viernes. El material está incluido.'],
  ['leer', 'https://huertaurbana.example/riego', 'Cómo regar una huerta en verano sin desperdiciar agua', '', 6, 'Compara el riego por goteo con el manual en huertas pequeñas. Recomienda regar al amanecer y cubrir la tierra con hojas secas.'],
  ['consultar', 'https://trenes.example/costa', 'Horarios del tren de la costa', '', 3, 'Salidas y llegadas de cada estación, con los cambios de los domingos y festivos.'],
  ['leer', 'https://huertaurbana.example/compost', 'Compost en un balcón pequeño', '', 5, 'Explica qué restos usar, cómo evitar olores y cuánto tarda en estar listo.'],
  ['leer', 'https://huertaurbana.example/semillas', 'Calendario de siembra por mes', '', 4, 'Una lista de qué sembrar cada mes en clima templado y qué plantas se ayudan entre sí.'],
  ['consultar', 'https://huertaurbana.example/plagas', 'Plagas comunes y remedios caseros', '', 5, 'Fotos para reconocer pulgones, mosca blanca y caracoles, con un remedio sencillo para cada caso.'],
  ['leer', 'https://faros.example/historia', 'Historia de los faros y por qué cambiaron de luz', '', 12, 'Del fuego de leña a las lentes de cristal. Cuenta cómo cada faro consiguió un ritmo propio para que los barcos lo reconocieran.'],
  ['leer', 'https://faros.example/guardianes', 'La vida de los últimos guardianes de faro', '', 9, 'Entrevistas con tres guardianes que vivieron aislados durante años.'],
  ['leer', 'https://faros.example/mapa', 'Doce faros que se pueden visitar', '', 7, 'Rutas a pie, precios y la mejor época para ir a cada uno.'],
  ['hacer', 'https://biblioteca.example/prestamos', 'Renovación de préstamos', 'Renovar los dos libros antes del jueves', 5, 'La renovación se puede hacer en línea una sola vez si nadie más pidió el libro.'],
  ['consultar', 'https://biblioteca.example/salas', 'Reserva de salas de estudio', '', 3, 'Tamaños, horarios y reglas para reservar una sala.'],
  ['leer', 'https://panlento.example/masa', 'Pan sin amasar: tres recetas para empezar', '', 8, 'Tres panes con tiempos de reposo distintos. El primero solo necesita una olla con tapa.'],
  ['consultar', 'https://medidas.example/cocina', 'Tabla de equivalencias de cocina', '', 2, 'Tazas, cucharadas y gramos para harina, azúcar, mantequilla y líquidos.'],
  ['hacer', 'https://barrio.example/encuesta', 'Encuesta del parque del barrio', 'Responder la encuesta sobre el parque', 6, 'Siete preguntas sobre sombra, bancas y juegos. Cierra a fin de mes.'],
  ['leer', 'https://bicis.example/frenos', 'Ajustar los frenos de una bicicleta', '', 6, 'Paso a paso con una sola llave y sin quitar la rueda.'],
  ['consultar', 'https://bicis.example/tallas', 'Guía de tallas de bicicleta', '', 3, 'Tabla de estatura y cuadro para ciudad, ruta y montaña.'],
  ['leer', 'https://cielo.example/lluvia', 'Dónde ver la lluvia de estrellas', '', 5, 'Fechas, horas y lugares oscuros para verla sin telescopio.'],
  ['leer', 'https://cuadernos.example/notas', 'Tomar notas a mano ayuda a recordar', '', 10, 'Resume varios estudios y propone un método sencillo de una página por tema.'],
];

const LONG = 'Todo lo que hay que revisar antes de alquilar un apartamento por primera vez: contrato, servicios, humedad, ruido, vecinos, fiadores y otras cosas que nadie te cuenta hasta que ya firmaste';
/** Harder content: very long titles, no summary, unknown reading time. */
const HARD = [
  ['leer', 'https://alquilar-por-primera-vez.guias-para-todo.example/apartamentos', LONG, '', 240, 'Una lista larga con explicaciones cortas. '.repeat(7).trim()],
  ['hacer', 'https://corto.example/', 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft', LONG.slice(0, 90), 0, ''],
  ['consultar', 'https://sin-datos.example/', 'Sin nada', '', undefined, ''],
];
const many = (n) => Array.from({ length: n }, (_, i) => { const [kind, url, ...rest] = PAGES[i % PAGES.length]; return [kind, `${url}/${i}`, ...rest]; });

/** Runs in the page: a saved state with invented content. */
async function seed({ pages, day, tabId, options }) {
  const now = Date.now();
  const { state } = await chrome.storage.local.get('state');
  const items = {};
  const ids = [];
  pages.forEach(([kind, url, title, task, minutes, summary], n) => {
    const id = `pst-${String(n).padStart(16, '0')}`;
    const old = n > 13;
    items[id] = {
      id, url, title, task, kind, minutes, summary, keys: [id], noSummary: !summary, ai: 'settled', text: '', words: 900,
      createdAt: now - (old ? 1 : 4 + ((n * 5) % 13)) * day - n * 1000, touchedAt: now - 2 * day - n * 1000, shownAt: 0, snoozeUntil: n === 4 || n === 8 ? now + 3 * day : 0,
      proposedAt: n < 3 ? now : 0, base: options.fresh ? null : { done: old && n < 17, archived: n === 17 }, done: old && n < 17, archived: n === 17, reason: n === 17 ? 'released' : '', doneAt: old ? now - day : 0,
    };
    ids.push(id);
  });
  const candidates = pages.map(([kind, url, title, task, minutes, summary], n) => ({
    key: `k${n}`, cleanKey: `c${n}`, url, title, task, kind, minutes, summary: n === 12 ? '' : summary, noSummary: n === 12 || !summary, ai: 'settled', text: 'x',
    words: 900, tabIds: [tabId], seenAt: now - (4 + ((n * 7) % 19)) * day, trimmed: n === 9, keep: options.keep?.includes(n) ?? false,
  }));
  const hour = new Date(now);
  hour.setHours(hour.getHours() - state.settings.morningHour);
  await chrome.storage.local.set({ state: {
    ...state, items: options.empty ? {} : items, candidates: options.empty || options.night ? [] : candidates,
    daily: { date: `${hour.getFullYear()}-${hour.getMonth() + 1}-${hour.getDate()}`, ids: options.empty || options.night ? [] : ids.slice(0, options.today ?? 3) },
    skipped: { draft: 2, unknown: 1 }, host: options.host ?? { ok: true, error: '' }, openedOn: 'x', scannedOn: 'x',
  } });
}

/** Runs in the page: text whose contrast is under AA, and content that overflows. */
function audit() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgb = (color, under) => {
    canvas.fillStyle = under ? `rgb(${under.join()})` : '#fff';
    canvas.fillRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return [...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  };
  const light = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const backdrop = (el) => {
    const layers = [];
    for (let at = el; at; at = at.parentElement) layers.push(getComputedStyle(at).backgroundColor);
    return layers.reverse().reduce((under, color) => rgb(color, under), [255, 255, 255]);
  };
  const problems = [];
  // What Candela stands on or lights is never something to read or to press.
  const boxes = [...document.querySelectorAll('.candela .touch, .candela .cord, .candela:not(.sill) .light')].map((el) => [el, el.getBoundingClientRect()]);
  const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  for (const [el, box] of boxes) {
    // On the table, which things go under as they scroll, she covers nothing by herself.
    const table = el.closest('.sill') && !el.closest('.clear:not(.full)');
    for (const [other, there] of boxes) if (el !== other && meet(box, there)) problems.push(`${el.className} over ${other.className}`);
    if (el.matches('button') && Math.min(box.width, box.height) < 44) problems.push(`small: ${el.className} ${box.width}x${box.height}`);
    for (const other of document.querySelectorAll('header a, header button, .say :is(h1, p, button, summary, input), .stack .book, .chosen *, .table :is(p, button)')) {
      if ((table && !el.closest('.foot').contains(other)) || other.closest('.candela, .sr') || !other.checkVisibility()) continue;
      const range = document.createRange();
      range.selectNodeContents(other);
      const there = other.matches('.book, input') ? other.getBoundingClientRect() : range.getBoundingClientRect();
      if (meet(box, there)) problems.push(`Candela's ${el.className} over ${other.textContent.trim().slice(0, 30)}`);
    }
  }
  for (const el of document.querySelectorAll('body *')) {
    const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());
    if (!text || !el.checkVisibility({ visibilityProperty: true }) || el.closest('.sr, :disabled, [aria-disabled], [aria-hidden=true]')) continue;
    const back = backdrop(el);
    const style = getComputedStyle(el);
    let front = rgb(style.color, back);
    for (let at = el; at; at = at.parentElement) {
      const alpha = Number(getComputedStyle(at).opacity);
      if (alpha < 1) front = front.map((v, i) => v * alpha + back[i] * (1 - alpha));
    }
    const [a, b] = [light(front), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) problems.push(`${ratio.toFixed(2)} ${el.textContent.trim().slice(0, 30)}`);
  }
  // The owner's rules: no lines, shadows, gradients or capitals.
  for (const el of document.querySelectorAll('body, body *')) {
    for (const part of [null, '::before', '::after']) {
      const css = getComputedStyle(el, part);
      if (part && css.content === 'none') continue;
      const name = `${el.tagName}.${el.getAttribute('class')}${part ?? ''}`;
      if (['Top', 'Right', 'Bottom', 'Left'].some((side) => css[`border${side}Style`] !== 'none' && parseFloat(css[`border${side}Width`]) > 0)) problems.push(`border: ${name}`);
      if (css.boxShadow !== 'none' || css.filter.includes('shadow')) problems.push(`shadow: ${name}`);
      if (css.backgroundImage !== 'none') problems.push(`image: ${name}`);
      if (css.textTransform === 'uppercase') problems.push(`capitals: ${name}`);
    }
  }
  for (const el of document.querySelectorAll('.book')) if (el.scrollHeight > el.clientHeight + 1) problems.push(`cut: ${el.textContent.slice(0, 30)}`);
  for (const el of document.querySelectorAll('a, button, h1, h2, p, .book, input, textarea')) {
    const { left, right } = el.getBoundingClientRect();
    if (el.checkVisibility() && !el.closest('.sr') && (left < 0 || right > innerWidth + 1)) problems.push(`outside: ${el.textContent.slice(0, 30)}`);
  }
  if (![...document.fonts].some((f) => f.family.includes('Texto') && f.status === 'loaded')) problems.push('text font missing');
  const toast = document.querySelector('.toast')?.getBoundingClientRect();
  if (toast && toast.bottom > (document.querySelector('.table')?.getBoundingClientRect().top ?? innerHeight) + 1) problems.push('message over the table');
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 0) problems.push(`overflows ${wide}px`);
  for (const el of document.querySelectorAll('button, a, input, textarea')) {
    if (el.checkVisibility() && !(el.labels?.length || el.getAttribute('aria-label') || el.textContent.trim())) problems.push(`no name: ${el.outerHTML.slice(0, 60)}`);
  }
  return problems;
}

/** Runs in the worker: invented readings instead of the local program, and tabs that could sleep. */
function fakeMemory({ pages, now, kind }) {
  const GB = 2 ** 30;
  const MINUTE = 60_000;
  const reading = { at: now, swap: 0, total: 36 * GB };
  const has = (available) => ({ ...reading, available: available * GB });
  const [level, available, swap] = { calm: [1, 14.2, 0], tight: [2, 4.1, 1.8], limit: [4, 1.6, 5.3] }[kind] ?? [];
  const memory = {
    state: level ? kind : 'unknown', error: level ? '' : kind, calmSince: 0, quietUntil: 0, heard: {}, untold: false, notice: kind === 'tight' ? now : 0,
    readings: level ? [{ ...has(available), level, swap: swap * GB }] : [],
    report: kind === 'limit' ? { at: now, names: pages.slice(4, 10).map((p) => p[2]), before: has(1.1), after: has(3.4) } : null,
    result: kind === 'calm' ? { at: now, did: 'sleep', count: 7, left: 0, before: has(9.6), after: has(14.2) } : null,
  };
  const idle = pages.map(([type, url, title, task, minutes], n) => ({
    key: `i${n}`, tabIds: [n], url, title, task, kind: type, minutes: minutes ?? 0, seenAt: now - Math.max(1.5, 60 - n * 4) * 60 * MINUTE,
    why: n === 3 ? 'unknown' : n === 7 ? 'used' : '', closable: n !== 3 && n !== 7,
  }));
  return chrome.storage.session.set({ memory, idle: { pages: idle, drafts: 2 } });
}

const has = (flag) => process.argv.includes(flag);
const without = has('--without');
const context = await launch(path.join(temp, 'profile'), path.join(root, 'extension'), [], { candela: !without });
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const base = `chrome-extension://${new URL(worker.url()).host}/ui/dashboard.html`;
  await until(() => context.pages().some((p) => p.url().startsWith(base)), 'dashboard');
  const page = context.pages().find((p) => p.url().startsWith(base));
  await until(() => worker.evaluate(async () => (await chrome.storage.local.get('state')).state?.host.at), 'first check');

  // The popup is shown here inside a tab, so the one under it is invented.
  await page.addInitScript(() => {
    if (location.search !== '?popup') return;
    const query = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async (what) => (what.active ? [(await chrome.storage.session.get('current')).current] : query(what));
  });
  // The worker would look at the real tabs and ask the program that is not there.
  await page.addInitScript(() => {
    if (location.protocol !== 'chrome-extension:') return;
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (message) => {
      if (message.type === 'memory') return { ok: true };
      if (message.type === 'locate') return { ok: true, value: location.hash !== '#guardadas' };
      return message.type === 'idle' ? { ok: true, value: (await chrome.storage.session.get('idle')).idle } : real(message);
    };
  });

  const all = process.argv.find((arg) => arg.startsWith('--all='))?.slice(6);
  if (all) fs.mkdirSync(all, { recursive: true });
  const open = async (view, { width = 1280, height = 860, dark = false, popup = false, ...options } = {}) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light', reducedMotion: options.motion ? 'no-preference' : 'reduce' });
    const tabId = await worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['TAB'] }))[0].tabId);
    await worker.evaluate(seed, { pages: options.pages ?? PAGES, day: DAY, tabId, options: { ...options, pages: null } });
    await page.goto('about:blank');
    await worker.evaluate(async ({ current, news, candela }) => {
      await chrome.storage.session.remove(['undo', 'saved']);
      const record = { token: 't', at: Date.now(), items: {}, tabs: [], kept: [] };
      if (news) await chrome.storage.session.set({ saved: { at: Date.now(), seen: false, last: news.text, ...news }, ...(news.token && { undo: record }) });
      await chrome.storage.session.set({ current });
      await chrome.storage.local.set({ candela });
    }, {
      candela: { shown: !without, asleep: false, met: true, offered: true, told: { day: '', keys: [] }, ...options.candela }, news: options.news, current: { id: 1, url: 'https://cielo.example/planetas', title: 'Qué planetas se ven esta semana', ...options.current } });
    await worker.evaluate(fakeMemory, { pages: options.empty ? [] : options.pages ?? PAGES, now: Date.now(), kind: options.memory ?? 'calm' });
    await page.goto(`${base}${popup ? '?popup' : ''}${view ? `#${view}` : ''}`);
    await page.waitForSelector('main');
    // Opening asks the local program, which is not there; put back the invented answer.
    await until(() => worker.evaluate(async () => (await chrome.storage.local.get('state')).state.host.error === 'not_installed'), 'check');
    await worker.evaluate(seed, { pages: options.pages ?? PAGES, day: DAY, tabId, options: { ...options, pages: null } });
    // What she remarked on before that does not count.
    if (!options.told) await worker.evaluate(async () => chrome.storage.local.set({ candela: { ...(await chrome.storage.local.get('candela')).candela, told: { day: '', keys: [] } } }));
    await page.waitForTimeout(options.wait ?? 200);
  };
  /** Checks what is on screen. `--all=folder` also keeps a picture of everything, to look at. */
  const check = async (name) => {
    assert.deepEqual(await page.evaluate(audit), [], name);
    if (all) await page.screenshot({ path: path.join(all, `${name}.png`) });
  };
  const shot = async (name) => {
    await check(name);
    if (!without) await page.screenshot({ path: path.join(shots, `${name}.png`) });
  };
  // `--popup` only takes those of the popup.
  const only = Number(process.argv.find((arg) => arg.startsWith('--width='))?.slice(8));
  const SIZES = has('--popup') || has('--rest') ? [] : [[1280, 860], [760, 900], [360, 740]].filter(([width]) => !only || width === only);

  const themes = has('--rest') ? [] : has('--light') ? [false] : has('--dark') ? [true] : [false, true];
  for (const dark of themes) {
    const end = dark ? '-oscuro' : '';
    for (const [width, height] of SIZES) {
      const at = `${width === 1280 ? '' : `-${width}`}${end}`;
      const size = { dark, width, height };
      const keep = width === 760 ? check : shot;
      await open('hoy', size);
      await keep(`hoy${at}`);
      await open('cerrar', { ...size, keep: [2, 8] });
      await keep(`por-cerrar${at}`);
      await open('guardadas', size);
      await keep(`guardadas${at}`);
      await open('ajustes', size);
      await keep(`ajustes${at}`);
      for (const [name, state, memory] of [
        ['carpeta', { ok: true, error: '', place: 'folder' }], ['solo-memoria', { ok: true, error: '', place: 'none' }],
        ['sin-programa', { ok: false, error: 'not_installed' }, 'not_installed'],
      ]) {
        await open('ajustes', { ...size, host: state, memory, fresh: true });
        await keep(`ajustes-${name}${at}`);
      }
      const copy = { app: 'pestanas-chrome', format: 1, made: '2026-05-04T15:00:00Z', settings: { staleDays: 5, sensitive: ['consultorio.example'] }, pages: [
        ...[1, 2, 3].map((n) => ({ id: `pst-copia0000000000${n}`, url: `https://copia.example/${n}`, title: `Página ${n}`, kind: 'leer' })),
        { id: 'pst-copia00000000004', url: PAGES[1][1], title: PAGES[1][2], kind: 'leer' }, { id: 'rota' }] };
      await page.locator('input[type=file]').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(copy)) });
      await page.getByText('Copia del 4 de mayo').or(page.getByText('de mayo de 2026')).first().waitFor();
      await page.getByRole('heading', { name: 'Copia de lo guardado' }).evaluate((el) => { el.scrollIntoView(); scrollBy(0, -30); });
      await keep(`ajustes-copia${at}`);
      await open('ajustes', { ...size, host: { ok: false, error: 'no_access', place: 'folder' } });
      await check(`ajustes-carpeta-aviso${at}`);
      await open('hoy', { ...size, night: true });
      await keep(`vacio${at}`);
      for (const [view, n] of [['cerrar', 1], ['hoy', 1], ['guardadas', 2], ['memoria', 3]]) {
        await open(view, size);
        await page.locator('.book .address').nth(n).click();
        await page.locator('.jump').waitFor();
        await (['cerrar', 'guardadas'].includes(view) ? keep : check)(`ir-${view}${at}`);
      }
      await open('cerrar', { ...size, pages: HARD });
      await page.locator('.book .address').first().click();
      await page.locator('.jump').waitFor();
      await check(`ir-largo${at}`);
      await open('memoria', size);
      await keep(`memoria${at}`);
      await open('hoy', { ...size, memory: 'tight' });
      await keep(`memoria-aviso${at}`);
      await open('hoy', { ...size, memory: 'limit' });
      await keep(`memoria-limite${at}`);
      await open('memoria', { ...size, memory: 'tight' });
      await keep(`memoria-justo${at}`);
      await open('memoria', { ...size, memory: 'old_program' });
      await check(`memoria-programa${at}`);
      await open('memoria', { ...size, empty: true });
      await check(`memoria-vacia${at}`);
      await open('memoria', { ...size, pages: [...HARD, ...many(57)] });
      await check(`memoria-60${at}`);
      await open('cerrar', { ...size, memory: 'tight', pages: HARD, host: { ok: false, error: 'no_access' } });
      await check(`memoria-dos-avisos${at}`);
      const host = { ok: false, error: 'no_access' };
      await open('hoy', { ...size, host });
      await keep(`aviso${at}`);

      for (const view of ['cerrar', 'guardadas', 'ajustes']) {
        await open(view, { ...size, host });
        await check(`${view}-aviso${at}`);
      }
      await open('cerrar', { ...size, empty: true });
      await check(`cerrar-vacio${at}`);
      await open('guardadas', { ...size, empty: true });
      await check(`guardadas-vacio${at}`);
      await open('hoy', { ...size, pages: HARD, today: 1 });
      await check(`hoy-largo${at}`);
      await open('hoy', { ...size, pages: HARD });
      await page.keyboard.press('ArrowRight');
      await check(`hoy-sin-datos${at}`);
      await open('hoy', { ...size, today: 9 });
      await check(`hoy-muchas${at}`);
      await open('cerrar', { ...size, pages: HARD.slice(0, 1) });
      await check(`cerrar-una${at}`);
      await open('cerrar', { ...size, pages: [...HARD, ...many(57)], keep: [1] });
      await check(`cerrar-60${at}`);
      if (width < 860) {
        await page.locator('.more').first().click();
        await check(`cerrar-abierto${at}`);
      }
      await page.getByRole('button', { name: 'Por sitio' }).click();
      await check(`cerrar-sitio${at}`);
      await open('guardadas', { ...size, pages: [...HARD, ...many(197)] });
      await page.locator('[data-row]').nth(4).click();
      await check(`guardadas-200${at}`);
      if (width === 1280) {
        await page.locator('[data-row]').nth(2).focus();
        await page.keyboard.press('e');
        await page.getByRole('button', { name: 'Deshacer' }).waitFor();
        await page.waitForTimeout(100);
        await check(`deshacer${end}`);
        await page.keyboard.press('?');
        await check(`atajos${end}`);
      }
    }
    const asked = async (name, options, take) => {
      await open('cerrar', options);
      await page.locator('.touch').click();
      await page.getByText('¿Qué quieres saber?').first().waitFor();
      await take(`${name}preguntas${end}`);
      await open('hoy', { ...options, candela: { asleep: true } });
      await take(`${name}dormida${end}`);
      await open('hoy', { ...options, candela: { met: false } });
      await take(`${name}saludo${end}`);
    };
    for (const [width, height] of without ? [] : SIZES) await asked(`candela-${width}-`, { dark, width, height }, width === 1280 ? shot : check);
    for (const [width, height] of SIZES) {
      await open('hoy', { dark, width, height, today: 1 });
      await page.locator('.stack .face').focus();
      await page.keyboard.press('e');
      await page.locator('html.night').waitFor();
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => document.activeElement.tagName), 'MAIN');
      assert.equal(await page.locator('h1').textContent(), 'Terminaste la pila, apaga la luz');
      await check(`terminada-${width}${end}`);
    }
    if (only) continue;
    const popup = { dark, popup: true, width: 420, height: 580 };
    await open('hoy', popup);
    await shot(`popup${end}`);
    await open('cerrar', { ...popup, keep: [2] });
    await shot(`popup-por-cerrar${end}`);
    await open('cerrar', popup);
    await page.locator('.book .address').first().click();
    await page.locator('.where .jump').waitFor();
    await shot(`popup-ir${end}`);
    await open('', { ...popup, memory: 'tight' });
    await shot(`popup-memoria${end}`);
    for (const [name, state] of Object.entries({
      guardada: { news: { text: 'Guardada y cerrada: «Dónde ver la lluvia de estrellas».', trouble: false, token: 't' } },
      escrita: { current: { title: 'Encuesta del parque del barrio', url: 'https://barrio.example/encuesta' }, news: { text: 'Guardada: «Encuesta del parque del barrio». Sigue abierta porque tiene algo escrito sin enviar.', trouble: true, token: 't' } },
      falla: { news: { text: 'No se pudo guardar «Qué planetas se ven esta semana». Sigue abierta; inténtalo de nuevo.', trouble: true } },
      privada: { current: { title: 'Correo inventado', url: 'https://mail.example/' } },
      'no-se-puede': { current: { title: undefined, url: undefined } },
    })) {
      await open('hoy', { ...popup, ...state });
      if (state.news) await page.getByText(state.news.text).last().waitFor();
      await page.waitForTimeout(state.news ? 100 : 0);
      await shot(`popup-${name}${end}`);
    }
    await open('cerrar', { ...popup, current: { title: LONG, url: PAGES[3][1] } });
    await check(`popup-pestana-larga${end}`);
    if (!without) await asked('popup-candela-', popup, shot);
    await open('hoy', { ...popup, memory: 'limit' });
    await check(`popup-memoria-limite${end}`);
    await open('hoy', { ...popup, night: true });
    await check(`popup-vacio${end}`);
    await open('hoy', { ...popup, pages: HARD });
    await check(`popup-largo${end}`);
    await open('hoy', { ...popup, host: { ok: false, error: 'no_access' } });
    await check(`popup-aviso${end}`);
  }

  if (only || has('--popup')) process.exitCode = 0;
  else await rest();
  async function rest() {
  await open('cerrar', { width: 1000, height: 860 });
  const rows = await page.evaluate(() => {
    const floor = document.querySelector('.foot').getBoundingClientRect().top;
    return [...document.querySelectorAll('.row')].filter((r) => r.getBoundingClientRect().bottom <= floor).length;
  });
  const times = [];
  for (let n = 0; n < 9; n += 1) {
    await page.reload();
    await page.waitForSelector('.row');
    times.push(await page.evaluate(() => performance.getEntriesByName('ready')[0].startTime));
  }
  console.log(`rows visible at 1000x860: ${rows}; ready in ${Math.round(times.sort((a, b) => a - b)[4])} ms (median of 9)`);

  // Pointing at another book never moves the pile, whatever its summary needs.
  await open('cerrar', { width: 1000, height: 860, pages: [...HARD, ...PAGES] });
  const places = new Set();
  for (let n = 0; n < 5; n += 1) {
    await page.locator('[data-row]').nth(n).focus();
    await page.waitForTimeout(80);
    places.add(await page.evaluate(() => document.querySelector('.foot').offsetHeight));
  }
  await page.locator('.caption .address').click();
  await page.locator('.caption .jump').waitFor();
  places.add(await page.evaluate(() => document.querySelector('.foot').offsetHeight));
  assert.equal(places.size, 1, [...places].join());
  await open('cerrar', { width: 1000, height: 860 });

  // Moving with the keyboard never hides the book behind the table.
  await page.locator('[data-row]').first().focus();
  for (let n = 0; n < 17; n += 1) {
    await page.keyboard.press('ArrowDown');
    assert.ok(await page.evaluate(() => document.activeElement.closest('.book').getBoundingClientRect().bottom <= document.querySelector('.foot').getBoundingClientRect().top + 1), `book ${n} hidden`);
  }

  }
  if (process.argv.includes('--gif')) {
    const frames = path.join(temp, 'frames');
    fs.mkdirSync(frames);
    let on = true;
    let count = 0;
    await open('hoy', { width: 1000, height: 740, motion: true, fresh: true });
    const film = (async () => {
      while (on) {
        await page.screenshot({ path: path.join(frames, `${String(count).padStart(4, '0')}.jpg`), type: 'jpeg', quality: 90 });
        count += 1;
      }
    })();
    const start = Date.now();
    const wait = (ms) => page.waitForTimeout(ms);
    await wait(900);
    await page.keyboard.press('ArrowRight');
    await wait(900);
    await page.keyboard.press('e');
    await wait(1300);
    await page.keyboard.press('z');
    await wait(1100);
    await page.keyboard.press('2');
    await wait(900);
    await page.locator('[data-row]').nth(1).focus();
    for (let n = 0; n < 3; n += 1) { await page.keyboard.press('ArrowDown'); await wait(350); }
    await page.keyboard.press('Space');
    await wait(900);
    on = false;
    await film;
    const rate = (count / ((Date.now() - start) / 1000)).toFixed(2);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', rate, '-i', path.join(frames, '%04d.jpg'),
      '-vf', 'fps=12,scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none', path.join(shots, 'recorrido.gif')]);
  }
} finally {
  await context.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
