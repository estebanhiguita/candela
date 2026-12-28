// Saving a tab by hand, from the menu of the tab and from the real popup, in a
// separate Chromium. The menu itself is native and no test can open it, so its
// handler gets what Chrome would send: the tab that was clicked.
//   CHROMIUM=/path/to/binary node tests/save.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, openPopup, until } from './harness.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pestanas-'));
const BODY = {
  escribe: '<textarea></textarea>',
  pregunta: '<button>Seguir</button><script>onbeforeunload = (e) => e.preventDefault()</script>',
  tarde: '<script>addEventListener("click", () => {})</script>',
};
const server = http.createServer((request, response) => {
  const name = request.headers.host.split('.')[0];
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.write(`<!doctype html><title>Sobre ${name}</title><meta name="description" content="Una página inventada."><main>Texto inventado.${BODY[name] ?? ''}</main>`);
  // One that never finishes loading.
  if (name !== 'lenta') response.end();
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
  const state = () => worker.evaluate(async () => (await chrome.storage.local.get('state')).state);
  const saved = async (name) => Object.values((await state()).items).filter((i) => i.title === `Sobre ${name}`);
  const tabsOf = (name) => worker.evaluate((n) => chrome.tabs.query({ url: `http://${n}.example/*` }), name);
  const news = () => worker.evaluate(async () => (await chrome.storage.session.get('saved')).saved);
  const badge = () => worker.evaluate(async () => [await chrome.action.getBadgeText({}), await chrome.action.getTitle({})]);
  const visit = async (name, query = '') => {
    const tab = await context.newPage();
    await tab.goto(`http://${name}.example/${query}`, { waitUntil: name === 'lenta' ? 'commit' : 'load' });
    return tab;
  };
  /** What Chrome does when an item of the menu of a tab is clicked. Waits for the answer. */
  const menu = async (item, name, { unseen = false } = {}) => {
    const before = (await news())?.at;
    if (before && !unseen) await worker.evaluate(async () => chrome.storage.session.set({ saved: { ...(await chrome.storage.session.get('saved')).saved, seen: true } }));
    await worker.evaluate(async ([menuItemId, n]) => {
      const [tab] = await chrome.tabs.query(n.includes(':') ? { active: true, lastFocusedWindow: true } : { url: `http://${n}.example/*` });
      chrome.contextMenus.onClicked.dispatch({ menuItemId, editable: false }, tab);
    }, [item, name]);
    await until(async () => (await news()) && (await news()).at !== before, `answer about ${name}`);
    // The icon tells it right after.
    const answer = await news();
    if (!answer.seen) await until(async () => (await news()).seen || ['✓', '!'].includes((await badge())[0]), 'sign on the icon');
    return answer;
  };
  await until(() => context.pages().some((p) => p.url().startsWith(base)), 'dashboard');
  const page = context.pages().find((p) => p.url().startsWith(base));
  await until(async () => (await state())?.host.at, 'first check');
  // Playwright makes every tab believe that it is on screen.
  await page.addInitScript(() => {
    globalThis.behind = true;
    Object.defineProperty(document, 'visibilityState', { get: () => (globalThis.behind ? 'hidden' : 'visible') });
  });
  await page.reload();
  // Which tabs were looked into.
  await worker.evaluate(() => {
    globalThis.read = [];
    const run = chrome.scripting.executeScript.bind(chrome.scripting);
    chrome.scripting.executeScript = (order) => {
      globalThis.read.push(order.target.tabId);
      return run(order);
    };
  });

  await step('both items exist in the menu of the tabs', async () => {
    assert.deepEqual(await worker.evaluate(() => Promise.all(['save-close', 'save'].map((id) => chrome.contextMenus.update(id, { contexts: ['tab'] }).then(() => 'found')))), ['found', 'found']);
    assert.equal(await worker.evaluate(() => chrome.contextMenus.update('otra', {}).then(() => 'found', () => 'missing')), 'missing');
  });

  await step('a tab in the background: that one, not the one on screen', async () => {
    await visit('antes');
    await visit('fondo', '?session_id=SECRETO1234567890');
    const front = await visit('frente');
    await page.goto(`${base}#guardadas`);
    await front.bringToFront();
    const [{ index }] = await tabsOf('fondo');
    const answer = await menu('save-close', 'fondo');
    assert.deepEqual([answer.text, answer.trouble], ['Guardada y cerrada: «Sobre fondo».', false]);
    assert.equal((await tabsOf('fondo')).length, 0);
    assert.equal((await tabsOf('frente'))[0].active, true);
    assert.deepEqual(await badge(), ['✓', 'Pestañas: Guardada y cerrada: «Sobre fondo».']);
    assert.equal((await saved('fondo'))[0].summary, 'Una página inventada.');
    assert.ok(!JSON.stringify(await worker.evaluate(() => chrome.storage.local.get())).includes('SECRETO'));
    // At once in the window that was already open.
    await page.locator('.row', { hasText: 'Sobre fondo' }).waitFor();
    // The real popup offers to take it back.
    const popup = await openPopup(context, worker);
    await popup.has('Guardada y cerrada: «Sobre fondo».');
    await popup.click('Deshacer');
    await popup.has('1 pestaña abierta otra vez.');
    await popup.close();
    await until(async () => (await tabsOf('fondo'))[0]?.status === 'complete', 'back');
    const [back] = await tabsOf('fondo');
    assert.deepEqual([back.index, back.active, back.url.includes('SECRETO')], [index, false, true]);
    assert.equal((await saved('fondo')).length, 0);
    await until(async () => (await badge())[0] !== '✓', 'no sign left');
  });

  await step('several selected tabs, each one with its own result', async () => {
    const typed = await visit('escribe');
    await typed.locator('textarea').fill('UN BORRADOR SECRETO');
    await visit('uno');
    await visit('dos');
    const other = await visit('chrome');
    await other.goto('chrome://version/');
    await worker.evaluate(async () => {
      const all = await chrome.tabs.query({ currentWindow: true });
      const chosen = all.filter((t) => t.id === all.at(-1).id || /\/\/(escribe|uno|dos)\./.test(t.url)).map((t) => t.index);
      await chrome.tabs.highlight({ tabs: chosen });
    });
    const { text, trouble } = await menu('save-close', 'uno');
    assert.equal(text, '2 guardadas y cerradas. 1 guardada, sigue abierta: tiene algo escrito sin enviar. 1 no se puede guardar: es de Chrome, un archivo o de esta extensión.');
    assert.equal(trouble, true);
    assert.equal((await badge())[0], '!');
    assert.deepEqual((await Promise.all(['uno', 'dos', 'escribe', 'fondo'].map(tabsOf))).map((t) => t.length), [0, 0, 1, 1]);
    assert.equal(await typed.locator('textarea').inputValue(), 'UN BORRADOR SECRETO');
    assert.ok(!JSON.stringify(await worker.evaluate(() => chrome.storage.local.get())).includes('BORRADOR'));
    // One token takes everything back.
    await worker.evaluate(() => chrome.tabs.query({ url: 'http://frente.example/*' }).then(([t]) => chrome.tabs.highlight({ tabs: [t.index] })));
    const popup = await openPopup(context, worker);
    await popup.has('2 guardadas y cerradas.');
    await until(async () => (await badge())[0] !== '!', 'seen');
    await popup.click('Deshacer');
    await popup.has('2 pestañas abiertas otra vez.');
    await popup.close();
    assert.equal(Object.keys((await state()).items).length, 0);
    await other.close();
  });

  await step('several side by side come back in their order', async () => {
    for (const name of ['aa', 'bb', 'cc', 'dd']) await visit(name);
    const strip = () => worker.evaluate(async () => (await chrome.tabs.query({ currentWindow: true }))
      .map((t) => `${(t.url || t.pendingUrl || '').slice(7, 9)}${t.active ? '*' : ''}`).slice(-4).join(' '));
    await worker.evaluate(async () => {
      const at = async (n) => (await chrome.tabs.query({ url: `http://${n}.example/*` }))[0].index;
      await chrome.tabs.highlight({ tabs: [await at('aa'), await at('bb'), await at('cc')] });
    });
    assert.equal(await strip(), 'aa* bb cc dd');
    const { text, token } = await menu('save-close', 'bb');
    assert.equal(text, '3 guardadas y cerradas.');
    await page.evaluate((t) => chrome.runtime.sendMessage({ type: 'undo', token: t }), token);
    assert.equal(await strip(), 'aa* bb cc dd');
  });

  await step('one that is not selected: only that one', async () => {
    await worker.evaluate(async () => {
      const at = async (n) => (await chrome.tabs.query({ url: `http://${n}.example/*` }))[0].index;
      await chrome.tabs.highlight({ tabs: [await at('frente'), await at('antes')] });
    });
    await until(async () => (await tabsOf('uno'))[0]?.status === 'complete', 'loaded');
    assert.equal((await menu('save', 'uno')).text, 'Guardada, sigue abierta: «Sobre uno».');
    assert.equal((await tabsOf('uno')).length, 1);
    assert.deepEqual(Object.values((await state()).items).map((i) => i.title), ['Sobre uno']);
  });

  await step('active and pinned, and undo leaves it as it was', async () => {
    const pinned = await visit('fija');
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'http://fija.example/*' });
      await chrome.tabs.update(tab.id, { pinned: true });
    });
    const [before] = await tabsOf('fija');
    const { token, text } = await menu('save-close', 'fija');
    assert.equal(text, 'Guardada y cerrada: «Sobre fija».');
    assert.ok(pinned.isClosed());
    await page.evaluate((t) => chrome.runtime.sendMessage({ type: 'undo', token: t }), token);
    await until(async () => (await tabsOf('fija')).length === 1, 'back');
    const [{ index, active, pinned: still }] = await tabsOf('fija');
    assert.deepEqual([index, active, still], [before.index, true, true]);
  });

  await step('in a group: undo puts it back inside', async () => {
    await visit('grupo');
    const [{ id, groupId }] = await worker.evaluate(async () => {
      const ids = (await chrome.tabs.query({ url: ['http://grupo.example/*', 'http://dos.example/*'] })).map((t) => t.id);
      await chrome.tabs.group({ tabIds: ids });
      return chrome.tabs.query({ url: 'http://grupo.example/*' });
    });
    const { token, text } = await menu('save-close', 'grupo');
    assert.equal(text, 'Guardada y cerrada: «Sobre grupo».');
    await page.evaluate((t) => chrome.runtime.sendMessage({ type: 'undo', token: t }), token);
    await until(async () => (await tabsOf('grupo'))[0]?.groupId === groupId, 'in its group');
    assert.notEqual((await tabsOf('grupo'))[0].id, id);
  });

  await step('half-written text and what cannot be checked stay open', async () => {
    assert.match((await menu('save-close', 'escribe')).text, /^Guardada: «Sobre escribe»\. Sigue abierta porque tiene algo escrito sin enviar\.$/);
    assert.equal((await saved('escribe'))[0].summary, 'Una página inventada.');
    await visit('lenta');
    assert.match((await menu('save-close', 'lenta')).text, /Sigue abierta porque no se pudo comprobar si tiene algo escrito\.$/);
    assert.deepEqual([(await tabsOf('escribe')).length, (await tabsOf('lenta')).length], [1, 1]);
    // Written after the page was read, just before closing.
    const late = await visit('tarde');
    await worker.evaluate(() => {
      const set = chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set = async (values) => {
        chrome.storage.local.set = set;
        const [tab] = await chrome.tabs.query({ url: 'http://tarde.example/*' });
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => { document.body.append(Object.assign(document.createElement('textarea'), { value: 'recién escrito' })); } });
        return set(values);
      };
    });
    assert.match((await menu('save-close', 'tarde')).text, /Sigue abierta porque tiene algo escrito/);
    assert.equal(await late.locator('textarea').inputValue(), 'recién escrito');
  });

  await step('a page that asks before closing', async () => {
    const asks = await visit('pregunta');
    await asks.getByRole('button').click();
    let question;
    asks.on('dialog', (dialog) => { question = dialog; });
    assert.match((await menu('save-close', 'pregunta')).text, /Sigue abierta porque la página pide confirmar/);
    await question.dismiss();
    assert.equal((await tabsOf('pregunta')).length, 1);
    const popup = await openPopup(context, worker);
    await popup.has('la página pide confirmar');
    await popup.click('Deshacer');
    await popup.has('Sigue guardada una, porque su página todavía puede cerrarse.');
    await popup.close();
    await asks.close();
  });

  await step('a private site is never read, and says so', async () => {
    await visit('mail', '?q=1&access_token=SECRETO1234567890');
    const [{ id }] = await tabsOf('mail');
    const popup = await openPopup(context, worker);
    await popup.has('Es un sitio privado: solo se guardan el título y la dirección, y sigue abierta.');
    assert.equal((await popup.text()).includes('Guardar y cerrar\n'), false);
    await popup.click('Guardar sin cerrar');
    await popup.has('Guardada, sigue abierta: «Sobre mail». Solo el título y la dirección, porque es un sitio privado.');
    await popup.close();
    assert.match((await menu('save-close', 'mail')).text, /Sigue abierta porque ahí no se mira si escribiste algo\.$/);
    const [item] = await saved('mail');
    assert.deepEqual([item.url, item.summary, item.text, item.noSummary], ['http://mail.example/?q=1', '', '', true]);
    assert.ok(!(await worker.evaluate(() => globalThis.read)).includes(id));
    assert.equal((await tabsOf('mail')).length, 1);
  });

  await step('a page that cannot be saved says so instead of offering it', async () => {
    const internal = await context.newPage();
    await internal.goto('chrome://version/');
    const count = Object.keys((await state()).items).length;
    const popup = await openPopup(context, worker);
    await popup.has('Esta pestaña no se puede guardar');
    assert.equal((await popup.text()).includes('Guardar sin cerrar'), false);
    await popup.close();
    const { text, trouble } = await menu('save-close', 'chrome://');
    assert.deepEqual([text, trouble], ['Las páginas de Chrome, los archivos y esta extensión no se pueden guardar.', true]);
    assert.equal(internal.isClosed(), false);
    assert.equal(Object.keys((await state()).items).length, count);
    await internal.close();
  });

  await step('a page already saved: one entry, which keeps its day', async () => {
    const [item] = await saved('uno');
    const act = (action) => page.evaluate((message) => chrome.runtime.sendMessage(message), { type: 'act', id: item.id, action });
    await act('snooze');
    const [{ snoozeUntil }] = await saved('uno');
    assert.equal((await menu('save', 'uno')).text, 'Ya estaba guardada y se actualizó, sigue abierta: «Sobre uno».');
    assert.deepEqual((await saved('uno')).map((i) => [i.id, i.snoozeUntil]), [[item.id, snoozeUntil]]);
    await act('done');
    const { text, token } = await menu('save-close', 'uno');
    assert.equal(text, 'Volvió a pendientes. Se cerró «Sobre uno».');
    assert.deepEqual((await saved('uno')).map((i) => i.done), [false]);
    await page.evaluate((t) => chrome.runtime.sendMessage({ type: 'undo', token: t }), token);
    assert.deepEqual((await saved('uno')).map((i) => i.done), [true], 'undo returns it to what it was');
    await until(async () => (await tabsOf('uno')).length === 1, 'back');
  });

  await step('if it cannot be saved, it stays open and it is told', async () => {
    await visit('falla');
    await worker.evaluate(() => {
      globalThis.realSet = chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set = () => Promise.reject(new Error('full'));
    });
    const { text } = await menu('save-close', 'falla');
    await worker.evaluate(() => { chrome.storage.local.set = globalThis.realSet; });
    assert.equal(text, 'No se pudo guardar «Sobre falla». Sigue abierta; inténtalo de nuevo.');
    assert.deepEqual([(await tabsOf('falla')).length, (await saved('falla')).length, (await badge())[0]], [1, 0, '!']);
    // Not hidden behind what goes well later.
    assert.match((await menu('save', 'dos', { unseen: true })).text, /«Sobre dos»\. Antes: No se pudo guardar «Sobre falla»/);
    assert.equal((await badge())[0], '!');
    await page.bringToFront();
    await page.evaluate(() => { globalThis.behind = false; dispatchEvent(new Event('focus')); });
    await page.locator('.toast', { hasText: 'No se pudo guardar «Sobre falla»' }).waitFor();
    await until(async () => (await badge())[0] !== '!', 'seen');
  });

  await step('the last tab of a window leaves a new one', async () => {
    const windowId = await worker.evaluate(async () => (await chrome.windows.create({ url: 'http://sola.example/' })).id);
    await until(async () => (await tabsOf('sola'))[0]?.status === 'complete', 'loaded');
    const { text, token } = await menu('save-close', 'sola');
    assert.equal(text, 'Guardada y cerrada: «Sobre sola».');
    const inside = () => worker.evaluate((id) => chrome.tabs.query({ windowId: id }), windowId);
    assert.equal((await inside()).length, 1);
    await page.evaluate((t) => chrome.runtime.sendMessage({ type: 'undo', token: t }), token);
    await until(async () => (await tabsOf('sola'))[0]?.windowId === windowId, 'back in its window');
    const [{ index, active }] = await tabsOf('sola');
    assert.deepEqual([index, active], [0, true]);
    // Every tab of a window at once.
    await worker.evaluate((id) => chrome.tabs.highlight({ windowId: id, tabs: [0, 1] }), windowId);
    await menu('save-close', 'sola');
    assert.ok((await inside()).length >= 1);
    await worker.evaluate((id) => chrome.windows.remove(id), windowId);
  });

  await step('popup, keyboard only: saves, closes and takes it back', async () => {
    const tab = await visit('teclas');
    let popup = await openPopup(context, worker);
    await popup.has('Sobre teclas');
    await popup.press('Tab');
    assert.equal(await popup.evaluate('document.activeElement.textContent'), 'Guardar y cerrar');
    assert.equal(await popup.evaluate('document.activeElement.getBoundingClientRect().bottom < 160'), true, 'without scrolling');
    await popup.press('Tab');
    assert.equal(await popup.evaluate('document.activeElement.textContent'), 'Guardar sin cerrar');
    await popup.press('Enter');
    await popup.has('Guardada, sigue abierta: «Sobre teclas».');
    await popup.has('Ya la tienes guardada');
    await popup.close();
    popup = await openPopup(context, worker);
    await popup.has('Sobre teclas');
    await popup.press('Tab');
    await popup.press('Enter');
    await until(() => tab.isClosed(), 'closed');
    // Chrome closes the popup when the tab on screen changes.
    await popup.gone();
    assert.equal((await badge())[0], '✓');
    popup = await openPopup(context, worker);
    await popup.has('Se cerró «Sobre teclas».');
    await popup.press('z', 'KeyZ', 90);
    await until(async () => (await tabsOf('teclas'))[0]?.active, 'back on screen');
    await until(async () => (await saved('teclas')).length === 1, 'the first save stays');
    await popup.close().catch(() => {});
  });

  await step('leaves the list of forgotten pages, and waits for its summary', async () => {
    await page.bringToFront();
    const key = await page.evaluate(() => chrome.storage.local.get('state').then(({ state: s }) => { s.settings.staleDays = 0; return chrome.storage.local.set({ state: s }); }));
    assert.equal(key, undefined);
    await until(async () => (await tabsOf('antes'))[0]?.status === 'complete', 'loaded');
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'scan' }));
    await until(async () => (await state()).candidates.some((c) => c.title === 'Sobre antes'), 'forgotten');
    // As if Chrome could summarize, with nobody there to do it yet.
    await worker.evaluate(() => chrome.storage.local.set({ summaries: true }));
    await menu('save-close', 'antes');
    assert.equal((await state()).candidates.some((c) => c.title === 'Sobre antes'), false);
    const [item] = await saved('antes');
    assert.deepEqual([item.ai, item.text.includes('Texto inventado')], ['pending', true]);
    // The page learns again that it cannot, and stops waiting.
    await page.reload();
    await until(async () => (await worker.evaluate(() => chrome.storage.local.get('summaries'))).summaries === false, 'learned');
  });
  console.log('all save checks passed');
} finally {
  await context.close();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
