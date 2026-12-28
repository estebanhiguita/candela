// Candela, the lamp, in the real extension: what she says and does in each
// section, and that turning her off leaves nothing of her. Invented pages and
// readings, in a separate Chromium.
//   CHROMIUM=/path/to/binary node tests/candela.js
// Add --cost to measure what she takes from the processor.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, openPopup, until } from './harness.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'candela-'));
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const server = http.createServer((request, response) => {
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><title>Sobre ${request.headers.host.split('.')[0]}</title><main>Texto inventado.</main>`);
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
const context = await launch(path.join(temp, 'profile'), path.join(root, 'extension'), [
  `--host-resolver-rules=MAP *.example 127.0.0.1:${server.address().port}`,
  // Tall enough for the popup to take its real size.
  '--screen-info={1600x1000}'], { candela: true });
context.setDefaultTimeout(8_000);
// --only=words runs just the steps whose name has them.
const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7) ?? '';
const step = async (name, run) => {
  if (!name.includes(only)) return;
  await run();
  console.log(`ok  ${name}`);
};
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Runs in the worker: pages saved and forgotten, all invented. */
async function seed({ today, saved, forgotten, day, host, hour }) {
  const now = Date.now();
  const { state } = await chrome.storage.local.get('state');
  const items = {};
  for (const [n, [title, minutes, days]] of saved.entries()) {
    items[`p${n}`] = {
      id: `p${n}`, url: `http://${title}.example/`, title: `Sobre ${title}`, task: '', kind: 'leer', minutes, summary: 'Resumen.', keys: [`p${n}`], noSummary: false,
      ai: 'settled', text: '', words: 90, createdAt: now - days * day, touchedAt: now - days * day - n, shownAt: 0, snoozeUntil: 0, proposedAt: now, base: null,
      done: false, archived: false, reason: '', doneAt: 0, holdUntil: 0,
    };
  }
  const [tab] = await chrome.tabs.query({});
  const candidates = forgotten.map(([host_, days], n) => ({
    key: `k${n}`, cleanKey: `c${n}`, url: `http://${host_}/${n}`, title: `Página ${n}`, task: '', kind: 'leer', minutes: 4, summary: 'x', noSummary: false, ai: 'settled', text: 'x',
    words: 9, tabIds: [tab.id], seenAt: now - days * day, trimmed: false, keep: false }));
  const date = new Date(now);
  date.setHours(date.getHours() - state.settings.morningHour);
  await chrome.storage.local.set({ state: {
    ...state, items, candidates, host, openedOn: 'x', scannedOn: 'x', skipped: { draft: 0, unknown: 0 },
    daily: { date: `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`, ids: Object.keys(items).slice(0, today) } } });
  await chrome.storage.session.remove(['undo', 'saved', 'tour']);
  await chrome.storage.session.set({ memory: hour ?? { state: 'calm', error: '', readings: [{ at: now, level: 1, swap: 0, available: 12 * 2 ** 30, total: 36 * 2 ** 30 }], calmSince: now, notice: 0, quietUntil: 0, heard: {}, report: null, result: null, untold: false, misses: 0 } });
}

