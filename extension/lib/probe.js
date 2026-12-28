// Looks inside a page, only to learn whether it holds unsaved writing and what it is about.

/** Runs inside every frame of the page. Must not use anything outside itself. */
export function inspectFrame() {
  const TEXT_TYPES = new Set(['text', 'email', 'tel', 'url', 'number', 'date', 'datetime-local', 'month', 'time', 'week']);
  let draft = false;
  let frames = 0;

  const isSearch = (el) => el.type === 'search' || el.getAttribute('role') === 'searchbox'
    || Boolean(el.closest('[role="search"], search'));
  const visible = (el) => el.getClientRects().length > 0;

  function check(el) {
    const name = el.localName;
    if ((name === 'iframe' || name === 'frame') && el.contentWindow) frames += 1;
    else if (name === 'textarea' || (name === 'input' && TEXT_TYPES.has(el.type))) {
      if (el.disabled || el.readOnly || isSearch(el)) return;
      // Some frameworks copy what is typed into the default value, so for a
      // visible field any text counts, even if the page may have put it there.
      if (visible(el) ? el.value.trim() : el.value !== el.defaultValue) draft = true;
    } else if (name === 'input') {
      if (el.type === 'password' ? el.value : el.type === 'file' && el.files.length) draft = true;
      if ((el.type === 'checkbox' || el.type === 'radio') && el.checked !== el.defaultChecked) draft = true;
    } else if (name === 'select') {
      const options = Array.from(el.options);
      const initial = options.some((o) => o.defaultSelected)
        ? options.map((o) => o.defaultSelected)
        : options.map((o, i) => !el.multiple && i === options.findIndex((x) => !x.disabled));
      if (options.some((o, i) => o.selected !== initial[i])) draft = true;
    } else if (el.isContentEditable && !el.parentElement?.isContentEditable) {
      if (el.textContent.trim() || el.querySelector('img, video')) draft = true;
    } else if (el.editContext || (el.getAttribute('role') === 'textbox' && !el.isContentEditable)) {
      // Code editors draw their own text, so what they hold cannot be read.
      if (!isSearch(el)) draft = true;
    }
  }

  function walk(root) {
    for (const el of root.querySelectorAll('*')) {
      check(el);
      const shadow = el instanceof HTMLElement
        ? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) ?? el.shadowRoot
        : null;
      if (shadow) walk(shadow);
    }
  }

  walk(document);
  if (document.designMode === 'on') draft = true;
  // Text typed into a PDF form is out of reach.
  const opaque = document.contentType === 'application/pdf'
    || Boolean(document.querySelector('embed[type="application/pdf"], object[type="application/pdf"]'));
  if (window !== window.top) return { draft, frames, opaque };

  const meta = (selector) => document.querySelector(selector)?.content ?? '';
  const main = document.querySelector('article') ?? document.querySelector('main') ?? document.body;
  const text = main?.innerText ?? '';
  return {
    draft, frames, opaque,
    page: {
      title: document.title.slice(0, 1000),
      description: (meta('meta[name="description"]') || meta('meta[property="og:description"]')).slice(0, 2000),
      text: text.slice(0, 6000),
      words: text.split(/\s+/).length,
    },
  };
}

/** Combine the answers of all frames. One silent frame makes the page unknown. */
export function combine(results) {
  const answers = (results ?? []).map((entry) => entry.result);
  if (!answers.length || answers.some((a) => !a)) return { state: 'unknown' };
  const expected = 1 + answers.reduce((sum, a) => sum + a.frames, 0);
  const page = answers.find((a) => a.page)?.page;
  // Its text may include what is being written, so that is left out.
  if (answers.some((a) => a.draft)) return page ? { state: 'draft', page: { ...page, text: '' } } : { state: 'draft' };
  if (answers.length < expected || answers.some((a) => a.opaque) || !page) return { state: 'unknown' };
  return { state: 'clean', page };
}

export async function probe(tab, timeout = 4000) {
  if (tab.discarded || tab.frozen || tab.status !== 'complete') return { state: 'unknown' };
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, timeout, null); });
  try {
    const run = chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: inspectFrame });
    return combine(await Promise.race([run, late]));
  } catch {
    return { state: 'unknown' };
  } finally {
    clearTimeout(timer);
  }
}
