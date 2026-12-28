// From version 1.8.0, called Pestañas, to this one, in a separate Chromium: what was
// stored, the notes, the local program and the copies stay as they were.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, until } from './harness.js';

const root = path.resolve(import.meta.dirname, '..');
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'candela-cambio-')));
const git = (...args) => execFileSync('git', ['-C', root, ...args], { maxBuffer: 2 ** 28 });
/** The files of a version, as somebody had them. */
function unpack(commit, to) {
  fs.mkdirSync(to, { recursive: true });
  execFileSync('tar', ['-x', '-C', to], { input: git('archive', commit, 'extension', 'native') });
}
/** Runs in the worker: pages of every kind, with invented content. */
async function seed(count) {
  const { state } = await chrome.storage.local.get('state');
  for (let n = 1; n <= count; n += 1) {
    const url = `https://sitio${n}.example/pagina`;
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
    const key = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
    const id = `pst-${String(n).padStart(16, '0')}`;
    const then = Date.now() - n * 3_600_000;
    state.items[id] = {
      id, keys: [key, key], url, title: `Página ${n}`, summary: `Resumen ${n}`, noSummary: false, kind: 'leer', task: '', minutes: 5, words: 900, ai: 'settled', text: '',
      createdAt: then, touchedAt: then, proposedAt: 0, shownAt: 0, snoozeUntil: 0, base: null,
      done: n % 5 === 0, doneAt: 0, archived: n % 7 === 0, reason: n % 7 === 0 ? 'released' : '',
    };
  }
  state.settings = { ...state.settings, staleDays: 9, sensitive: [...state.settings.sensitive, 'mio.example'] };
  await chrome.storage.local.set({ state });
}
const stored = () => chrome.storage.local.get(null);
const around = async () => ({
  id: chrome.runtime.id, alarms: (await chrome.alarms.getAll()).map(({ name }) => name).sort(),
  title: await chrome.action.getTitle({}), ...(({ name, version }) => ({ name, version }))(chrome.runtime.getManifest()),
});

