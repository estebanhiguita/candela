// The tab that the owner is on, first in the popup, to save it without waiting.
import { useEffect, useState } from 'preact/hooks';
import { isSensitive } from '../extension/lib/rules.js';
import { findExact } from '../extension/lib/items.js';
import { nameOf } from '../extension/lib/text.js';
import { cleanUrl, isWeb, urlKey } from '../extension/lib/url.js';
import { Button } from './kit.jsx';

const addressOf = (tab) => (isWeb(tab.url) ? tab.url : tab.pendingUrl);

/** The tab of this window that is on screen, and whether its page is already saved. */
function useCurrent(state) {
  const [tab, setTab] = useState(null);
  const [page, setPage] = useState(null);
  useEffect(() => {
    let turn = 0;
    const look = async () => {
      const mine = turn += 1;
      const [now] = await chrome.tabs.query({ active: true, currentWindow: true });
      const url = now && addressOf(now);
      const next = isWeb(url) ? { key: await urlKey(url), cleanKey: await urlKey(cleanUrl(url)), title: nameOf({ title: now.title, url }) } : null;
      if (mine !== turn) return;
      setTab(now ?? null);
      setPage(next);
    };
    look();
    chrome.tabs.onActivated.addListener(look);
    chrome.tabs.onUpdated.addListener(look);
    return () => {
      turn = -1;
      chrome.tabs.onActivated.removeListener(look);
      chrome.tabs.onUpdated.removeListener(look);
    };
  }, []);
  return { tab, page, known: Boolean(page && findExact(state, page)) };
}

export function Current({ state, ask }) {
  const { tab, page, known } = useCurrent(state);
  if (!tab) return <section class="now" aria-label="Esta pestaña" />;
  const url = addressOf(tab);
  if (!page || !isWeb(url)) {
    return (
      <section class="now" aria-label="Esta pestaña">
        <h2>Esta pestaña no se puede guardar</h2>
        <p class="small">Es de Chrome, de esta extensión o un archivo de tu Mac.</p>
      </section>
    );
  }
  const hidden = isSensitive(url, state.settings.sensitive);
  const save = (close) => () => ask({ type: 'save', tab: { id: tab.id, url }, close });
  return (
    <section class="now" aria-label="Esta pestaña">
      <h2>{page.title}</h2>
      {hidden && <p class="small">Es un sitio privado: solo se guardan el título y la dirección, y sigue abierta.</p>}
      <div class="acts">
        {!hidden && <Button class="jump" onPress={save(true)}>Guardar y cerrar</Button>}
        <Button class={hidden ? 'jump' : 'word'} onPress={save(false)}>Guardar sin cerrar</Button>
        {known && <span class="small">Ya la tienes guardada</span>}
      </div>
    </section>
  );
}
