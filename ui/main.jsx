import { render } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { activate, availability, canActivate, isReady, summarizePending } from '../extension/lib/ai.js';
import { openToday, UNDO_TIME } from '../extension/lib/items.js';
import { load } from '../extension/lib/store.js';
import { hostFails, HostProblem } from './host.jsx';
import { Button, plural, useKeys } from './kit.jsx';
import { Review } from './review.jsx';
import { Saved } from './saved.jsx';
import { Settings } from './settings.jsx';
import { Today } from './today.jsx';

const popup = location.search === '?popup';
const NAMES = { hoy: 'Hoy', cerrar: 'Por cerrar', guardadas: 'Guardadas', ajustes: 'Ajustes' };
const ROUTES = popup ? ['hoy', 'cerrar'] : Object.keys(NAMES);
document.documentElement.classList.toggle('popup', popup);

const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);

function routeFrom(state) {
  const name = location.hash.slice(1);
  if (Object.hasOwn(NAMES, name)) return name;
  // The popup opens on what needs an answer.
  return popup && state.candidates.length ? 'cerrar' : 'hoy';
}

function Shortcuts({ dialog }) {
  const rows = [
    ['Cambiar de sección', '1', '2', '3', '4'], ['Deshacer lo último', 'Z'], ['Guardar y cerrar la lista', '⌘ ↵'],
    ['Pasar al siguiente libro de hoy', '←', '→'], ['Moverse por una pila', '↑', '↓'], ['Marcar o desmarcar', 'espacio'], ['Marcar varias seguidas', '⇧ clic'], ['Marcar todas o ninguna', 'A'],
    ['Abrir la página', '↵'], ['Ya está', 'E'], ['Posponer, vuelve en 3 días', 'P'], ['Traer a hoy', 'H'], ['Archivar', 'S'], ['Volver a pendientes', 'V'],
    ['Buscar en lo guardado', '/'],
  ];
  return (
    <dialog ref={dialog} aria-labelledby="keys-title" onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}>
      <div>
        <h2 id="keys-title">Atajos de teclado</h2>
        <dl>{rows.map(([name, ...keys]) => <div key={name}><dt>{name}</dt><dd>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</dd></div>)}</dl>
        <Button onPress={() => dialog.current.close()}>Cerrar</Button>
      </div>
    </dialog>
  );
}

