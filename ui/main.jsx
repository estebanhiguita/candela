import { render } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { activate, availability, canActivate, isReady, summarizePending } from '../extension/lib/ai.js';
import { hostFails, openToday, placeOf, UNDO_TIME } from '../extension/lib/items.js';
import { load } from '../extension/lib/store.js';
import { emptyMemory, LASTING } from '../extension/lib/memory.js';
import { loadCandela, suggested } from '../extension/lib/candela.js';
import { Tabs } from './address.jsx';
import { Her, useCandela } from './candela.jsx';
import { Current } from './current.jsx';
import { HostProblem } from './host.jsx';
import { Button, plural, useKeys, useReturn } from './kit.jsx';
import { IdleWatch, Memory, MemoryNotice, SleepReport, useFree } from './memory.jsx';
import { Review } from './review.jsx';
import { Saved } from './saved.jsx';
import { Settings } from './settings.jsx';
import { Today } from './today.jsx';

const popup = location.search === '?popup';
const NAMES = { hoy: 'Hoy', cerrar: 'Por cerrar', guardadas: 'Guardadas', memoria: 'Memoria', ajustes: 'Ajustes' };
const ROUTES = popup ? ['hoy', 'cerrar', 'memoria'] : Object.keys(NAMES);
document.documentElement.classList.toggle('popup', popup);

const FAREWELL = 'La lámpara ya no habla. Puedes activarla otra vez en Ajustes.';
const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);

const loadMemory = async () => ({ ...emptyMemory(), ...(await chrome.storage.session.get('memory')).memory });
const short = ({ state }) => state === 'tight' || state === 'limit';

function routeFrom(state, urgent = false) {
  const name = location.hash.slice(1);
  if (Object.hasOwn(NAMES, name)) return name;
  // The popup opens on what needs an answer.
  if (popup && urgent) return 'memoria';
  return popup && state.candidates.length ? 'cerrar' : 'hoy';
}

