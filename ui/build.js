// Bundles the interface into the extension folder, which is committed so that
// nobody has to build anything to install it. `--check` only compares.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', 'extension', 'ui', 'dashboard.js');

const { outputFiles: [file] } = await build({
  entryPoints: [path.join(here, 'main.jsx')],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'chrome138',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  write: false,
  outfile: out,
  banner: { js: '/* Built from /ui with "npm run build". Includes Preact, MIT, (c) Jason Miller: see /THIRD-PARTY.md */' },
  plugins: [{
    // The rules are shared with the background worker, so they stay as files.
    name: 'shared-rules',
    setup: ({ onResolve }) => onResolve({ filter: /\/extension\/lib\// }, ({ path: file }) => (
      { path: `../lib/${path.basename(file)}`, external: true })),
  }],
});

if (process.argv.includes('--check')) {
  if (fs.readFileSync(out, 'utf8') !== file.text) throw new Error('extension/ui/dashboard.js is out of date: run "npm run build"');
} else fs.writeFileSync(out, file.text);
console.log(`extension/ui/dashboard.js: ${(file.contents.length / 1024).toFixed(1)} KB`);
