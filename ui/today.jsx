import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { worked as workedToday } from '../extension/lib/candela.js';
import { isPending, morning, openToday, week } from '../extension/lib/items.js';
import { Address } from './address.jsx';
import { Candela, Sill } from './candela.jsx';
import { Button, calm, effort, inWords, plural, postponed, shape, useKeys, useSlide, waited } from './kit.jsx';

/** Where the solved book goes: done and archived to the left, postponed to the right. */
const AWAY = { done: '-115%', release: '-115%', snooze: '75%' };

const size = (title) => (title.length > 110 ? 'longest' : title.length > 60 ? 'long' : '');

/** The pages of the day. The book on top is the one being decided. */
function Pile({ items: current, act, settings, popup, notice, wish, granted, children }) {
  const { shortcuts } = settings;
  const [order, setOrder] = useState(() => current.map((item) => item.id));
  // What is on screen while a book leaves, even if the state already moved on.
  const [leaving, setLeaving] = useState(null);
  const known = order.map((id) => current.find((item) => item.id === id)).filter(Boolean);
  // A book that comes back after undoing goes on top.
  const items = leaving ?? [...current.filter((item) => !order.includes(item.id)), ...known];
  const [item] = items;
  const opened = item.touchedAt > item.proposedAt;
  const say = useRef();
  const stack = useRef();
  const refocus = useRef('');
  useSlide(stack);

  const decide = async (action, text) => {
    if (leaving) return;
    refocus.current = say.current.contains(document.activeElement) ? 'say' : stack.current.contains(document.activeElement) ? 'stack' : '';
    const book = stack.current.querySelector('.book');
    setLeaving(items);
    const [ok, move] = await Promise.all([
      act(item, action, text),
      calm() ? null : book.animate(
        [{ transform: 'none', opacity: 1 }, { transform: `translateX(${AWAY[action]})`, opacity: 0 }],
        { duration: 420, easing: 'cubic-bezier(.6,0,.3,1)', fill: 'forwards' },
      ).finished,
    ]);
    move?.cancel();
    setLeaving(null);
    if (!ok) refocus.current = '';
  };
  const onTop = (next, focus = '') => {
    if (leaving) return;
    refocus.current = focus;
    setOrder(next.map((entry) => entry.id));
  };
  const turn = (step, focus) => items.length > 1 && onTop(step > 0 ? [...items.slice(1), item] : [items.at(-1), ...items.slice(0, -1)], focus);

  // Candela was told to put one on top.
  useEffect(() => {
    if (wish?.run !== 'front') return;
    const wanted = items.find((entry) => entry.id === wish.arg);
    if (wanted) onTop([wanted, ...items.filter((other) => other !== wanted)]);
    granted();
  }, [wish]);

  useLayoutEffect(() => {
    if (!refocus.current || leaving) return;
    (refocus.current === 'say' ? say.current.querySelector('.go') : stack.current.querySelector('.face')).focus({ preventScroll: true });
    refocus.current = '';
  }, [item.id, leaving]);

  // After the last book the keyboard continues from the start of the screen.
  useEffect(() => () => {
    if (refocus.current) requestAnimationFrame(() => document.activeElement === document.body && document.querySelector('main').focus({ preventScroll: true }));
  }, []);

  const start = () => act(item, 'open');
  const address = (entry) => <Address key={entry.id} keys={entry.keys} url={entry.url} title={entry.title} open={() => act(entry, 'open')} />;
  // Not while the focus is on something else, such as the menu.
  const here = (action) => () => {
    const el = document.activeElement;
    // Nor on the address of a book further down.
    if (el.closest('.stack li:not(:first-child)')) return;
    if (el === document.body || el.matches('main') || el.closest('.say, .stack, .candela')) action();
  };
  const done = () => decide('done', 'Marcada como hecha.');
  const later = () => decide('snooze', postponed(settings));
  const archive = () => decide('release', 'Quedó en el archivo.');
  useKeys({
    Enter: here(start), e: here(done), p: here(later), s: here(archive),
    ArrowRight: () => turn(1), ArrowLeft: () => turn(-1),
  }, shortcuts);

  const onTabKey = (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    turn(step, 'stack');
  };

  const title = item.task || item.title;
  return (
    <>
      <div class="say" ref={say} id="page" role="tabpanel" aria-labelledby={`tab-${item.id}`}>
        <h1 class={size(title)}>{title}</h1>
        {item.summary && <p class="lead">{item.summary}</p>}
        {item.noSummary && <p class="small">{item.summary ? 'Sin resumen: es la descripción que trae la página.' : 'Sin resumen ni descripción.'}</p>}
        <p><b>{effort(item)}</b> en {address(item)}</p>
        {item.task && <p class="small clip">{item.title}</p>}
        <div class="acts">
          <Button primary={!opened} keys="Enter" onPress={start}>{opened ? 'Abrirla otra vez' : 'Abrirla ahora'}</Button>
          <Button primary={opened} keys={shortcuts && 'E'} onPress={done}>Ya está</Button>
          <Button keys={shortcuts && 'P'} onPress={later}>En 3 días</Button>
          <Button keys={shortcuts && 'S'} onPress={archive}>Archivar</Button>
        </div>
        {notice}
      </div>
      <div class="scene">
        {/* A list of tabs may only hold tabs, and each book also has its address. */}
        <div role="tablist" aria-orientation="vertical" aria-label="La pila de hoy" aria-owns={items.map((entry) => `tab-${entry.id}`).join(' ')} />
        <ul class="stack" ref={stack} onKeyDown={onTabKey}>
          {items.map((entry, at) => (
            <li key={entry.id} data-slide={entry.id} style={shape(entry.id, entry.minutes, popup || items.length > 4 ? 13 : 1, items.length - at)}>
              <div class={`book ${entry.kind}`}>
                <button
                  type="button" role="tab" id={`tab-${entry.id}`} aria-controls="page" aria-selected={at === 0} tabIndex={at === 0 ? 0 : -1}
                  class="face" aria-describedby={`when-${entry.id}`} onClick={() => at > 0 && onTop([entry, ...items.filter((other) => other !== entry)], 'stack')}
                >
                  <span class="name">{entry.task || entry.title}</span>
                </button>
                {address(entry)}
                <span class="aside" id={`when-${entry.id}`}>{waited(entry.createdAt)}</span>
              </div>
            </li>
          ))}
        </ul>
        <Candela popup={popup} />
      </div>
      {children}
    </>
  );
}