function Shortcuts({ dialog }) {
  const rows = [
    ['Cambiar de sección', '1', '2', '3', '4'], ['Memoria', 'M'], ['Deshacer lo último', 'Z'], ['Guardar y cerrar la lista', '⌘ ↵'],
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

function App({ first, firstMemory, firstCandela }) {
  const [memory, setMemory] = useState(firstMemory);
  const [state, setState] = useState(first);
  const [route, setRoute] = useState(() => routeFrom(first, Boolean(firstMemory.notice || firstMemory.report)));
  const [ai, setAi] = useState({ summarizer: 'unavailable', model: 'unavailable' });
  const [progress, setProgress] = useState(null);
  const [toast, setToast] = useState(null);
  // The tabs that could sleep, and what Candela asks of the section on screen.
  const [idle, setIdle] = useState(null);
  const [wish, setWish] = useState(null);
  const main = useRef();
  const dialog = useRef();
  const timer = useRef();
  const area = useRef();
  const spoke = useRef(false);
  const { shortcuts } = state.settings;
  const ready = isReady(ai);
  // Short of memory they would take too long: the page keeps its own description.
  const summaries = ready && !short(memory);

  /** `mood` is the face that Candela puts on when she is the one who tells it. */
  const say = useCallback((text, undo, time = undo ? UNDO_TIME : 6000, mood = 'glad') => {
    clearTimeout(timer.current);
    spoke.current = true;
    setToast({ text, undo, mood });
    timer.current = setTimeout(setToast, time, null);
  }, []);
  /** What was saved by hand, here, in another window or from the menu of a tab. */
  const tell = useCallback((news, undo, left) => {
    if (document.visibilityState !== 'visible') return;
    say(news.text, undo, undo ? Math.max(left, 6000) : news.trouble ? UNDO_TIME : 6000, news.trouble ? 'worry' : 'glad');
    // In another window it may go unnoticed: it is told again on the way back.
    if (document.hasFocus()) send({ type: 'seen', at: news.at });
  }, [say]);
  const last = useCallback(async () => {
    const reply = await send({ type: 'undoable' });
    const { undo, news } = reply?.value ?? {};
    if (news && !news.seen) tell(news, news.token && news.token === undo?.token ? undo.token : null, undo?.left);
    // The popup forgets everything when it closes, but the decision can still be undone.
    else if (undo && !spoke.current) say(news && news.token === undo.token ? news.text : 'Todavía puedes deshacer lo último.', undo.token, undo.left, 'calm');
  }, [say, tell]);
  const ask = useCallback(async (message) => {
    const reply = await send(message);
    if (reply?.ok) return { value: reply.value };
    say('No se pudo completar. No se perdió nada; inténtalo de nuevo.', null, undefined, 'worry');
    return null;
  }, [say]);
  const learn = (states) => {
    setAi(states);
    // The worker cannot ask Chrome, and saves pages by itself from the menu of a tab.
    chrome.storage.local.set({ summaries: isReady(states) });
  };
  const summarize = useCallback(async () => {
    // Chrome's model needs a lot of memory: it waits until there is enough.
    if (short(await loadMemory())) return;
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
      if (area === 'session' && changes.memory) {
        const { oldValue, newValue } = changes.memory;
        setMemory({ ...emptyMemory(), ...newValue });
        // Enough memory again, or nobody watching it any more.
        const free = ({ state, error } = {}) => state === 'calm' || LASTING.includes(error);
        if (oldValue && !free(oldValue) && free(newValue)) summarize();
      }
      if (area === 'session' && changes.saved?.newValue?.seen === false) tell(changes.saved.newValue, changes.saved.newValue.token, UNDO_TIME);
      if (area !== 'local' || !changes.state) return;
      const next = await load();
      setState(next);
      if ([...next.candidates, ...Object.values(next.items)].some((entry) => entry.ai === 'pending')) summarize();
    };
    const hash = async () => {
      setRoute(routeFrom(await load()));
      main.current.focus();
    };
    chrome.storage.onChanged.addListener(change);
    addEventListener('hashchange', hash);
    availability().then(learn);
    last();
    send({ type: 'opened' }).then(summarize);
    send({ type: 'memory' });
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
    const { done, opened, kept } = reply.value;
    if (!done) say('Ya no se puede deshacer. Búscala en Guardadas.', null, undefined, 'worry');
    else {
      const parts = [];
      if (opened) parts.push(`${plural(opened, 'pestaña abierta', 'pestañas abiertas')} otra vez.`);
      if (kept === 1) parts.push('Sigue guardada una, porque su página todavía puede cerrarse.');
      if (kept > 1) parts.push(`Siguen guardadas ${kept}, porque sus páginas todavía pueden cerrarse.`);
      say(parts.join(' ') || 'Deshecho.');
    }
  };
  const close = async (chosen, keep) => {
    const reply = await ask({
      type: 'close', waitForSummary: summaries, keep: keep.map((c) => c.key),
      approved: chosen.map(({ key, tabIds }) => ({ key, tabIds })),
    });
    await closed(reply);
  };
  const closed = async (reply) => {
    if (!reply) return;
    const { closed, kept, handled, undo: token } = reply.value;
    const parts = [];
    if (closed) parts.push(`${plural(closed, 'pestaña guardada y cerrada', 'pestañas guardadas y cerradas')}.`);
    if (kept) parts.push(`${plural(kept, 'sigue abierta porque cambió', 'siguen abiertas porque cambiaron')}.`);
    if (handled) parts.push(`${plural(handled, 'ya se había atendido', 'ya se habían atendido')} en otra ventana.`);
    if (closed && hostFails(await load())) parts.push(`Aún no llegan a ${placeOf(await load()) === 'obsidian' ? 'Obsidian' : 'tus notas'}.`);
    say(parts.join(' ') || 'Todas siguen abiertas.', token, undefined, closed && !kept ? 'glad' : 'calm');
    summarize();
  };
  const sync = async () => {
    const reply = await ask({ type: 'sync' });
    if (!reply) return;
    const now = await load();
    const place = placeOf(now);
    const ours = place === 'obsidian' ? ['Obsidian está conectado.', 'Obsidian sigue sin recibir tus páginas.'] : ['Tus notas están conectadas.', 'Tus notas siguen sin recibir tus páginas.'];
    if (place === 'none' && reply.value) say('El programa local responde. No guarda notas, como elegiste.');
    else if (reply.value) say(ours[0]);
    else if (place === 'none' && now.host.error !== 'not_installed') say('El programa local no respondió bien. Lo guardado sigue aquí.', null, undefined, 'worry');
    else if (now.host.error === 'not_installed' && !hostFails(now)) say('El programa local no está instalado. Lo guardado sigue aquí.', null, undefined, 'calm');
    else say(ours[1], null, undefined, 'worry');
  };
  const startAi = async () => {
    // Called before anything else, while the click still counts.
    const work = activate((loaded) => setProgress(loaded));
    setProgress(0);
    const ok = await work;
    setProgress(null);
    learn(await availability());
    say(ok ? 'Resúmenes activados.' : 'Chrome no pudo activar los resúmenes en este Mac.', null, undefined, ok ? 'glad' : 'worry');
    summarize();
  };

  useKeys({
    1: () => go('hoy'), 2: () => go('cerrar'), 3: () => (popup ? null : go('guardadas')), 4: () => (popup ? null : go('ajustes')),
    m: () => go('memoria'), z: undo, '?': () => !popup && dialog.current.showModal(),
  }, shortcuts);

  useReturn(() => {
    send({ type: 'returned' });
    last();
  });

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
    notice = <p class="notice loading">{pending === 1 ? 'Falta 1 resumen.' : `Faltan ${pending} resúmenes.`}{short(memory) && ' Seguirán cuando el Mac tenga memoria.'}</p>;
  }

  // The tab strip tells it too, without taking the owner anywhere.
  useEffect(() => {
    document.title = memory.notice ? 'Tu Mac va justo de memoria' : memory.report ? 'Se durmieron pestañas' : 'Candela';
  }, [memory.notice, memory.report]);

  const free = useFree({ ask, say, closed, summaries });
  /** What Candela offers is always something that can already be done here. */
  const perform = ({ run, arg }) => {
    if (run === 'go') go(arg);
    if (run === 'undo') return undo();
    if (run === 'sync') return sync();
    if (run === 'quiet') return ask({ type: 'quiet' });
    if (run === 'free') return free.sleep(suggested(idle))();
    if (run === 'today') return act(state.items[arg], 'today', 'Ya está en Hoy.');
    if (run === 'front' || run === 'gather') setWish({ run, arg });
    if (run === 'remove') say(FAREWELL);
    // She is back: the farewell no longer holds.
    if (run === 'back') setToast((now) => (now?.text === FAREWELL ? null : now));
    if (run === 'full') return chrome.storage.session.set({ tour: true }).then(() => ask({ type: 'show', view: 'hoy' })).then(() => window.close());
    return undefined;
  };
  const her = useCandela({ first: firstCandela, route, state, memory, idle, news: toast, busy: free.work === 'sleep', popup, perform });
  const { shown, asleep } = her.candela;
  useLayoutEffect(() => {
    if (shown) document.documentElement.dataset.candela = asleep ? 'asleep' : 'awake';
    else delete document.documentElement.dataset.candela;
  }, [shown, asleep]);

  // The lamp goes off when nothing is left for today.
  const night = route === 'hoy' && !openToday(state, Date.now()).length;
  useLayoutEffect(() => { document.documentElement.classList.toggle('night', night); }, [night]);

  // The message never covers what the table holds.
  useLayoutEffect(() => {
    if (!toast) return;
    const table = [...document.querySelectorAll('.table.foot'), ...document.querySelectorAll('.table')].find((el) => el.offsetHeight)?.getBoundingClientRect();
    area.current.style.bottom = `${table ? Math.max(0, innerHeight - table.top) : 0}px`;
  });

  const shared = { state, memory, go, shortcuts, popup, ready, notice, wish, granted: () => setWish(null) };
  const counts = { hoy: openToday(state, Date.now()).length, cerrar: state.candidates.length };
  return (
    <Tabs.Provider value={{ ask, say, popup }}>
      <Her.Provider value={shown ? her : null}>
      {popup && <Current state={state} ask={ask} />}
      <header>
        {!popup && <span class="brand">Candela</span>}
        <nav aria-label="Secciones">
          {ROUTES.map((name) => (
            <a key={name} href={`#${name}`} aria-current={route === name ? 'page' : undefined} onClick={(event) => { event.preventDefault(); go(name); }}>
              {NAMES[name]}{counts[name] > 0 && <span class="count">{counts[name]}</span>}
              {name === 'ajustes' && hostFails(state) && <span class="dot"><span class="sr">, {placeOf(state) === 'obsidian' ? 'Obsidian' : 'notas'} sin conectar</span></span>}
            </a>
          ))}
        </nav>
        {popup
          ? <Button quiet onPress={() => ask({ type: 'show', view: route }).then(() => window.close())}>Ver completa</Button>
          : <Button quiet keys={shortcuts && '?'} onPress={() => dialog.current.showModal()}>Atajos</Button>}
      </header>
      <main ref={main} tabIndex={-1}>
        {memory.report && <SleepReport memory={memory} ask={ask} />}
        {route !== 'memoria' && memory.notice > 0 && her.awake && <IdleWatch memory={memory} ask={ask} onIdle={setIdle} />}
        {route !== 'memoria' && memory.notice > 0 && !her.tells('memory') && <MemoryNotice memory={memory} ask={ask} say={say} closed={closed} summaries={summaries} go={go} />}
        {route !== 'ajustes' && hostFails(state) && !her.tells('obsidian') && <HostProblem state={state} sync={sync} band />}
        {route === 'hoy' && <Today {...shared} act={act} />}
        {route === 'cerrar' && <Review {...shared} close={close} choose={(keys, keep) => ask({ type: 'choose', keys, keep }).then(async () => setState(await load()))} scan={() => ask({ type: 'scan' }).then(summarize)} />}
        {route === 'guardadas' && <Saved {...shared} act={act} />}
        {route === 'memoria' && <Memory {...shared} summaries={summaries} ask={ask} say={say} closed={closed} onIdle={setIdle} />}
        {route === 'ajustes' && <Settings {...shared} her={her} ask={ask} say={say} sync={sync} />}
      </main>
      <div class={`toast-area${route === 'guardadas' ? ' left' : ''}`} role={her.tellsNews ? undefined : 'status'} ref={area}>
        {toast && !her.tellsNews && (
          <div class="toast"><span>{toast.text}</span>
            {toast.undo && <Button keys={shortcuts && 'Z'} onPress={undo}>Deshacer</Button>}</div>
        )}
      </div>
      <p class="sr" role="status">{her.awake || her.talking ? her.spoken : ''}</p>
      {!popup && <Shortcuts dialog={dialog} />}
      </Her.Provider>
    </Tabs.Provider>
  );
}

Promise.all([load(), loadMemory(), loadCandela()]).then(([state, memory, candela]) => {
  render(<App first={state} firstMemory={memory} firstCandela={candela} />, document.body);
  performance.mark('ready');
});
