// Going from a book to its tab, in the real extension and a separate Chromium.
//   CHROMIUM=/path/to/binary node tests/visit.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, until } from './harness.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pestanas-'));
const DAY = 86_400_000;
const server = http.createServer((request, response) => {
  const name = request.headers.host.split('.')[0];
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><title>Sobre ${name}</title><meta name="description" content="Una página inventada."><main>Texto inventado.</main>`);
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

const context = await launch(path.join(temp, 'profile'), path.join(root, 'extension'), [
  `--host-resolver-rules=MAP *.example 127.0.0.1:${server.address().port}`]);
context.setDefaultTimeout(10_000);
const step = async (name, run) => {
  await run();
  console.log(`ok  ${name}`);
};
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const base = `chrome-extension://${new URL(worker.url()).host}/ui/dashboard.html`;
  await worker.evaluate(() => {
    const real = Date.now.bind(Date);
    globalThis.skip = 0;
    Date.now = () => real() + globalThis.skip;
    // Which windows were brought to the front, and how.
    globalThis.raised = [];
    const update = chrome.windows.update.bind(chrome.windows);
    chrome.windows.update = (id, change) => {
      globalThis.raised.push({ id, ...change });
      return update(id, change);
    };
  });
  const state = () => worker.evaluate(async () => (await chrome.storage.local.get('state')).state);
  const tabsOf = (name) => worker.evaluate((n) => chrome.tabs.query({ url: `http://${n}.example/*` }), name);
  const raised = () => worker.evaluate(() => globalThis.raised.at(-1));
  await until(() => context.pages().some((p) => p.url().startsWith(base)), 'dashboard');
  let page = context.pages().find((p) => p.url().startsWith(base));
  await until(async () => (await state())?.host.at, 'first check');

  const row = (name) => page.locator('.row, .stack li', { hasText: `Sobre ${name}` });
  const address = (name) => row(name).locator('.address');
  const jump = page.locator('.jump');
  const go = page.getByRole('button', { name: 'Ir a la pestaña' });
  const open = page.getByRole('button', { name: 'Abrir la página' });
  const ticks = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.row input')]
    .map((el) => [el.closest('.row').querySelector('.name').textContent, el.checked])));
  const arrived = (name) => until(async () => (await tabsOf(name)).some((t) => t.active && !t.discarded), `${name} on screen`);
  /** The owner comes back; what they visited is no longer forgotten. */
  const back = async (visited) => {
    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    if (visited) await until(async () => !(await row(visited).count()), `${visited} left the list`);
  };

  await step('makes a list of invented tabs', async () => {
    for (const name of ['aqui', 'otra', 'plegada', 'dormida', 'siesta', 'copia', 'copia', 'fugaz', 'teclas', 'memoria', 'fija', 'vuelta', 'cerrada']) {
      const tab = await context.newPage();
      await tab.goto(`http://${name}.example/${name === 'vuelta' ? '?session_id=SECRETO1234567890' : ''}`);
    }
    await page.bringToFront();
    await worker.evaluate(async () => {
      const id = async (name) => (await chrome.tabs.query({ url: `http://${name}.example/*` }))[0].id;
      for (const name of ['otra', 'plegada']) {
        const made = await chrome.windows.create({ url: `http://ventana-${name}.example/`, focused: false });
        await chrome.tabs.move(await id(name), { windowId: made.id, index: -1 });
      }
    });
    // One that sleeps before being read stays unknown.
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'scan' }));
    await until(() => worker.evaluate(async () => {
      const read = Object.values(await chrome.storage.local.get()).filter((v) => v?.page);
      const { seen } = await chrome.storage.session.get('seen');
      const tabs = await chrome.tabs.query({ url: ['http://dormida.example/*', 'http://siesta.example/*'] });
      return tabs.every((t) => read.some((r) => r.page.title === t.title && r.at >= Math.max(t.lastAccessed, seen[t.id] ?? 0)));
    }), 'read');
    await worker.evaluate(async (time) => {
      globalThis.skip = time;
      for (const name of ['dormida', 'siesta']) await chrome.tabs.discard((await chrome.tabs.query({ url: `http://${name}.example/*` }))[0].id);
    }, 4 * DAY);
    await page.goto(`${base}#cerrar`);
    await page.getByRole('button', { name: 'Buscar ahora' }).click();
    await until(async () => (await state()).candidates.length === 12, 'list');
    await row('fija').locator('input').click();
    await until(async () => (await state()).candidates.filter((c) => c.keep).length === 1, 'kept');
  });

  await step('touching the address only shows the action, one at a time', async () => {
    const before = await ticks();
    const open = (await tabsOf('*')).length;
    await address('aqui').click();
    await go.waitFor();
    assert.equal(await row('aqui').locator('.jump').count(), 1, 'on that very book');
    await address('otra').click();
    await row('otra').locator('.jump').waitFor();
    assert.equal(await jump.count(), 1);
    await page.keyboard.press('Escape');
    assert.equal(await jump.count(), 0);
    await address('aqui').click();
    await go.waitFor();
    await page.locator('h1').click();
    assert.equal(await jump.count(), 0, 'touching outside');
    await address('aqui').dblclick();
    await go.waitFor();
    assert.equal(await page.evaluate(() => document.visibilityState), 'visible', 'a double click does not jump');
    await page.keyboard.press('Escape');
    assert.deepEqual(await ticks(), before);
    assert.equal((await tabsOf('*')).length, open);
    assert.equal(await page.locator('button button, label button, a button').count(), 0);
    // The rest of the book still ticks it, also over what is written on its right.
    await row('aqui').locator('.aside').click({ force: true });
    await until(async () => (await ticks())['Sobre aqui'] === false, 'unticked');
    await row('aqui').locator('.face').click();
    await until(async () => (await ticks())['Sobre aqui'] === true, 'ticked');
    await until(async () => (await state()).candidates.filter((c) => c.keep).length === 1, 'stored');
  });

  await step('same window: goes there, and coming back it left the list and the ticks stay', async () => {
    const before = await ticks();
    await address('aqui').click();
    await go.click();
    await arrived('aqui');
    await back();
    await until(async () => !(await row('aqui').count()), 'gone from the list');
    delete before['Sobre aqui'];
    assert.deepEqual(await ticks(), before);
    assert.equal(before['Sobre fija'], false);
    assert.equal(await jump.count(), 0);
  });

  await step('asleep: it wakes up, even though its id changed', async () => {
    assert.equal((await tabsOf('dormida'))[0].discarded, true);
    await address('dormida').click();
    await go.click();
    await arrived('dormida');
    await back('dormida');
  });

  await step('another window is brought to the front, minimised or not', async () => {
    const [{ windowId }] = await tabsOf('otra');
    await address('otra').click();
    await go.click();
    await arrived('otra');
    await until(async () => (await raised())?.id === windowId, 'raised');
    assert.equal((await raised()).focused, true);
    await back('otra');
    const [folded] = await tabsOf('plegada');
    await worker.evaluate((id) => chrome.windows.update(id, { state: 'minimized' }), folded.windowId);
    await until(() => worker.evaluate(async (id) => (await chrome.windows.get(id)).state === 'minimized', folded.windowId), 'minimised');
    await address('plegada').click();
    await go.click();
    await arrived('plegada');
    await until(() => worker.evaluate(async (id) => (await chrome.windows.get(id)).state === 'normal', folded.windowId), 'restored');
    await back('plegada');
  });

  await step('asleep behind other windows: it is loaded all the same', async () => {
    assert.equal((await tabsOf('siesta'))[0].discarded, true);
    await address('siesta').click();
    await go.click();
    await arrived('siesta');
    await back('siesta');
  });

  await step('several copies: the one used last', async () => {
    const copies = await tabsOf('copia');
    // The first one was seen later than the second.
    await worker.evaluate(async (id) => {
      const { seen } = await chrome.storage.session.get('seen');
      seen[id] = Date.now() - 3.5 * 86_400_000;
      await chrome.storage.session.set({ seen });
    }, copies[0].id);
    await address('copia').click();
    await go.click();
    await arrived('copia');
    assert.deepEqual((await tabsOf('copia')).map((t) => t.active), [true, false]);
    // The other copy is still forgotten, by the rule for each tab.
    await back();
    await until(async () => (await state()).candidates.find((c) => c.title === 'Sobre copia')?.tabIds.length === 1, 'one copy left');
  });

  await step('closed between showing and touching: says so and offers to open it', async () => {
    await address('fugaz').click();
    await go.waitFor();
    await worker.evaluate(async () => chrome.tabs.remove((await chrome.tabs.query({ url: 'http://fugaz.example/*' }))[0].id));
    await go.click();
    await page.getByText('Esa pestaña ya no está abierta.').waitFor();
    assert.equal(await go.count(), 0);
    await open.click();
    await arrived('fugaz');
    assert.equal((await tabsOf('fugaz')).length, 1);
    await back();
    await until(async () => !(await row('fugaz').count()), 'no longer forgotten');
  });

  await step('closed before touching: only offers to open it', async () => {
    await worker.evaluate(async () => chrome.tabs.remove((await chrome.tabs.query({ url: 'http://cerrada.example/*' }))[0].id));
    await address('cerrada').click();
    await open.waitFor();
    assert.equal(await go.count(), 0);
    await page.keyboard.press('Escape');
    assert.equal((await tabsOf('cerrada')).length, 0);
  });

  await step('keyboard only', async () => {
    await row('teclas').locator('input').focus();
    await page.keyboard.press('Tab');
    assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^teclas\.example, dirección de Sobre teclas$/);
    await page.keyboard.press('Enter');
    await go.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-expanded')), 'true');
    assert.equal(await row('teclas').getByRole('status').textContent(), 'Su pestaña está abierta.');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Ir a la pestaña');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'address', 'focus returns');
    await page.keyboard.press('Space');
    await go.waitFor();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await arrived('teclas');
    await back('teclas');
  });

  await step('Memoria: the same, and what was left awake stays so', async () => {
    await page.goto('about:blank');
    await page.goto(`${base}#memoria`);
    await row('memoria').waitFor();
    await row('fija').locator('input').uncheck();
    await address('memoria').click();
    await go.click();
    await arrived('memoria');
    await back();
    await until(async () => !(await row('memoria').count()), 'gone');
    assert.equal((await ticks())['Sobre fija'], false);
    assert.equal((await ticks())['Sobre vuelta'], true);
  });

  const popup = async (view, name) => {
    const small = await context.newPage();
    await small.setViewportSize({ width: 420, height: 580 });
    await small.goto(`${base}?popup#${view}`);
    page = small;
    await small.locator('.row, .stack li', { hasText: `Sobre ${name}` }).locator('.address').click();
    return small;
  };
  await step('popup, with the address of a page that carried an access code', async () => {
    const full = page;
    const small = await popup('cerrar', 'vuelta');
    // The code was renewed meanwhile: the page is still the same.
    await worker.evaluate(async () => chrome.tabs.update((await chrome.tabs.query({ url: 'http://vuelta.example/*' }))[0].id, { url: 'http://vuelta.example/?session_id=OTRO1234567890123' }));
    await until(async () => (await tabsOf('vuelta'))[0].url.includes('OTRO') && (await tabsOf('vuelta'))[0].status === 'complete', 'renewed');
    await small.getByRole('button', { name: 'Ir a la pestaña' }).click();
    await arrived('vuelta');
    await until(() => small.isClosed(), 'the popup closes');
    page = full;
    await back();
  });

  await step('Guardadas and Hoy: opens the saved page, then goes to its tab', async () => {
    // From here on the page and the worker must agree on what day it is.
    await page.addInitScript((time) => {
      const real = Date.now.bind(Date);
      Date.now = () => real() + time;
    }, 4 * DAY);
    await page.goto('about:blank');
    await page.goto(`${base}#cerrar`);
    await row('fija').locator('input').waitFor();
    await page.locator('.row input').first().focus();
    if (!(await ticks())['Sobre fija']) await row('fija').locator('input').click();
    await page.getByRole('button', { name: /^Guardar y cerrar/ }).click();
    await until(async () => !(await tabsOf('fija')).length, 'closed');
    await page.goto('about:blank');
    await page.goto(`${base}#guardadas`);
    await address('fija').click();
    await open.waitFor();
    assert.equal(await go.count(), 0);
    const saved = async () => Object.values((await state()).items).find((i) => i.title === 'Sobre fija');
    const { touchedAt } = await saved();
    await open.click();
    await arrived('fija');
    assert.ok((await saved()).touchedAt > touchedAt, 'counted as opened');
    await back();
    await address('fija').click();
    await go.click();
    await arrived('fija');
    assert.equal((await tabsOf('fija')).length, 1, 'no second copy');
    await back();
    await row('fija').locator('.face').focus();
    await page.keyboard.press('h');
    await page.getByText('Ya está en Hoy.').waitFor();
    await page.keyboard.press('1');
    await page.getByRole('tab', { name: 'Sobre fija' }).waitFor();
    // From the book and from the text above.
    for (const place of ['.stack', '.say']) {
      await page.locator(`${place} .address`).click();
      await page.locator(place).getByRole('button', { name: 'Ir a la pestaña' }).click();
      await arrived('fija');
      await back();
    }
    assert.equal((await saved()).done, false);
  });
  console.log('all visit checks passed');
} finally {
  await context.close();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
