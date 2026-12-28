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

/**
 * Candela is off unless asked for: the notices of the screen are the ones that must
 * tell everything, and most suites read those. With `null` she stays as she was.
 */
export async function launch(profile, extension, args = [], { candela = false, init } = {}) {
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(),
    headless: false,
    viewport: { width: 1000, height: 860 },
    args: ['--headless=new', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`, ...args],
  });
  // At once: the page that opens when installed must already have it.
  if (init) await context.addInitScript(init);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  if (candela !== null) await worker.evaluate((shown) => chrome.storage.local.set({ candela: { shown } }), candela);
  return context;
}

export async function until(check, what) {
  for (let n = 0; n < 100; n += 1) {
    if (await check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 100); });
  }
  assert.fail(`timeout: ${what}`);
}

/**
 * The real popup, opened from the icon of the window in front. Playwright does not
 * list it, so it is driven through the protocol. Chrome closes it by itself when
 * another tab comes to the screen.
 */
export async function openPopup(context, worker) {
  const cdp = await context.newCDPSession(context.pages()[0]);
  const find = async () => (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.url.includes('?popup'));
  await worker.evaluate(() => chrome.action.openPopup());
  let target;
  await until(async () => { target = await find(); return target; }, 'popup');
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: target.targetId, flatten: false });
  const waiting = new Map();
  let count = 0;
  cdp.on('Target.receivedMessageFromTarget', ({ message }) => {
    const { id, result, error } = JSON.parse(message);
    waiting.get(id)?.(error ? Promise.reject(new Error(error.message)) : result);
    waiting.delete(id);
  });
  const send = (method, params = {}) => new Promise((resolve) => {
    waiting.set(count += 1, resolve);
    cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: count, method, params }) }).catch(resolve);
  });
  const evaluate = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    return result?.value;
  };
  const text = () => evaluate('document.body.innerText');
  return {
    evaluate, text,
    has: (words) => until(async () => (await text())?.includes(words), `popup says: ${words}`),
    async press(key, code = key, keyCode = { Tab: 9, Enter: 13 }[key]) {
      const event = { key, code, windowsVirtualKeyCode: keyCode, ...(key === 'Enter' ? { text: '\r' } : key.length === 1 ? { text: key } : {}) };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...event });
      // Pressing it may have closed the popup.
      if (await find()) await Promise.race([send('Input.dispatchKeyEvent', { type: 'keyUp', ...event }), new Promise((r) => { setTimeout(r, 300); })]);
    },
    async click(name) {
      const at = await evaluate(`(() => { const b = [...document.querySelectorAll('button, nav a')].find((el) => el.textContent.trim() === ${JSON.stringify(name)}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      for (const type of ['mousePressed', 'mouseReleased']) await Promise.race([send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }), new Promise((r) => { setTimeout(r, 300); })]);
    },
    gone: () => until(async () => !(await find()), 'popup closed'),
    async close() {
      if (await find()) await cdp.send('Target.closeTarget', { targetId: target.targetId });
      await until(async () => !(await find()), 'popup closed');
    },
  };
}
