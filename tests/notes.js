// Where the notes are kept, and the copy of what is saved, in a separate Chromium with
// a temporary home folder and vault. Nothing here uses the ones of who runs it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, until } from './harness.js';

const root = path.resolve(import.meta.dirname, '..');
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'candela-notas-')));
const profile = path.join(temp, 'profile');
const home = path.join(temp, 'casa');
const vault = path.join(home, 'boveda');
const documents = path.join(home, 'Documents');
fs.mkdirSync(path.join(vault, '.obsidian'), { recursive: true });
fs.mkdirSync(documents);

const install = (...args) => execFileSync(path.join(root, 'native', 'install.command'),
  [...args, '--browser-dir', profile, '--app-dir', path.join(temp, 'app')], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
// The name suggested now, and the one that was chosen in the vault long ago.
const named = (folder) => path.join(folder, folder === documents ? 'Candela' : 'Pestañas');
const read = (folder, name = 'Tareas.md') => fs.readFileSync(path.join(named(folder), name), 'utf8');
const lines = (text) => text.match(/\^pst-/g)?.length ?? 0;

const context = await launch(profile, path.join(root, 'extension'));
context.setDefaultTimeout(15_000);
const step = async (name, run) => {
  await run();
  console.log(`ok  ${name}`);
};
try {
  const worker = context.serviceWorkers()[0];
  const base = `chrome-extension://${new URL(worker.url()).host}/ui/dashboard.html`;
  const state = () => worker.evaluate(async () => (await chrome.storage.local.get('state')).state);
  await until(async () => (await state())?.host.at, 'first check');
  const page = await context.newPage();
  const settings = async () => {
    await page.goto('about:blank');
    await page.goto(`${base}#ajustes`);
    await page.getByRole('heading', { name: 'Ajustes' }).waitFor();
  };
  const section = (name) => page.locator('section.field', { has: page.getByRole('heading', { name, exact: true }) });
  const press = (name) => page.getByRole('button', { name, exact: true }).click();
  const toast = (text) => page.locator('.toast', { hasText: text }).waitFor();
  const quiet = async () => {
    for (const view of ['hoy', 'cerrar', 'guardadas', 'memoria', 'ajustes']) {
      await page.goto(`${base}#${view}`);
      await page.waitForTimeout(150);
      assert.equal(await page.locator('.dot, [aria-label^="Problema con"]').count(), 0, `no warning in ${view}`);
      assert.ok(view === 'ajustes' || !/Obsidian|bóveda/.test(await page.innerText('body')), view);
    }
  };
  const check = async () => {
    const { at } = (await state()).host;
    await press('Comprobar ahora');
    await until(async () => (await state()).host.at > at, 'checked');
  };
  const pick = async (text, name = 'copia.json') => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press('Recuperar una copia')]);
    await chooser.setFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  };
  const seed = (count) => worker.evaluate(async (many) => {
    const { state: s } = await chrome.storage.local.get('state');
    const hash = async (url) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))), (b) => b.toString(16).padStart(2, '0')).join('');
    for (let n = 1; n <= many; n += 1) {
      const id = `pst-${String(n).padStart(16, '0')}`;
      const url = `https://sitio${n}.example/pagina`;
      const key = await hash(url);
      s.items[id] = {
        id, keys: [key, key], url, title: `Página ${n}`, summary: `Resumen ${n}`, noSummary: false, kind: 'leer', task: '', minutes: 5, words: 900, ai: 'settled', text: '',
        createdAt: Date.now() - n * 86_400_000, touchedAt: Date.now() - n * 86_400_000, proposedAt: 0, shownAt: 0, snoozeUntil: 0, base: null,
        done: n % 5 === 0, doneAt: 0, archived: n % 7 === 0, reason: n % 7 === 0 ? 'released' : '',
      };
    }
    await chrome.storage.local.set({ state: s });
  }, count);

  await step('without the program nothing is missing and nothing is warned about', async () => {
    await seed(230);
    await quiet();
    assert.match(await section('Tus notas').innerText(), /Todo se guarda aquí.*en Obsidian o en cualquier carpeta/s);
    assert.doesNotMatch(await section('Tus notas').innerText(), /esperan/);
    assert.match(await section('Memoria del Mac').innerText(), /Falta el programa local.*No hace falta que guardes notas/s);
    await check();
    await toast('El programa local no está instalado. Lo guardado sigue aquí.');
  });

  let copy;
  await step('a copy is downloaded without the program', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), press('Descargar una copia')]);
    assert.match(download.suggestedFilename(), /^candela-copia-\d{4}-\d\d-\d\d\.json$/);
    copy = fs.readFileSync(await download.path(), 'utf8');
    assert.equal(JSON.parse(copy).pages.length, 230);
    await toast('Chrome está descargando la copia, con 230 páginas.');
  });

  await step('only to watch the memory: a state of its own', async () => {
    install('--no-notes');
    await settings();
    await check();
    await toast('No guarda notas, como elegiste.');
    assert.deepEqual([(await state()).host.ok, (await state()).host.place], [true, 'none']);
    assert.match(await section('Tus notas').innerText(), /Elegiste no guardar notas/);
    assert.match(await section('Memoria del Mac').innerText(), /disponibles de/);
    await quiet();
  });

  await step('in any folder', async () => {
    install('--inside', documents);
    await settings();
    await check();
    await toast('Tus notas están conectadas.');
    assert.match(await section('Tus notas').innerText(), /Conectadas: se escriben en la carpeta que elegiste/);
    assert.equal(lines(read(documents)) + lines(read(documents, 'Archivo.md')), 230);
    assert.equal((await state()).host.place, 'folder');
    await quiet();
  });

  await step('changing to Obsidian writes everything there and takes nothing as deleted', async () => {
    fs.appendFileSync(path.join(documents, 'Candela', 'Tareas.md'), '\nNota mía\n');
    const before = read(documents);
    assert.match(install('--vault', vault, '--folder', 'Pestañas'), /Tus notas anteriores se quedan en: .*Documents/);
    await settings();
    await check();
    await toast('Obsidian está conectado.');
    assert.equal(lines(read(vault)) + lines(read(vault, 'Archivo.md')), 230);
    assert.equal(read(documents), before, 'the old notes stay');
    const items = Object.values((await state()).items);
    assert.equal(items.filter((item) => item.gone).length, 0);
    assert.equal(items.filter((item) => item.archived).length, 32);
    assert.match(await section('Obsidian').innerText(), /Conectado: las tareas se escriben en tu bóveda/);
  });

  await step('to nowhere and back, the notes are the same ones', async () => {
    install('--no-notes');
    await settings();
    await check();
    await until(async () => (await state()).host.place === 'none', 'none');
    install('--vault', vault, '--folder', 'Pestañas');
    // A line deleted by hand meanwhile is still a decision.
    const file = path.join(vault, 'Pestañas', 'Tareas.md');
    fs.writeFileSync(file, read(vault).replace(/^- .*\^pst-0+1\n(\t.*\n)*/m, ''));
    await check();
    await until(async () => (await state()).items['pst-0000000000000001'].gone, 'deleted there');
    assert.equal(lines(read(vault)) + lines(read(vault, 'Archivo.md')), 229);
  });

  await step('back to an earlier folder, the decisions made meanwhile hold', async () => {
    // Pending there; archived with the other notes. And the other way round.
    install('--inside', documents);
    await settings();
    await check();
    const act = (id, action) => page.evaluate((message) => chrome.runtime.sendMessage(message), { type: 'act', id, action });
    const [filed, open] = ['pst-0000000000000007', 'pst-0000000000000002'];
    install('--vault', vault, '--folder', 'Pestañas');
    await check();
    await act(filed, 'restore');
    await act(open, 'release');
    await check();
    install('--uninstall');
    install('--inside', documents);
    await check();
    const { items } = await state();
    assert.deepEqual([items[filed].archived, items[open].archived], [false, true]);
    assert.ok(read(documents).includes(filed) && read(documents, 'Archivo.md').includes(open));
  });

  // The page whose line was deleted in the vault is back: here its line was still there.
  await step('a folder deleted by mistake is written again whole', async () => {
    const archived = Object.values((await state()).items).filter((item) => item.archived).length;
    for (const lost of [path.join(documents, 'Candela'), path.join(documents, 'Candela', 'Tareas.md')]) {
      fs.rmSync(lost, { recursive: true });
      await check();
      assert.equal(Object.values((await state()).items).filter((item) => item.archived).length, archived);
      assert.equal(lines(read(documents)) + lines(read(documents, 'Archivo.md')), 230);
    }
  });

  await step('a refused folder outside Obsidian is told in its own words', async () => {
    install('--inside', documents);
    const folder = path.join(documents, 'Candela');
    fs.chmodSync(folder, 0);
    try {
      await settings();
      await check();
      const problem = page.getByRole('region', { name: 'Problema con tus notas' });
      await problem.waitFor();
      assert.match(await problem.innerText(), /Tus notas no reciben tus páginas\. macOS no dejó abrir la carpeta de tus notas/);
      assert.doesNotMatch(await problem.innerText(), /Obsidian|bóveda/);
    } finally {
      fs.chmodSync(folder, 0o700);
    }
    await check();
    await toast('Tus notas están conectadas.');
  });

  /** What removing the extension and installing it again leaves. */
  const forget = async () => {
    await worker.evaluate(async () => {
      await chrome.storage.local.remove('state');
      await chrome.runtime.getPlatformInfo();
    });
    await settings();
    await until(async () => (await state())?.host.at, 'checked');
  };
  await step('recovering a copy: summary, undo, and once more', async () => {
    const note = read(documents);
    await forget();
    await pick(copy);
    await page.getByText('Se añaden 230 páginas.').waitFor();
    assert.equal(Object.keys((await state()).items).length, 0, 'nothing before accepting');
    await press('Recuperar 230 páginas');
    await toast('230 páginas recuperadas.');
    assert.equal(Object.keys((await state()).items).length, 230);
    await press('Deshacer');
    await toast('Deshecho.');
    assert.equal(Object.keys((await state()).items).length, 0);
    assert.equal(read(documents), note, 'the notes never knew');

    await pick(copy);
    await press('Recuperar 230 páginas');
    await toast('230 páginas recuperadas.');
    await pick(copy);
    await page.getByText('Todo lo que trae ya está aquí.').waitFor();
    assert.equal(await page.getByRole('button', { name: /^Recuperar \d/ }).count(), 0);
    await press('Entendido');
    // Its lines were already in the notes: they are found again, not repeated.
    // By itself, as soon as it can no longer be undone.
    const joined = async () => Object.values((await state()).items).every((item) => item.base);
    for (let n = 0; n < 150 && !(await joined()); n += 1) await page.waitForTimeout(200);
    assert.ok(await joined(), 'joined with the notes');
    assert.equal(lines(read(documents)) + lines(read(documents, 'Archivo.md')), 230);
  });

  await step('a damaged, foreign or hostile file', async () => {
    const before = (await state()).items;
    for (const [text, words] of [['{"app"', 'está dañado'], ['{"hola":1}', 'no es una copia de Candela'], [copy.replace('"format": 1', '"format": 9'), 'versión más nueva']]) {
      await pick(text);
      await page.getByRole('alert').filter({ hasText: words }).waitFor();
    }
    const hostile = { app: 'pestanas-chrome', format: 1, made: 'x', settings: { sensitive: [] }, pages: [
      { id: 'pst-aaaaaaaaaaaaaaaa', url: 'https://mala.example/', title: '<img src=x onerror=alert(1)><b>Hola</b>', kind: 'leer' },
      { id: 'pst-bbbbbbbbbbbbbbbb', url: 'javascript:alert(1)', title: 'x' }, { id: '__proto__', url: 'https://mala.example/2', title: 'x' }] };
    await pick(JSON.stringify(hostile));
    await page.getByText('Otras 2 están dañadas y se dejan fuera.').waitFor();
    // Half-written settings are not lost, nor do they erase what comes back.
    await page.locator('#days').fill('9');
    assert.equal(await page.getByRole('button', { name: 'Recuperar 1 página' }).getAttribute('aria-disabled'), 'true');
    await press('Guardar ajustes');
    await toast('Ajustes guardados.');
    await press('Recuperar 1 página');
    await toast('1 página recuperada.');
    await page.goto(`${base}#guardadas`);
    await page.locator('.row .name', { hasText: '<img src=x onerror=alert(1)>' }).waitFor();
    assert.equal(await page.locator('main img').count(), 0);
    const after = (await state()).items;
    assert.equal(Object.keys(after).length, Object.keys(before).length + 1);
    assert.ok((await state()).settings.sensitive.includes('*banco*'));
  });
  console.log('all checks of the notes and the copy passed');
} finally {
  await context.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