try {
  const worker = context.serviceWorkers()[0];
  const base = `chrome-extension://${new URL(worker.url()).host}/ui/dashboard.html`;
  const state = () => worker.evaluate(async () => (await chrome.storage.local.get('state')).state);
  const hers = () => worker.evaluate(async () => (await chrome.storage.local.get('candela')).candela);
  const setHers = (values) => worker.evaluate(async (v) => chrome.storage.local.set({ candela: { ...(await chrome.storage.local.get('candela')).candela, ...v } }), values);
  await until(() => context.pages().some((p) => p.url().startsWith(base)), 'dashboard');
  const page = context.pages().find((p) => p.url().startsWith(base));
  await until(async () => (await state())?.host.at, 'first check');
  await worker.evaluate(() => {
    const real = Date.now.bind(Date);
    globalThis.skip = 0;
    Date.now = () => real() + globalThis.skip;
  });
  // The local program is not there: neither the memory nor the notes are asked for.
  const quiet = () => {
    if (location.protocol !== 'chrome-extension:') return;
    const real = chrome.runtime.sendMessage.bind(chrome.runtime);
    globalThis.sent = [];
    chrome.runtime.sendMessage = async (message) => {
      globalThis.sent.push(message.type);
      if (['memory', 'opened', 'returned'].includes(message.type)) return { ok: true };
      if (message.type === 'sync') return { ok: true, value: globalThis.connected === true };
      if (globalThis.broken) return { ok: false };
      return real(message);
    };
  };
  await context.addInitScript(quiet);

  const MET = { shown: true, asleep: false, met: true, offered: true, told: { day: '', keys: [] } };
  const PAGES = [['taller', 10, 4], ['huerta', 6, 5], ['trenes', 3, 6], ['faros', 12, 16], ['panes', 8, 2]];
  const LIST = [['huerta.example', 4], ['huerta.example', 6], ['huerta.example', 7], ['faros.example', 9]];
  const start = async (view = 'hoy', { candela = {}, on = page, width = 1280, height = 860, today = 3, saved = PAGES, forgotten = LIST, host = { ok: true, error: '' }, memory, query = '' } = {}) => {
    await on.setViewportSize({ width, height });
    await on.goto('about:blank');
    await worker.evaluate(seed, { today, saved, forgotten, day: DAY, host, hour: memory });
    await worker.evaluate((c) => chrome.storage.local.set({ candela: c }), { ...MET, ...candela });
    await on.goto(`${base}${query}#${view}`);
    await on.waitForSelector('main');
  };
  const says = (words, on = page) => on.locator('.light p', { hasText: words }).waitFor();
  const silent = (on = page) => until(async () => (await on.locator('.light').count()) === 0, 'silence');
  const press = (name, on = page) => on.locator('.light').getByRole('button', { name, exact: true }).click();
  const mood = (on = page) => on.locator('.her').getAttribute('data-mood');
  const her = page.getByRole('button', { name: 'Preguntarle a Candela' });
  const cord = (on = page) => on.locator('.cord');
  const focused = () => page.evaluate(() => document.activeElement.textContent || document.activeElement.getAttribute('aria-label') || document.activeElement.tagName);

  await step('greets once and shows three sections', async () => {
    await start('hoy', { candela: { met: false } });
    await says('Hola, soy Candela, la lámpara.');
    assert.equal(await mood(), 'glad');
    assert.equal(await page.evaluate(() => document.activeElement.tagName), 'BODY', 'never takes the focus');
    await press('Muéstrame');
    await says('hasta tres páginas cada mañana');
    await press('Siguiente');
    await says('llevas 3 días o más sin mirar');
    assert.equal(await page.evaluate(() => location.hash), '#cerrar');
    await press('Siguiente');
    await says('Y aquí cuido la memoria del Mac');
    assert.equal(await page.evaluate(() => location.hash), '#memoria');
    await press('Empezar');
    await until(() => page.evaluate(() => location.hash === '#hoy'), 'back to Hoy');
    await page.reload();
    await page.waitForSelector('.her');
    await pause(300);
    assert.equal(await page.getByText('Hola, soy Candela').count(), 0, 'once');
    await start('ajustes');
    await page.getByRole('button', { name: 'Repetir el recorrido' }).click();
    await says('hasta tres páginas cada mañana');
    await press('Ya entendí');
    // Leaving without an answer also counts.
    await start('hoy', { candela: { met: false } });
    await says('Hola');
    await page.keyboard.press('2');
    await until(async () => (await hers()).met, 'met');
    await says('Tres son de huerta.example');
  });

  await step('remarks on each section once a day, and her actions work', async () => {
    await start('hoy');
    await says('Las tres de hoy suman unos 19 minutos.');
    await press('Empezar por la más corta');
    await until(async () => (await page.locator('h1').textContent()) === 'Sobre trenes', 'shortest on top');
    await silent();
    await page.keyboard.press('2');
    await says('Tres son de huerta.example');
    await press('Juntarlas');
    await page.getByRole('region', { name: 'huerta.example' }).waitFor();
    await page.keyboard.press('3');
    await says('«Sobre faros»: 16 días');
    await press('Traerla a hoy');
    await says('Ya está en Hoy.');
    assert.equal(await page.locator('.toast').count(), 0, 'told once');
    assert.equal((await state()).daily.ids.length, 4);
    await press('Deshacer');
    await until(async () => (await state()).daily.ids.length === 3, 'undone');
    await page.keyboard.press('m');
    await says('no hace falta dormir ninguna');
    await press('Entendido');
    await silent();
    for (const key of ['1', '2', '3', 'm', '4']) {
      await page.keyboard.press(key);
      await pause(150);
      assert.equal(await page.locator('.light').count(), 0, `repeats in ${key}`);
    }
    await page.reload();
    await pause(400);
    assert.equal(await page.locator('.light').count(), 0, 'nor after opening it again');
  });

  await step('tells what was just done, with the way back, and what failed', async () => {
    await start('hoy');
    await page.getByRole('button', { name: 'Ya está', exact: true }).click();
    await says('Marcada como hecha.');
    assert.equal(await mood(), 'glad');
    assert.equal(await page.locator('.toast').count(), 0);
    await until(async () => (await page.locator('.sr[role=status]').allTextContents()).includes('Marcada como hecha.'), 'announced');
    await press('Deshacer');
    await says('Deshecho.');
    // Told again after a while, it is read again.
    await until(async () => !(await page.locator('.light').count()), 'message gone');
    assert.ok(!(await page.locator('.sr[role=status]').allTextContents()).includes('Deshecho.'));
    // The letters work with the focus on her.
    await her.focus();
    await page.keyboard.press('p');
    await says('Pospuesta hasta');
    await press('Deshacer');
    await says('Deshecho.');
    // The book that left may still be moving.
    await pause(600);
    await page.evaluate(() => { globalThis.broken = true; });
    await page.getByRole('button', { name: 'Archivar' }).click();
    await says('No se pudo completar.');
    assert.equal(await mood(), 'worry');
    await page.evaluate(() => { globalThis.broken = false; });
  });

  await step('an empty day and a finished one', async () => {
    await start('hoy', { today: 1 });
    await says('Solo queda esta para hoy.');
    await page.getByRole('button', { name: 'Ya está', exact: true }).click();
    await says('Marcada como hecha.');
    await page.locator('html.night').waitFor();
    await page.reload();
    await says('Todavía puedes deshacer');
    await start('hoy', { today: 0 });
    await says('Tienes 5 guardadas.');
    await worker.evaluate(async () => {
      const { state: s } = await chrome.storage.local.get('state');
      Object.assign(s.items.p0, { done: true, doneAt: Date.now() });
      await chrome.storage.local.set({ state: s });
    });
    await says('Buen trabajo. Si quieres, apago la luz.');
    await press('Apagar la luz');
    await until(async () => (await hers()).asleep, 'asleep');
    await start('cerrar', { forgotten: [] });
    await says('Por aquí no hay nada que hacer.');
    await start('guardadas', { saved: [], today: 0 });
    await says('También puedes guardar cualquier pestaña');
  });

  await step('answers questions of the section, by pointer and by keyboard', async () => {
    await start('hoy');
    await says('Las tres');
    await her.click();
    await says('¿Qué quieres saber?');
    assert.equal(await her.getAttribute('aria-expanded'), 'true');
    await press('¿Por dónde empiezo?');
    await says('Por «Sobre trenes»: es la más corta, unos 3 minutos.');
    await press('Gracias');
    await silent();
    await page.keyboard.press('2');
    await her.focus();
    await page.keyboard.press('Enter');
    await says('¿Qué quieres saber?');
    await page.keyboard.press('Tab');
    assert.equal(await focused(), 'Apagar la lámpara', 'the cord comes next');
    await page.keyboard.press('Tab');
    assert.equal(await focused(), '¿Pierdo algo si cierro una?');
    await page.keyboard.press('Enter');
    await says('Primero la guardo');
    await until(async () => (await focused()) === 'Otra pregunta', 'focus stays with her');
    await page.keyboard.press('Escape');
    await silent();
    assert.equal(await focused(), 'Preguntarle a Candela');
    assert.notEqual(await her.evaluate((el) => getComputedStyle(el).outlineStyle), 'none', 'visible focus');
    // Nothing leaves the extension.
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(({ name }) => /^http/.test(name))), false);
  });

  await step('the cord puts her to sleep and wakes her, also in another window', async () => {
    await start('hoy', { candela: { offered: false } });
    const other = await context.newPage();
    await other.goto(`${base}#cerrar`);
    await other.waitForSelector('.her');
    await cord().click();
    await says('Me quedo dormida');
    assert.equal(await mood(), 'off');
    await until(async () => (await mood(other)) === 'off', 'asleep in the other window');
    assert.equal(await other.locator('.light').count(), 0, 'offered in one place only');
    await press('Solo dormir');
    await silent();
    await cord(other).click();
    await until(async () => (await mood()) !== 'off', 'woken from the other window');
    await setHers({ asleep: false, offered: false });
    await page.reload();
    await page.waitForSelector('.her');
    await cord().click();
    await says('Me quedo dormida');
    await cord(other).click();
    await until(async () => (await mood()) !== 'off' && !(await page.getByText('Me quedo dormida').count()), 'no longer says that she sleeps');
    await cord().click();
    await until(async () => (await hers()).asleep, 'asleep again');
    // Asleep, the screen tells everything as it did before her.
    await page.getByRole('button', { name: 'Ya está', exact: true }).click();
    await page.locator('.toast', { hasText: 'Marcada como hecha.' }).waitFor();
    assert.equal(await page.locator('.light').count(), 0);
    await worker.evaluate(() => chrome.storage.session.remove('undo'));
    await page.reload();
    await page.waitForSelector('.her');
    assert.equal(await mood(), 'off', 'remembered');
    await cord().click();
    await says('¡Aquí estoy!');
    await until(async () => (await mood(other)) !== 'off', 'awake in the other window');
    await cord().click();
    await pause(200);
    assert.equal(await page.locator('.light').count(), 0, 'offers to leave only once');
    await page.getByRole('button', { name: 'Despertar a Candela' }).click();
    await says('¡Aquí estoy!');
    await other.close();
  });

  await step('the setting removes her everywhere at once, and brings her back', async () => {
    await start('ajustes');
    const other = await context.newPage();
    await other.goto(`${base}#hoy`);
    await other.waitForSelector('.her');
    await page.getByLabel('Lámpara que habla').uncheck();
    await until(async () => (await other.locator('.her').count()) === 0 && (await page.locator('.her').count()) === 0, 'gone');
    assert.equal(await other.locator('svg.lamp').count(), 1, 'the plain lamp');
    assert.equal(await other.getByRole('button', { name: /Candela|lámpara/ }).count(), 0);
    for (const view of ['cerrar', 'guardadas', 'memoria']) {
      await other.goto(`${base}#${view}`);
      await other.waitForSelector(view === 'memoria' ? '.review h1' : '.pile');
      assert.equal(await other.locator('.candela').count(), 0, view);
    }
    await other.goto(`${base}#hoy`);
    await page.getByLabel('Lámpara que habla').check();
    await other.locator('.her').waitFor();
    await other.close();
    // The same from her last words.
    await start('hoy', { candela: { offered: false } });
    await cord().click();
    await press('Que no hable más');
    await page.locator('.toast', { hasText: 'La lámpara ya no habla.' }).waitFor();
    await until(async () => (await hers()).shown === false, 'stored');
    assert.equal(await page.locator('.her').count(), 0);
    await page.keyboard.press('4');
    const box = page.getByLabel('Lámpara que habla');
    await box.focus();
    await page.keyboard.press('Space');
    await says('¡Aquí estoy!');
    assert.equal(await box.evaluate((el) => el === document.activeElement), true, 'the focus stays where it was');
    assert.equal(await page.locator('.toast').count(), 0);
  });

  await step('coming back she does not erase a message that is not hers', async () => {
    await start('ajustes', { candela: { shown: false }, host: { ok: false, error: 'no_access' } });
    await page.getByRole('button', { name: 'Comprobar ahora' }).click();
    const words = 'Obsidian sigue sin recibir tus páginas.';
    await page.locator('.toast', { hasText: words }).waitFor();
    await page.getByLabel('Lámpara que habla').click();
    await says('¡Aquí estoy!');
    assert.equal(await page.locator('.toast', { hasText: words }).count(), 1);
  });

  await step('short of memory she offers to put tabs to sleep, and does it', async () => {
    const tabs = [];
    for (const name of ['uno', 'dos', 'tres']) {
      const tab = await context.newPage();
      await tab.goto(`http://${name}.example/`);
      tabs.push(tab);
    }
    await page.bringToFront();
    // The worker notes when each tab was left.
    await pause(600);
    await worker.evaluate((ms) => { globalThis.skip = ms; }, 2 * HOUR);
    const tense = (notice) => ({ state: 'tight', error: '', readings: [{ at: Date.now(), level: 2, swap: 0, available: 4 * 2 ** 30, total: 36 * 2 ** 30 }], calmSince: 0, notice, quietUntil: 0, heard: {}, report: null, result: null, untold: false, misses: 0 });
    await start('hoy', { memory: tense(Date.now()) });
    await says('Tu Mac va justo de memoria. ¿Duermo las 3 que más llevas sin mirar?');
    assert.equal(await mood(), 'worry');
    assert.equal(await page.locator('.band').count(), 0, 'told once');
    for (const key of ['2', '3', '1']) {
      await page.keyboard.press(key);
      await page.locator({ 1: '#page', 2: 'h1:has-text("La pila")', 3: 'h1:has-text("Guardadas")' }[key]).waitFor();
      await says('¿Duermo las 3');
    }
    // A result does not silence it.
    await pause(300);
    await page.keyboard.press('p');
    await page.locator('.toast', { hasText: 'Pospuesta hasta' }).waitFor();
    await says('¿Duermo las 3');
    await press('Ahora no');
    await until(() => worker.evaluate(async () => (await chrome.storage.session.get('memory')).memory.quietUntil > Date.now()), 'put off');
    assert.ok((await hers()).told.keys.includes('memoria:tight'), 'not offered again today, even if told next to a message');
    // What is unticked on its page is not offered.
    await start('memoria', { memory: tense(Date.now()) });
    await says('¿Duermo las 3');
    await page.locator('[data-row]').first().press('Space');
    await says('¿Duermo 2 de las que llevas sin mirar?');
    // However much of her is on screen, one of the two tells it.
    for (let height = 400; height <= 900; height += 50) {
      await start('hoy', { memory: tense(Date.now()), width: 360, height });
      await page.locator('.band, .light p', { hasText: 'justo de memoria' }).first().waitFor();
      await pause(300);
      assert.equal(await page.locator('.band').count() + await page.locator('.light').count(), 1, `once at ${height}`);
    }
    // Asleep, the yellow notice is back.
    await start('hoy', { memory: tense(Date.now()), candela: { asleep: true } });
    await page.getByRole('region', { name: 'Memoria del Mac' }).waitFor();
    await cord().click();
    await says('¡Aquí estoy!');
    assert.equal(await page.locator('.band').count(), 1, 'while she talks about something else');
    await press('Entendido');
    await says('¿Duermo las 3');
    await until(async () => (await page.locator('.band').count()) === 0, 'back to her');
    await press('Dormir 3');
    await says('Las estoy durmiendo.');
    await page.locator('.light', { hasText: '3 pestañas duermen.' }).waitFor({ timeout: 20_000 });
    assert.equal(await worker.evaluate(async () => (await chrome.tabs.query({ url: 'http://*.example/*', discarded: true })).length), 3);
    await worker.evaluate(() => { globalThis.skip = 0; });
    // On its own page the title already says how the Mac is.
    await start('memoria', { memory: tense(0) });
    await until(async () => (await page.locator('h1').textContent()) === 'Tu Mac va justo de memoria', 'title');
    assert.equal(await page.locator('.light', { hasText: 'justo de memoria' }).count(), 0);
  });

  await step('Obsidian: she tells it once, then the screen does', async () => {
    const host = { ok: false, error: 'no_access' };
    for (const [width, height] of [[360, 420], [360, 740], [760, 900], [1000, 640], [1280, 860]]) {
      await start('hoy', { host, width, height });
      await page.locator('.band, .light p', { hasText: 'Obsidian no recibe tus páginas.' }).first().waitFor();
      await pause(300);
      assert.equal(await page.locator('.band, .light', { hasText: 'Obsidian no recibe tus páginas.' }).count(), 1, `once at ${width}x${height}`);
    }
    // Where there is room for her words, they are hers: also where she peeks.
    for (const [view, query, width, height] of [['guardadas', '', 1280, 860], ['cerrar', '', 360, 740], ['memoria', '', 1280, 860], ['hoy', '?popup', 420, 580], ['cerrar', '?popup', 420, 580]]) {
      await start(view, { host, query, width, height });
      await says('Obsidian no recibe tus páginas.');
      await pause(300);
      assert.equal(await page.locator('.band').count(), 0, `hers in ${view}${query}`);
    }
    await start('hoy', { host });
    await says('Obsidian no recibe tus páginas.');
    assert.equal(await page.locator('.band').count(), 0);
    await press('Comprobar');
    await page.locator('.toast', { hasText: 'Obsidian sigue sin recibir tus páginas.' }).waitFor();
    await says('Obsidian no recibe tus páginas.');
    await page.keyboard.press('2');
    await page.getByRole('region', { name: 'Problema con Obsidian' }).waitFor();
    await start('hoy', { host });
    await press('Ver qué hacer');
    await until(() => page.evaluate(() => location.hash === '#ajustes'), 'Ajustes');
    await page.getByRole('region', { name: 'Problema con Obsidian' }).waitFor();
  });

  await step('fits at every size, in light and dark, and out of sight she lets the screen speak', async () => {
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      for (const [width, height] of [[1280, 860], [1000, 640], [760, 900], [360, 740]]) {
        for (const view of ['hoy', 'cerrar', 'guardadas', 'memoria', 'ajustes']) {
          await start(view, { width, height });
          await her.click();
          await says('¿Qué quieres saber?');
          await pause(350);
          const wrong = await page.evaluate(() => {
            const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
            const boxes = [...document.querySelectorAll('.candela button')].map((el) => [el, el.getBoundingClientRect()]);
            const bad = boxes.filter(([el, box]) => boxes.some(([other, there]) => el !== other && meet(box, there))).map(([el]) => `over: ${el.textContent || el.ariaLabel}`);
            bad.push(...boxes.filter(([, box]) => box.left < 0 || box.right > innerWidth || box.height < 36).map(([el]) => `out: ${el.textContent}`));
            if (document.documentElement.scrollWidth > innerWidth) bad.push('overflow');
            return bad;
          });
          assert.deepEqual(wrong, [], `${view} ${width} ${colorScheme}`);
        }
      }
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await start('hoy', { width: 360, height: 420 });
    await until(() => page.evaluate(() => scrollY === 0 && Boolean(document.querySelector('.light'))), 'drawn');
    await page.keyboard.press('e');
    const toast = page.locator('.toast', { hasText: 'Marcada como hecha.' });
    await toast.waitFor();
    // She takes over when she comes into view, and never both.
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await says('Marcada como hecha.');
    await until(async () => (await toast.count()) === 0, 'one place');
    await pause(500);
    assert.equal(await toast.count() + await page.locator('.light').count(), 1, 'settled');
  });

  await step('what just happened can always be read and undone, in one place', async () => {
    const other = await context.newPage();
    // The order in which the browser measures is not to be relied on: here it never tells.
    await other.addInitScript(() => {
      globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
      globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    });
    for (const on of [page, other]) {
      await on.bringToFront();
      for (const width of [360, 1000]) {
        for (let height = 360; height <= 860; height += 100) {
          for (const end of [false, true]) {
            await start('hoy', { on, width, height });
            await on.locator('.light p', { hasText: 'Las tres de hoy' }).waitFor();
            if (end) await on.evaluate(() => scrollTo(0, document.body.scrollHeight));
            // Once painted, the key is heard.
            await on.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
            await on.keyboard.press('e');
            const told = on.locator('.toast, .light', { hasText: 'Marcada como hecha.' });
            await told.first().waitFor();
            const look = () => on.evaluate(() => [...document.querySelectorAll('.toast, .light')].map((el) => {
              const { left, width: wide, top, height: high } = el.querySelector('button').getBoundingClientRect();
              const text = el.firstElementChild.getBoundingClientRect();
              const free = (x, y) => el.contains(document.elementFromPoint(x, y));
              return [el.className, el.innerText.includes('Marcada como hecha.'), free(left + wide / 2, top + high / 2), free(text.left + 5, text.top + text.height / 2)].join();
            }));
            // Still there when everything has stopped moving.
            let before;
            await until(async () => {
              const now = (await look()).join(' ');
              const same = now === before && /^(toast|light),true,true,true$/.test(now);
              before = now;
              return same;
            }, `told where it can be read, ${width}x${height} ${end ? 'end' : 'top'}`).catch((error) => { error.message += `: ${before}`; throw error; });
          }
        }
      }
    }
    await other.close();
    await page.bringToFront();
  });

  await step('follows the pointer and blinks, but not with reduced motion or out of sight', async () => {
    const pupil = () => page.locator('.pupil').first().evaluate((el) => el.style.transform);
    const blinks = () => page.evaluate(() => new Promise((resolve) => {
      let count = 0;
      const watch = new MutationObserver(() => { count += 1; });
      watch.observe(document.querySelector('.her'), { attributes: true, attributeFilter: ['class'] });
      setTimeout(() => { watch.disconnect(); resolve(count); }, 6500);
    }));
    await start('hoy');
    await page.mouse.move(100, 100);
    await until(async () => (await pupil()) !== '', 'looks');
    const left = await pupil();
    await page.mouse.move(1270, 850);
    await until(async () => (await pupil()) !== left, 'follows');
    assert.ok(await blinks() > 0, 'blinks');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    const last = await pupil();
    await page.mouse.move(100, 100);
    assert.equal(await blinks(), 0, 'hidden');
    assert.equal(await pupil(), last);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await start('hoy');
    await page.mouse.move(1000, 100);
    assert.equal(await blinks(), 0, 'reduced');
    assert.equal(await pupil(), '');
    await cord().click();
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  });

  await step('in the real popup she peeks, answers, sleeps and leaves', async () => {
    await (await context.newPage()).goto('http://luna.example/');
    const tab = await context.newPage();
    await tab.goto('http://planetas.example/');
    await start('ajustes', { saved: [], today: 0, forgotten: [] });
    // Here everything is real: the popup asks the worker for the forgotten tabs.
    await worker.evaluate(async () => {
      const { state: s } = await chrome.storage.local.get('state');
      s.settings.staleDays = 0;
      await chrome.storage.local.set({ state: s });
    });
    await tab.bringToFront();
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'scan' }));
    await until(async () => (await state()).candidates.length > 0, 'forgotten tabs');
    let popup = await openPopup(context, worker);
    await popup.has('Toca un libro para dejarlo abierto.');
    const box = (selector) => popup.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()`);
    const [now, foot, pile, height] = [await box('.now'), await box('.foot'), await box('.book'), await popup.evaluate('innerHeight')];
    assert.ok(now.bottom < foot.top, 'the current tab is free');
    assert.ok(pile.bottom <= foot.top + 1 && height <= 600, `the first book is whole: ${pile.bottom} ${foot.top} ${height}`);
    assert.ok((await box('.touch')).bottom <= height, 'inside');
    await popup.click('Entendido');
    await popup.evaluate('document.querySelector(".touch").click()');
    await popup.has('¿Pierdo algo si cierro una?');
    await popup.click('Guardar sin cerrar');
    await popup.has('Guardada, sigue abierta: «Sobre planetas».');
    assert.equal(await popup.evaluate('document.querySelectorAll(".toast").length'), 0);
    await popup.click('Deshacer');
    await popup.has('Deshecho.');
    await popup.evaluate('document.querySelector(".touch").click()');
    await popup.has('Apagar la luz');
    await popup.click('Apagar la luz');
    await until(async () => (await hers()).asleep, 'asleep');
    await popup.close();
    popup = await openPopup(context, worker);
    await popup.has('Ver completa');
    assert.deepEqual(await popup.evaluate('[document.querySelector(".her").dataset.mood, document.querySelectorAll(".light").length]'), ['off', 0]);
    // Asleep, the message of the screen stays within reach.
    await popup.click('Hoy');
    await popup.click('Guardar sin cerrar');
    await until(async () => (await popup.evaluate('document.querySelectorAll(".toast").length')) === 1, 'message');
    const toast = await box('.toast');
    assert.ok(toast.top > now.bottom && toast.bottom <= height, `message at ${toast.top}, ${toast.bottom}`);
    // Undone, it does not come back when the popup opens again.
    await popup.click('Deshacer');
    await popup.has('Deshecho.');
    await setHers({ shown: false });
    await until(async () => (await popup.evaluate('document.querySelectorAll(".candela").length')) === 0, 'gone');
    await popup.close();
    // The tour does not fit here: it opens the whole view.
    await setHers({ shown: true, asleep: false, met: false });
    popup = await openPopup(context, worker);
    await popup.has('Hola, soy Candela, la lámpara.');
    await popup.click('Muéstrame');
    await says('hasta tres páginas cada mañana');
    await popup.gone();
  });

  if (process.argv.includes('--cost')) await cost();
  async function cost() {
    const measure = async (shown, moving) => {
      await start('hoy', { candela: { shown } });
      await pause(1500);
      const cdp = await context.newCDPSession(page);
      await cdp.send('Performance.enable');
      await cdp.send('HeapProfiler.collectGarbage');
      const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
      const before = await read();
      const began = Date.now();
      while (Date.now() - began < 8000) {
        if (moving) for (let n = 0; n < 60; n += 1) { await page.mouse.move(200 + n * 12, 300 + (n % 20) * 10); await pause(12); }
        else await pause(500);
      }
      const time = (Date.now() - began) / 1000;
      const after = await read();
      await cdp.detach();
      return { cpu: `${((after.TaskDuration - before.TaskDuration) / time * 100).toFixed(2)} %`, script: `${((after.ScriptDuration - before.ScriptDuration) / time * 100).toFixed(2)} %`, heap: `${(before.JSHeapUsedSize / 2 ** 20).toFixed(2)} MB`, nodes: before.Nodes };
    };
    for (const moving of [false, true]) for (const shown of [false, true]) console.log(moving ? 'pointer moving' : 'still', shown ? 'with her' : 'without', await measure(shown, moving));
  }
  console.log('all checks of Candela passed');
} finally {
  await context.close();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