/** With the interface of 1.8.0 and the local program of the version given. */
async function from(commit, label) {
  const base = path.join(temp, label);
  const profile = path.join(base, 'profile');
  const vault = path.join(base, 'boveda');
  const folder = path.join(vault, 'Personal', 'Pestañas');
  fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
  fs.mkdirSync(path.join(vault, 'Personal'));
  const notes = () => ['Tareas.md', 'Archivo.md'].map((name) => fs.readFileSync(path.join(folder, name), 'utf8'));
  const lines = () => (fs.existsSync(path.join(folder, 'Archivo.md')) ? notes() : []).join('').match(/\^pst-/g)?.length ?? 0;
  const used = path.join(base, 'used');
  unpack('451b7fc', used);
  const program = path.join(base, 'program');
  unpack(commit, program);
  fs.mkdirSync(profile, { recursive: true });
  execFileSync(path.join(program, 'native', 'install.command'),
    ['--vault', vault, '--folder', 'Personal/Pestañas', '--browser-dir', profile, '--app-dir', path.join(base, 'app')]);

  /** Opens Chromium, with a page of the extension on Ajustes. */
  const start = async (candela = true) => {
    const context = await launch(profile, path.join(used, 'extension'), [], { candela });
    context.setDefaultTimeout(15_000);
    const worker = context.serviceWorkers()[0];
    await until(async () => (await worker.evaluate(stored)).state?.host.at, 'first check');
    const page = await context.newPage();
    await page.goto(`chrome-extension://${new URL(worker.url()).host}/ui/dashboard.html#ajustes`);
    await page.getByRole('heading', { name: 'Ajustes' }).waitFor();
    const check = async () => {
      const { at } = (await worker.evaluate(stored)).state.host;
      await page.getByRole('button', { name: 'Comprobar ahora' }).click();
      await until(async () => (await worker.evaluate(stored)).state.host.at > at, 'checked');
    };
    return { context, worker, page, check };
  };

  let copy;
  let before;
  let was;
  let written;
  let { context, worker, page, check } = await start();
  try {
    await worker.evaluate(seed, 60);
    await check();
    await until(() => lines() === 60, 'notes written');
    await check();
    fs.appendFileSync(path.join(folder, 'Tareas.md'), '\nNota mía\n');
    written = notes();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar una copia' }).click()]);
    copy = fs.readFileSync(await download.path(), 'utf8');
    before = await worker.evaluate(stored);
    // She was sent to sleep: that holds too.
    before.candela = { ...before.candela, shown: true, asleep: true, met: true, offered: true };
    await worker.evaluate((candela) => chrome.storage.local.set({ candela }), before.candela);
    was = await worker.evaluate(around);
    assert.deepEqual([was.name, was.version, was.title], ['Pestañas', '1.8.0', 'Pestañas']);
    assert.equal(before.state.host.ok, true);

    // The files are replaced where they were and the extension is reloaded, as the owner
    // does. Nobody runs the installer.
    fs.rmSync(path.join(used, 'extension'), { recursive: true });
    fs.cpSync(path.join(root, 'extension'), path.join(used, 'extension'), { recursive: true });
    const manager = await context.newPage();
    await manager.goto('chrome://extensions');
    // Without waiting for an answer: this Chromium turns off what is reloaded, whatever its
    // version, until it starts again. In between, nothing of 1.8.0 runs.
    await manager.evaluate((id) => { chrome.developerPrivate.reload(id, { failQuietly: true }); }, was.id);
    await until(() => context.serviceWorkers().length === 0, 'the old one stopped');
    await context.close();
    ({ context, worker, page, check } = await start(null));

    await check();
    await until(async () => (await worker.evaluate(around)).title === 'Candela', 'new title');
    const is = await worker.evaluate(around);
    assert.deepEqual([is.name, is.version, is.title], ['Candela', '1.9.0', 'Candela']);
    assert.deepEqual([is.id, is.alarms], [was.id, was.alarms]);
    const after = await worker.evaluate(stored);
    assert.deepEqual(after.state.items, before.state.items);
    assert.deepEqual(after.state.settings, before.state.settings);
    assert.deepEqual(after.candela, before.candela, 'she is still asleep');
    assert.deepEqual([after.state.host.ok, after.state.host.error], [true, '']);
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), 'the same keys');
    assert.deepEqual(notes(), written, 'nothing written again');
    assert.equal(await page.title(), 'Candela');
    assert.equal(await page.locator('.brand').textContent(), 'Candela');
    const memory = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'memory' }));
    assert.equal(memory.ok, true);
    await until(async () => (await worker.evaluate(() => chrome.storage.session.get('memory'))).memory?.readings.length > 0, 'memory read');

    // A decision made now reaches the same line of the same note.
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'act', id: 'pst-0000000000000001', action: 'done' }));
    await check();
    await until(() => /- \[x\].*\^pst-0{15}1$/m.test(notes()[0]), 'ticked');
    assert.equal(lines(), 60);
    assert.deepEqual(fs.readdirSync(path.join(vault, 'Personal')).map((name) => name.normalize()), ['Pestañas'], 'no other folder');

    // With nothing saved, as in a new installation, the copy of 1.8.0 brings the pages back.
    await worker.evaluate(() => chrome.storage.local.clear());
    await page.reload();
    await until(async () => (await worker.evaluate(stored)).state?.host.at, 'checked again');
    await page.locator('input[type=file]').setInputFiles({ name: 'pestanas-copia-2026-05-04.json', mimeType: 'application/json', buffer: Buffer.from(copy) });
    await page.getByRole('button', { name: 'Recuperar 60 páginas' }).click();
    await until(async () => Object.keys((await worker.evaluate(stored)).state.items).length === 60, 'recovered');
    const { state } = await worker.evaluate(stored);
    for (const [id, item] of Object.entries(before.state.items)) {
      for (const name of ['url', 'title', 'summary', 'noSummary', 'kind', 'task', 'minutes', 'words', 'done', 'archived', 'reason', 'createdAt']) assert.equal(state.items[id][name], item[name], `${id} ${name}`);
    }
    assert.equal(state.settings.staleDays, 9);
    assert.ok(state.settings.sensitive.includes('mio.example'));
    const joined = async () => Object.values((await worker.evaluate(stored)).state.items).every((item) => item.base);
    for (let n = 0; n < 200 && !(await joined()); n += 1) await page.waitForTimeout(200);
    assert.ok(await joined(), 'joined with the notes');
    assert.equal(lines(), 60, 'nothing repeated');
    assert.match(notes()[0], /\nNota mía\n/);
  } finally {
    await context.close();
  }
  console.log(`ok  from 1.8.0 with the program of ${label}`);
}

try {
  // Each has its own Chromium and its own vault.
  await Promise.all([from('451b7fc', '1.8.0'), from('00fb247', '1.4.0')]);
  console.log('all checks of the update passed');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
