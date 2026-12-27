// Takes the pictures in docs/screenshots with invented pages, checks that every
// screen fits and has enough contrast, and measures how fast it opens.
//   npm run screens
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
      id, url, title, task, kind, minutes, summary, keys: [id], noSummary: false, ai: 'settled', text: '', words: 900,
      createdAt: now - (old ? 1 : 9) * day - n * 1000, touchedAt: now - 2 * day - n * 1000, shownAt: 0, snoozeUntil: n === 4 || n === 8 ? now + 3 * day : 0,
      proposedAt: n < 3 ? now : 0, base: { done: old && n < 17, archived: n === 17 }, done: old && n < 17, archived: n === 17, reason: n === 17 ? 'released' : '', doneAt: old ? now - day : 0,
    };
    ids.push(id);
  });
  const candidates = pages.map(([kind, url, title, task, minutes, summary], n) => ({
    key: `k${n}`, cleanKey: `c${n}`, url, title, task, kind, minutes, summary: n === 12 ? '' : summary, noSummary: n === 12, ai: 'settled', text: 'x',
    words: 900, tabIds: [tabId], seenAt: now - 4 * day, trimmed: n === 9, keep: options.keep?.includes(n) ?? false,
  }));
  const hour = new Date(now);
  hour.setHours(hour.getHours() - state.settings.morningHour);
  await chrome.storage.local.set({ state: {
    ...state, items: options.empty ? {} : items, candidates: options.empty ? [] : candidates,
    daily: { date: `${hour.getFullYear()}-${hour.getMonth() + 1}-${hour.getDate()}`, ids: options.empty ? [] : ids.slice(0, options.today ?? 3) },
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
  const wide = document.documentElement.scrollWidth - innerWidth;
  if (wide > 0) problems.push(`overflows ${wide}px`);
  for (const el of document.querySelectorAll('button, a, input, textarea')) {
    if (el.checkVisibility() && !(el.labels?.length || el.getAttribute('aria-label') || el.textContent.trim())) problems.push(`no name: ${el.outerHTML.slice(0, 60)}`);
  }
  return problems;
}

const context = await launch(path.join(temp, 'profile'), path.join(root, 'extension'));
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const base = `chrome-extension://${new URL(worker.url()).host}/ui/dashboard.html`;
  await until(() => context.pages().some((p) => p.url().startsWith(base)), 'dashboard');
  const page = context.pages().find((p) => p.url().startsWith(base));
  await until(() => worker.evaluate(async () => (await chrome.storage.local.get('state')).state?.host.at), 'first check');

  const open = async (view, { width = 1280, height = 860, dark = false, popup = false, ...options } = {}) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light', reducedMotion: options.motion ? 'no-preference' : 'reduce' });
    const tabId = await worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ['TAB'] }))[0].tabId);
    await worker.evaluate(seed, { pages: PAGES, day: DAY, tabId, options });
    await page.goto('about:blank');
    await page.goto(`${base}${popup ? '?popup' : ''}${view ? `#${view}` : ''}`);
    await page.waitForSelector('main');
    // Opening asks the local program, which is not there; put back the invented answer.
    await until(() => worker.evaluate(async () => (await chrome.storage.local.get('state')).state.host.error === 'not_installed'), 'check');
    await worker.evaluate(seed, { pages: PAGES, day: DAY, tabId, options });
    await page.waitForTimeout(150);
  };
  const shot = async (name) => {
    assert.deepEqual(await page.evaluate(audit), [], name);
    await page.screenshot({ path: path.join(shots, `${name}.png`) });
  };

  for (const dark of [false, true]) {
    const end = dark ? '-oscuro' : '';
    for (const view of ['hoy', 'cerrar', 'guardadas', 'ajustes']) {
      const name = view === 'cerrar' ? 'por-cerrar' : view;
      await open(view, { dark, keep: [8] });
      await shot(`${name}${end}`);
      await open(view, { dark, width: 360, height: 740, keep: [8] });
      await shot(`${name}-360${end}`);
      await open(view, { dark, width: 1440, height: 900, keep: [8] });
      assert.deepEqual(await page.evaluate(audit), [], `${view} 1440`);
    }
    await open('', { dark, popup: true, width: 420, height: 580, keep: [8] });
    await shot(`popup${end}`);
    await open('hoy', { dark, popup: true, width: 420, height: 580 });
    await shot(`popup-hoy${end}`);
    await open('hoy', { dark, empty: true, height: 620 });
    await shot(`vacio${end}`);
    const host = { ok: false, error: 'no_access' };
    for (const view of ['hoy', 'cerrar', 'guardadas', 'ajustes']) {
      await open(view, { dark, host });
      assert.deepEqual(await page.evaluate(audit), [], `${view} without Obsidian`);
    }
    // Pages can be brought to today without a limit.
    await open('hoy', { dark, today: 9, width: 360, height: 740 });
    assert.deepEqual(await page.evaluate(audit), [], 'many for today');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await open('guardadas', { dark, host });
    await page.locator('[data-row]').nth(4).focus();
    await shot(`aviso${end}`);
    await open('guardadas', { dark, host, width: 360, height: 740 });
    await page.locator('[data-row]').nth(4).click();
    await shot(`aviso-360${end}`);
    await open('hoy', { dark, popup: true, host, width: 420, height: 580 });
    await shot(`popup-aviso${end}`);
  }

  await open('cerrar', { width: 1000, height: 860 });
  const rows = await page.evaluate(() => {
    const floor = document.querySelector('.bar').getBoundingClientRect().top;
    return [...document.querySelectorAll('.row')].filter((r) => r.getBoundingClientRect().bottom <= floor).length;
  });
  const times = [];
  for (let n = 0; n < 9; n += 1) {
    await page.reload();
    await page.waitForSelector('.row');
    times.push(await page.evaluate(() => performance.getEntriesByName('ready')[0].startTime));
  }
  console.log(`rows visible at 1000x860: ${rows}; ready in ${Math.round(times.sort((a, b) => a - b)[4])} ms (median of 9)`);

  if (process.argv.includes('--gif')) {
    const frames = path.join(temp, 'frames');
    fs.mkdirSync(frames);
    let on = true;
    let count = 0;
    await open('hoy', { width: 1000, height: 640, motion: true });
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
