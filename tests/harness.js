// A separate Chromium with a temporary profile and the extension loaded.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const build = fs.readdirSync(cache).filter((n) => /^chromium-\d+$/.test(n)).sort().at(-1);
  const app = 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
  return path.join(cache, build, 'chrome-mac-arm64', app);
}

export function launch(profile, extension, args = []) {
  return chromium.launchPersistentContext(profile, {
    executablePath: findChromium(),
    headless: false,
    viewport: { width: 1000, height: 860 },
    args: ['--headless=new', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, ...args],
  });
}

export async function until(check, what) {
  for (let n = 0; n < 100; n += 1) {
    if (await check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  assert.fail(`timeout: ${what}`);
}
