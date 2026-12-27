// Draws the icons of the extension from docs/icon.svg with the Chromium of the tests.
//   node ui/icons.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../tests/harness.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const svg = fs.readFileSync(path.join(root, 'docs', 'icon.svg'), 'utf8');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pestanas-'));
const context = await launch(temp, path.join(root, 'extension'));
try {
  const page = await context.newPage();
  for (const size of [16, 48, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px}</style>${svg}`);
    await page.screenshot({ path: path.join(root, 'extension', 'icons', `${size}.png`), omitBackground: true });
  }
} finally {
  await context.close();
  fs.rmSync(temp, { recursive: true, force: true });
}