function Week({ state }) {
  const { closed, done, minutes } = week(state, Date.now());
  if (!closed && !done) return null;
  return (
    <p class="week">
      En los últimos siete días {closed ? <>cerraste {plural(closed, 'página', 'páginas')}</> : null}
      {closed && done ? ' y ' : null}
      {done ? <>terminaste {done}, unos {plural(minutes, 'minuto', 'minutos')}</> : null}.
    </p>
  );
}

/** What the next morning brings, or how pages get here when there are none. */
function tomorrow(state, now, worked) {
  const { morningHour } = state.settings;
  const next = morning(now, morningHour, 1);
  const ready = Object.values(state.items).filter((item) => isPending(item) && item.snoozeUntil <= next).length;
  if (!ready) return 'Las páginas que guardes llegan aquí por la mañana, hasta tres cada día.';
  const day = new Date(next).getDate() === new Date(now).getDate() ? 'Hoy' : 'Mañana';
  const amount = (worked ? ['otra', 'otras dos', 'otras tres'] : ['una', 'dos', 'tres'])[Math.min(ready, 3) - 1];
  return `${day} a ${morningHour === 1 ? 'la' : 'las'} ${morningHour} hay ${amount} sobre la mesa.`;
}

function Night({ state, go, popup, notice, children }) {
  const now = Date.now();
  const worked = workedToday(state, now);
  const saved = Object.values(state.items).some(isPending);
  return (
    <>
      <div class="say">
        <h1>{worked ? 'Terminaste la pila, apaga la luz' : 'Hoy no hay nada en la pila'}</h1>
        <p class="lead">{tomorrow(state, now, worked)}</p>
        <div class="acts">
          {state.candidates.length > 0 && <Button primary keys={state.settings.shortcuts && '2'} onPress={() => go('cerrar')}>Revisar y cerrar {state.candidates.length}</Button>}
          {saved && <Button primary={!state.candidates.length} onPress={() => go('guardadas')}>Elegir en Guardadas</Button>}
        </div>
        {notice}
      </div>
      <div class="scene"><Candela popup={popup} /></div>
      {children}
    </>
  );
}

export function Today({ state, act, go, shortcuts, popup, notice, wish, granted }) {
  const items = openToday(state, Date.now());
  const waiting = state.candidates.length;
  const [announce, setAnnounce] = useState('');
  const count = items.length;
  const before = useRef(count);
  useEffect(() => {
    if (count < before.current) setAnnounce(count ? `${count === 1 ? 'Queda una' : `Quedan ${inWords(count)}`} en la pila. Sigue: ${items[0].task || items[0].title}` : 'No queda nada para hoy.');
    before.current = count;
  }, [count]);
  const table = (
    <div class="table">
      {count > 0 && waiting > 0 && <Button keys={shortcuts && '2'} onPress={() => go('cerrar')}>Revisar y cerrar {plural(waiting, 'olvidada', 'olvidadas')}</Button>}
      {!popup && <Week state={state} />}
    </div>
  );
  return (
    <div class="today">
      <p class="sr" role="status">{announce}</p>
      {count
        ? <Pile items={items} act={act} settings={state.settings} popup={popup} notice={notice} wish={wish} granted={granted}>{table}</Pile>
        : <Night state={state} go={go} popup={popup} notice={notice}>{table}</Night>}
      {popup && <Sill />}
    </div>
  );
}