function App({ first }) {
  const [state, setState] = useState(first);
  const [route, setRoute] = useState(() => routeFrom(first));
  const [ai, setAi] = useState({ summarizer: 'unavailable', model: 'unavailable' });
  const [progress, setProgress] = useState(null);
  const [toast, setToast] = useState(null);
  const main = useRef();
  const dialog = useRef();
  const timer = useRef();
  const area = useRef();
  const spoke = useRef(false);
  const { shortcuts } = state.settings;
  const ready = isReady(ai);

  const say = useCallback((text, undo, time = undo ? UNDO_TIME : 6000) => {
    clearTimeout(timer.current);
    spoke.current = true;
    setToast({ text, undo });
    timer.current = setTimeout(setToast, time, null);
  }, []);
  const ask = useCallback(async (message) => {
    const reply = await send(message);
    if (reply?.ok) return { value: reply.value };
    say('No se pudo completar. No se perdió nada; inténtalo de nuevo.');
    return null;
  }, [say]);
  const summarize = useCallback(async () => {
    if (await summarizePending(load)) send({ type: 'sync' });
  }, []);

  const go = useCallback((name) => {
    // The popup is too small for some sections.
    if (popup && !ROUTES.includes(name)) {
      send({ type: 'show', view: name }).then(() => window.close());
      return;
    }
    history.replaceState(null, '', `#${name}`);
    setRoute(name);
    scrollTo(0, 0);
    main.current.focus();
  }, []);

  useEffect(() => {
    const change = async (changes, area) => {
      if (area !== 'local' || !changes.state) return;
      const next = await load();
      setState(next);
      if (next.candidates.some((c) => c.ai === 'pending')) summarize();
    };
    const hash = async () => {
      setRoute(routeFrom(await load()));
      main.current.focus();
    };
    chrome.storage.onChanged.addListener(change);
    addEventListener('hashchange', hash);
    availability().then(setAi);
    // The popup forgets everything when it closes, but the decision can still be undone.
    send({ type: 'undoable' }).then((reply) => {
      if (reply?.value && !spoke.current) say('Todavía puedes deshacer lo último.', reply.value.token, reply.value.left);
    });
    send({ type: 'opened' }).then(summarize);
    summarize();
    return () => {
      chrome.storage.onChanged.removeListener(change);
      removeEventListener('hashchange', hash);
    };
  }, []);

  const act = async (item, action, text) => {
    const reply = await ask({ type: 'act', id: item.id, action });
    if (reply && text) say(text, reply.value.undo);
    return Boolean(reply);
  };
  const undo = async () => {
    const token = toast?.undo;
    if (!token) return;
    setToast(null);
    const reply = await ask({ type: 'undo', token });
    if (!reply) return;
    const { done, opened } = reply.value;
    if (!done) say('Ya no se puede deshacer. Búscala en Guardadas.');
    else say(opened ? `${plural(opened, 'pestaña abierta', 'pestañas abiertas')} otra vez.` : 'Deshecho.');
  };
  const close = async (chosen, keep) => {
    const reply = await ask({
      type: 'close', waitForSummary: ready, keep: keep.map((c) => c.key),
      approved: chosen.map(({ key, tabIds }) => ({ key, tabIds })),
    });
    if (!reply) return;
    const { closed, kept, handled, undo: token } = reply.value;
    const parts = [];
    if (closed) parts.push(`${plural(closed, 'pestaña guardada y cerrada', 'pestañas guardadas y cerradas')}.`);
    if (kept) parts.push(`${plural(kept, 'sigue abierta porque cambió', 'siguen abiertas porque cambiaron')}.`);
    if (handled) parts.push(`${plural(handled, 'ya se había atendido', 'ya se habían atendido')} en otra ventana.`);
    if (closed && hostFails(await load())) parts.push('Aún no llegan a Obsidian.');
    say(parts.join(' ') || 'Todas siguen abiertas.', token);
    summarize();
  };
  const sync = async () => {
    const reply = await ask({ type: 'sync' });
    if (reply) say(reply.value ? 'Obsidian está conectado.' : 'Obsidian sigue sin recibir tus páginas.');
  };
  const startAi = async () => {
    // Called before anything else, while the click still counts.
    const work = activate((loaded) => setProgress(loaded));
    setProgress(0);
    const ok = await work;
    setProgress(null);
    setAi(await availability());
    say(ok ? 'Resúmenes activados.' : 'Chrome no pudo activar los resúmenes en este Mac.');
    summarize();
  };

  useKeys({
    1: () => go('hoy'), 2: () => go('cerrar'), 3: () => (popup ? null : go('guardadas')), 4: () => (popup ? null : go('ajustes')),
    z: undo, '?': () => !popup && dialog.current.showModal(),
  }, shortcuts);

  const pending = [...state.candidates, ...Object.values(state.items)].filter((entry) => entry.ai === 'pending').length;
  let notice = null;
  if (progress !== null) {
    notice = (
      <div class="notice"><p id="download">Descargando el modelo de Chrome…</p>
        <progress aria-labelledby="download" max="1" value={progress || undefined} /></div>
    );
  } else if (!ready && canActivate(ai)) {
    notice = (
      <div class="notice"><p>Chrome puede resumir tus páginas dentro de este Mac. Descarga su modelo una sola vez, varios GB.</p>
        {popup
          ? <Button onPress={() => ask({ type: 'show', view: 'ajustes' }).then(() => window.close())}>Ver en Ajustes</Button>
          : <button type="button" class="word" onClick={startAi}>Activar resúmenes</button>}</div>
    );
  } else if (ready && pending && route === 'cerrar') {
    notice = <p class="notice loading">{pending === 1 ? 'Falta 1 resumen.' : `Faltan ${pending} resúmenes.`}</p>;
  }

  // The lamp goes off when nothing is left for today.
  const night = route === 'hoy' && !openToday(state, Date.now()).length;
  useLayoutEffect(() => { document.documentElement.classList.toggle('night', night); }, [night]);

  // The message never covers what the table holds.
  useLayoutEffect(() => {
    if (!toast) return;
    const table = document.querySelector('.table')?.getBoundingClientRect();
    area.current.style.bottom = `${table ? Math.max(0, innerHeight - table.top) : 0}px`;
  });

  const shared = { state, shortcuts, popup, ready, notice };
  const counts = { hoy: openToday(state, Date.now()).length, cerrar: state.candidates.length };
  return (
    <>
      <header>
        {!popup && <span class="brand">Pestañas</span>}
        <nav aria-label="Secciones">
          {ROUTES.map((name) => (
            <a key={name} href={`#${name}`} aria-current={route === name ? 'page' : undefined} onClick={(event) => { event.preventDefault(); go(name); }}>
              {NAMES[name]}{counts[name] > 0 && <span class="count">{counts[name]}</span>}
              {name === 'ajustes' && !state.host.ok && state.host.error !== 'not_checked' && <span class="dot"><span class="sr">, Obsidian sin conectar</span></span>}
            </a>
          ))}
        </nav>
        {popup
          ? <Button quiet onPress={() => ask({ type: 'show', view: route }).then(() => window.close())}>Ver completa</Button>
          : <Button quiet keys={shortcuts && '?'} onPress={() => dialog.current.showModal()}>Atajos</Button>}
      </header>
      <main ref={main} tabIndex={-1}>
        {route !== 'ajustes' && hostFails(state) && <HostProblem state={state} sync={sync} band />}
        {route === 'hoy' && <Today {...shared} act={act} go={go} />}
        {route === 'cerrar' && <Review {...shared} close={close} choose={(keys, keep) => ask({ type: 'choose', keys, keep }).then(async () => setState(await load()))} scan={() => ask({ type: 'scan' }).then(summarize)} />}
        {route === 'guardadas' && <Saved {...shared} act={act} />}
        {route === 'ajustes' && <Settings {...shared} ask={ask} say={say} sync={sync} />}
      </main>
      <div class={`toast-area${route === 'guardadas' ? ' left' : ''}`} role="status" ref={area}>
        {toast && (
          <div class="toast"><span>{toast.text}</span>
            {toast.undo && <Button keys={shortcuts && 'Z'} onPress={undo}>Deshacer</Button>}</div>
        )}
      </div>
      {!popup && <Shortcuts dialog={dialog} />}
    </>
  );
}

load().then((state) => {
  render(<App first={state} />, document.body);
  performance.mark('ready');
});
