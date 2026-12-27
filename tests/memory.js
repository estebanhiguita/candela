// The memory optimizer in the real extension. The Mac is never put under
// pressure: a stand-in for the local program answers with invented readings.
//   CHROMIUM=/path/to/binary node tests/memory.js
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, until } from './harness.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pestanas-'));
const profile = path.join(temp, 'profile');
const hosts = path.join(profile, 'NativeMessagingHosts');
const registration = path.join(hosts, 'dev.pestanas.notes.json');
const script = path.join(temp, 'readings.json');
const HOUR = 3_600_000;
const GB = 2 ** 30;

/** One second of a low note. Too faint to be heard. */
function tone() {
  const data = Buffer.alloc(44 + 16000);
  data.write('RIFF', 0); data.writeUInt32LE(36 + 16000, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(16000, 40);
  for (let n = 0; n < 8000; n += 1) data.writeInt16LE(Math.round(60 * Math.sin(n / 3)), 44 + n * 2);
  return data.toString('base64');
}

const PLAIN = ['faros', 'riego', 'trenes', 'panes', 'mapas', 'cielo', 'bicis', 'libros'];
const BODY = {
  borrador: '<textarea></textarea>', editor: '<div contenteditable></div>', clave: '<form><input type="password"></form>',
  sonido: `<button onclick="a.play()">Sonar</button><audio id="a" loop src="data:audio/wav;base64,${tone()}"></audio>`,
};
const server = http.createServer((request, response) => {
  const name = request.headers.host.split('.')[0];
  response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html><title>Sobre ${name}</title><meta name="description" content="Una página inventada."><main>${BODY[name] ?? 'Texto inventado.'}</main>`);
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

/** Answers the memory requests with these levels, in order; the last one stays. */
const say = (...levels) => fs.writeFileSync(script, JSON.stringify(levels.map((entry) => (typeof entry === 'number'
  ? { level: entry, swap: 0, available: (entry === 1 ? 12 : entry === 2 ? 5 : 2) * GB, total: 36 * GB } : entry))));
function fakeProgram() {
  const program = path.join(temp, 'program');
  fs.writeFileSync(program, `#!/usr/bin/python3 -I
import json, struct, sys
size = struct.unpack("=I", sys.stdin.buffer.read(4))[0]
request = json.loads(sys.stdin.buffer.read(size))
reply = {"ok": True, "results": []}
if request["type"] == "memory":
    with open(${JSON.stringify(script)}) as f: readings = json.load(f)
    if len(readings) > 1:
        with open(${JSON.stringify(script)}, "w") as f: json.dump(readings[1:], f)
    reply = readings[0] if "error" in readings[0] else {"ok": True, "memory": readings[0]}
data = json.dumps(reply).encode()
sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
`, { mode: 0o755 });
  fs.mkdirSync(hosts, { recursive: true });
  const { key } = JSON.parse(fs.readFileSync(path.join(root, 'extension', 'manifest.json'), 'utf8'));
  assert.ok(key);
  fs.writeFileSync(registration, JSON.stringify({
    name: 'dev.pestanas.notes', description: 'x', path: program, type: 'stdio', allowed_origins: [`chrome-extension://${id}/`] }));
}

let id;
const secure = ['llamada', 'avisos'].map((name) => `http://${name}.example`);
const context = await launch(profile, path.join(root, 'extension'), [
  `--host-resolver-rules=MAP *.example 127.0.0.1:${server.address().port}`,
  `--unsafely-treat-insecure-origin-as-secure=${secure.join()}`]);
context.setDefaultTimeout(15_000);
const step = async (name, run) => {
  await run();
  console.log(`ok  ${name}`);
};
try {
  await context.grantPermissions(['microphone'], { origin: secure[0] });
  await context.grantPermissions(['notifications'], { origin: secure[1] });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  id = new URL(worker.url()).host;
  await worker.evaluate(() => {
    const real = Date.now.bind(Date);
    globalThis.skip = 0;
    Date.now = () => real() + globalThis.skip;
  });
  /** Moves the clock of the extension. Readings asked at once count as one. */
  const later = (ms) => worker.evaluate((time) => { globalThis.skip += time; }, ms);
  const memory = () => worker.evaluate(async () => (await chrome.storage.session.get('memory')).memory);
  const state = () => worker.evaluate(async () => (await chrome.storage.local.get('state')).state);
  const badge = () => worker.evaluate(() => chrome.action.getBadgeText({}));
  const asleep = () => worker.evaluate(async () => (await chrome.tabs.query({ discarded: true })).map((t) => new URL(t.url || t.pendingUrl).host.split('.')[0]).sort());
  const opened = () => worker.evaluate(async () => (await chrome.tabs.query({ url: 'http://*.example/*' })).map((t) => new URL(t.url || t.pendingUrl).host.split('.')[0]).sort());
  const alarm = () => worker.evaluate(async () => (await chrome.alarms.get('memory'))?.periodInMinutes);
  await until(() => context.pages().some((p) => p.url().includes(id)), 'dashboard');
  const page = context.pages().find((p) => p.url().includes(id));
  await until(async () => (await state())?.host.at, 'first check');
  /** A look, as the alarm would do it. */
  const look = () => page.evaluate(() => chrome.runtime.sendMessage({ type: 'memory' }));
  const view = async (name) => {
    await page.goto('about:blank');
    await page.goto(`chrome-extension://${id}/ui/dashboard.html${name}`);
    await page.waitForSelector('main');
  };
  const notice = page.getByRole('region', { name: 'Memoria del Mac' });
  const report = page.getByRole('region', { name: 'Pestañas dormidas' });
  const press = (name) => page.getByRole('button', { name }).click();
  /** Loads them again, as the owner does by opening them. */
  const wake = async () => {
    await worker.evaluate(async () => Promise.all((await chrome.tabs.query({ discarded: true })).map((t) => chrome.tabs.reload(t.id))));
    await until(() => worker.evaluate(async () => (await chrome.tabs.query({ url: 'http://*.example/*' })).every((t) => t.status === 'complete')), 'awake');
  };

  await step('without the program it says so and does not keep asking', async () => {
    await view('#memoria');
    await page.getByRole('heading', { name: 'Falta el programa local' }).waitFor();
    assert.equal(await alarm(), undefined);
    assert.equal(await badge(), '');
  });

  await step('with the program of version 1.3 it asks to update it', async () => {
    fakeProgram();
    say({ ok: false, error: 'bad_request' });
    await press('Revisar otra vez');
    await page.getByRole('heading', { name: 'El programa local es de una versión anterior' }).waitFor();
    await page.getByText('install.command').waitFor();
    assert.equal(await alarm(), undefined);
  });

  const made = {};
  /** Keeps one tab as used a moment ago. */
  const visit = async () => {
    await made.reciente.bringToFront();
    await page.bringToFront();
    await page.waitForTimeout(500);
  };
  await step('opens invented tabs', async () => {
    for (const name of [...PLAIN, 'borrador', 'editor', 'clave', 'sonido', 'fijada', 'protegida', 'mail', 'llamada', 'avisos', 'reciente']) {
      made[name] = await context.newPage();
      await made[name].goto(`http://${name}.example/`);
      if (['borrador', 'editor', 'clave'].includes(name)) {
        await made[name].locator('textarea, input, [contenteditable]').click();
        await made[name].keyboard.type('sin terminar');
      }
      if (name === 'sonido') await made[name].getByRole('button').click();
    }
    await page.bringToFront();
    await worker.evaluate(async () => {
      const find = async (name) => (await chrome.tabs.query({ url: `http://${name}.example/*` }))[0].id;
      await chrome.tabs.update(await find('fijada'), { pinned: true });
      await chrome.tabs.update(await find('protegida'), { autoDiscardable: false });
      // Seen in another window.
      await chrome.windows.create({ url: 'http://visible.example/', focused: false });
    });
    await until(() => worker.evaluate(async () => (await chrome.tabs.query({ audible: true })).length === 1), 'sound');
    await later(2 * HOUR);
    await visit();
  });

  await step('calm: nothing happens and it looks rarely', async () => {
    say(1);
    await look();
    await later(180_000);
    await look();
    await page.getByRole('heading', { name: 'Tu Mac va tranquilo' }).waitFor();
    await page.getByText('Quedan 12,0 GB disponibles de 36 GB.').waitFor();
    assert.equal(await alarm(), 3);
    assert.deepEqual([await badge(), await asleep()], ['', []]);
    await press('Revisar otra vez');
    await page.locator('.row').nth(9).waitFor();
    const names = await page.locator('.row .name').allTextContents();
    assert.deepEqual(names.sort(), [...PLAIN, 'avisos', 'llamada'].map((n) => `Sobre ${n}`).sort());
    // The oldest is on top, and those that may be in use start out.
    assert.equal(await page.locator('.row .name').first().textContent(), 'Sobre faros');
    assert.deepEqual((await page.locator('.kept .name').allTextContents()).sort(), ['Sobre avisos', 'Sobre llamada']);
    await page.getByText('Otras 3 tienen algo escrito').waitFor();
  });

  await step('one high reading alone changes nothing', async () => {
    say(2, 1);
    await later(180_000);
    await look();
    assert.equal(await alarm(), 0.5);
    await later(30_000);
    await look();
    assert.equal((await memory()).state, 'calm');
    assert.equal(await badge(), '');
  });

  const strain = async () => {
    say(2);
    for (let n = 0; n < 2; n += 1) {
      await later(30_000);
      await look();
    }
  };
  await step('warning: one notice, which stays away once dismissed', async () => {
    await view('#hoy');
    await strain();
    await notice.waitFor();
    assert.match(await notice.innerText(), /va justo de memoria\. Las que más llevas sin mirar: «Sobre faros», «Sobre riego», «Sobre trenes» y otras cinco/);
    assert.equal(await badge(), '!');
    assert.equal(await page.title(), 'Tu Mac va justo de memoria');
    assert.deepEqual(await asleep(), [], 'it only suggests');
    await notice.getByRole('button', { name: 'Ahora no' }).click();
    await until(async () => !(await notice.count()), 'dismissed');
    // Doing something by hand meanwhile does not bring it back sooner.
    const { quietUntil } = await memory();
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'sleep', tabs: [] }));
    assert.equal((await memory()).quietUntil, quietUntil);
    await later(30_000);
    await look();
    assert.equal(await notice.count(), 0);
    await later(2 * HOUR);
    await visit();
    await look();
    await later(30_000);
    await look();
    await notice.waitFor();
  });

  await step('warning: nothing is closed when saving fails', async () => {
    const before = await opened();
    await worker.evaluate(() => {
      globalThis.realSet = chrome.storage.local.set;
      chrome.storage.local.set = () => Promise.reject(new Error('full'));
    });
    await notice.getByRole('button', { name: 'Guardar y cerrar 8' }).click();
    await page.getByText('No se pudo completar. No se perdió nada').waitFor();
    await worker.evaluate(() => { chrome.storage.local.set = globalThis.realSet; });
    assert.deepEqual(await opened(), before);
    assert.equal(Object.keys((await state()).items).length, 0);
  });

  await step('warning: saves and closes, and undo brings the tabs back', async () => {
    const before = await opened();
    await notice.getByRole('button', { name: 'Guardar y cerrar 8' }).click();
    await page.getByText('8 pestañas guardadas y cerradas.').waitFor();
    assert.deepEqual((await opened()).length, before.length - 8);
    assert.deepEqual(Object.values((await state()).items).map((i) => i.title).sort(), PLAIN.map((n) => `Sobre ${n}`).sort());
    await press('Deshacer');
    await page.getByText('8 pestañas abiertas otra vez.').waitFor();
    await until(async () => (await opened()).length === before.length, 'back');
    await until(() => worker.evaluate(async () => (await chrome.tabs.query({ url: 'http://*.example/*' })).every((t) => t.status === 'complete')), 'loaded');
    assert.equal(Object.keys((await state()).items).length, 0);
    await until(async () => (await memory()).result?.did === 'close', 'measured');
  });

  await step('warning: puts to sleep only what is safe and says when nothing changed', async () => {
    await later(2 * HOUR);
    await visit();
    await strain();
    await notice.waitFor();
    await notice.getByRole('button', { name: 'Dormir 8' }).click();
    await page.getByText('8 pestañas duermen. No hubo un cambio que se pueda medir').waitFor();
    assert.deepEqual(await asleep(), [...PLAIN].sort());
    assert.equal(await notice.count(), 0);
    assert.equal(await badge(), '');
  });

  await step('critical: sleeps the oldest in batches and stops on recovery', async () => {
    await wake();
    await later(2 * HOUR);
    await visit();
    const order = await page.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'idle' })).value.pages.filter((p) => !p.why).map((p) => p.title));
    assert.equal(order.length, 8);
    const before = await opened();
    // Three readings to be sure, one after each batch, and then it is over.
    say(4, 4, 4, 4, 2);
    await look();
    assert.deepEqual((await asleep()).map((n) => `Sobre ${n}`), order.slice(0, 6).sort());
    assert.deepEqual(await opened(), before, 'nothing is closed');
    await report.waitFor();
    assert.match(await report.innerText(), /llegó al límite y se durmieron seis pestañas.*No se cerró ninguna.*pasó de 2,0 GB disponibles a 5,0 GB/s);
    assert.equal(await badge(), '!');
    await report.getByRole('button', { name: 'Entendido' }).click();
    await until(async () => !(await report.count()), 'read');
  });

  await step('critical: what must not be touched stays awake, and is told', async () => {
    say(4);
    await later(HOUR);
    await visit();
    await look();
    assert.deepEqual(await asleep(), [...PLAIN].sort(), 'only the safe ones, however bad it gets');
    await look();
    await until(async () => (await memory()).notice, 'the rest is suggested');
    assert.deepEqual(await asleep(), [...PLAIN].sort());
    await view('?popup');
    await page.getByRole('heading', { name: 'Tu Mac está al límite de memoria' }).waitFor();
  });

  await step('critical: turning it off stops at once, and so does a late answer', async () => {
    say(1);
    await look();
    await wake();
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'quiet' }));
    say(4);
    await later(2 * HOUR);
    await visit();
    const work = look();
    await until(async () => (await asleep()).length >= 3, 'first batch');
    await worker.evaluate(() => navigator.locks.request('state', async () => {
      const { state: s } = await chrome.storage.local.get('state');
      s.settings.optimizer = false;
      await chrome.storage.local.set({ state: s });
    }));
    await work;
    assert.equal((await asleep()).length, 3);
    await worker.evaluate(() => navigator.locks.request('state', async () => {
      const { state: s } = await chrome.storage.local.get('state');
      s.settings.optimizer = true;
      await chrome.storage.local.set({ state: s });
    }));
    say({ ok: false, error: 'internal' });
    await look();
    assert.deepEqual([(await memory()).state, (await asleep()).length], ['limit', 3]);
  });

  await step('critical: with automatic sleep off it only suggests', async () => {
    // Otherwise they would be put to sleep again at once.
    say(1);
    await look();
    await wake();
    await look();
    assert.deepEqual([(await memory()).state, await asleep()], ['limit', []], 'the last reading was already normal');
    await view('#ajustes');
    await page.locator('#sleep').uncheck();
    await press('Guardar ajustes');
    await until(async () => !(await state()).settings.autoSleep, 'setting');
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'quiet' }));
    await later(3 * HOUR);
    await visit();
    say(4);
    await look();
    assert.deepEqual(await asleep(), []);
    await notice.waitFor();
  });

  await step('the owner frees memory by hand and chooses which', async () => {
    say(1);
    await view('#memoria');
    await page.locator('.row', { hasText: 'Sobre faros' }).locator('input').uncheck();
    await page.locator('.row', { hasText: 'Sobre avisos' }).locator('input').check();
    // Written after the list was drawn.
    say({ level: 1, swap: 0, available: 6 * GB, total: 36 * GB }, { level: 1, swap: 0, available: 6 * GB, total: 36 * GB },
      { level: 1, swap: 0, available: 6 * GB, total: 36 * GB }, { level: 1, swap: 0, available: 9 * GB, total: 36 * GB });
    await press('Liberar memoria ahora');
    await page.locator('.toast', { hasText: '8 pestañas duermen. El Mac pasó de 6,0 GB disponibles a 9,0 GB.' }).waitFor();
    assert.deepEqual(await asleep(), [...PLAIN.filter((n) => n !== 'faros'), 'avisos'].sort());
    await page.getByText('La última vez se durmieron ocho.').waitFor();
  });

  await step('turned off, it does not look', async () => {
    await view('#ajustes');
    await page.locator('#optimizer').uncheck();
    await press('Guardar ajustes');
    await until(async () => (await memory()).error === 'off', 'off');
    assert.equal(await alarm(), undefined);
    await page.locator('#optimizer').check();
    await press('Guardar ajustes');
    await until(async () => (await alarm()) > 0, 'on');
  });

  await step('the real program reads this Mac', async () => {
    const vault = path.join(temp, 'vault');
    fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
    execFileSync(path.join(root, 'native', 'install.command'), [
      '--vault', vault, '--folder', 'Pestañas', '--browser-dir', profile, '--app-dir', path.join(temp, 'app')]);
    // Even when the folder of the notes cannot be opened.
    fs.mkdirSync(path.join(vault, 'Pestañas'), { recursive: true });
    fs.chmodSync(path.join(vault, 'Pestañas'), 0);
    try {
      await view('#memoria');
      await until(async () => Math.abs((await memory()).readings.at(-1)?.total - os.totalmem()) < 1, 'real reading');
      await until(async () => (await state()).host.error === 'no_access', 'folder refused');
    } finally {
      fs.chmodSync(path.join(vault, 'Pestañas'), 0o700);
    }
  });
  console.log('all memory checks passed');
} finally {
  await context.close();
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
