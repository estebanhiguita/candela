import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { isPending, openToday, week } from '../extension/lib/items.js';
import { hostOf } from '../extension/lib/url.js';
import { Button, calm, Empty, Kind, KIND, plural, postponed, useKeys } from './kit.jsx';

const LEAVE = 240;


/**
 * The pages of the day as sheets of a card index: the one in front can be read
 * and decided, the others show their tab behind it.
 */
function Deck({ items: current, act, settings }) {
  const { shortcuts } = settings;
  const [front, setFront] = useState(current[0].id);
  // What is on screen while a sheet leaves, even if the state already moved on.
  const [leaving, setLeaving] = useState(null);
  const items = leaving ?? current;
  const sheet = useRef();
  const refocus = useRef(false);
  const at = Math.max(0, items.findIndex((item) => item.id === front));
  const item = items[at];
  const opened = item.touchedAt > item.proposedAt;

  const decide = async (action, text) => {
    if (leaving) return;
    refocus.current = sheet.current.contains(document.activeElement);
    const box = sheet.current;
    setLeaving(items);
    const ok = await Promise.all([
      act(item, action, text),
      calm() ? null : box.animate(
        [{ transform: 'none', opacity: 1 }, { transform: `translateY(${action === 'done' ? -36 : 36}px)`, opacity: 0 }],
        { duration: LEAVE, easing: 'ease-in', fill: 'forwards' },
      ).finished,
    ]);
    ok[1]?.cancel();
    setLeaving(null);
    if (ok[0]) setFront((items[at + 1] ?? items[at - 1])?.id);
    else refocus.current = false;
  };
  // A sheet that comes back after undoing goes to the front.
  const known = useRef(current);
  useLayoutEffect(() => {
    const back = current.find((entry) => !known.current.some((old) => old.id === entry.id));
    if (back) setFront(back.id);
    known.current = current;
  }, [current.map((entry) => entry.id).join()]);

  const start = () => act(item, 'open');
  const turn = (step) => setFront(items[(at + step + items.length) % items.length].id);

  useLayoutEffect(() => {
    if (!refocus.current || leaving) return;
    refocus.current = false;
    sheet.current.querySelector('.primary')?.focus();
  }, [item.id, leaving]);

  // Not while the focus is on something else, such as the menu.
  const here = (action) => () => {
    const el = document.activeElement;
    if (el === document.body || el.matches('main') || el.closest('.deck')) action();
  };
  useKeys({
    Enter: here(start),
    e: here(() => decide('done', 'Marcada como hecha.')),
    p: here(() => decide('snooze', postponed(settings))),
    s: here(() => decide('release', 'Quedó en el archivo.')),
    ArrowRight: () => turn(1),
    ArrowLeft: () => turn(-1),
  }, shortcuts);

  const onTabKey = (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (at + step + items.length) % items.length;
    setFront(items[next].id);
    event.currentTarget.children[next].focus();
  };

  return (
    <section class="deck" aria-label="Páginas de hoy" style={{ '--n': items.length }}>
      <div class="tabs" role="tablist" aria-label="Páginas de hoy" onKeyDown={onTabKey}>
        {items.map((entry, index) => (
          <button
            key={entry.id} type="button" role="tab" id={`tab-${entry.id}`} aria-controls="sheet"
            aria-selected={index === at} tabIndex={index === at ? 0 : -1}
            class={`tab ${entry.kind}`} onClick={() => setFront(entry.id)}
          >
            <b>{KIND[entry.kind]}</b> <span>{entry.title}</span>
          </button>
        ))}
      </div>
      {items.length > 1 && <div class="behind" aria-hidden="true">{items.slice(1).map((entry) => <i key={entry.id} />)}</div>}
      <article ref={sheet} id="sheet" class={`sheet ${item.kind}`} role="tabpanel" aria-labelledby={`tab-${item.id}`}>
        <h2>{item.task || item.title}</h2>
        <p class="where">
          {item.task && <span>{item.title}</span>}
          <span>{hostOf(item.url)}</span>
          <span>{item.minutes} min</span>
        </p>
        {item.summary && <p class="lead">{item.summary}</p>}
        {item.noSummary && <p class="soft small">Sin resumen: es la descripción que trae la página.</p>}
        <div class="actions">
          <Button primary={!opened} hint="↵" onPress={start}>{opened ? 'Abrir otra vez' : 'Hacer ahora'}</Button>
          <Button primary={opened} hint={shortcuts && 'E'} keys="E" onPress={() => decide('done', 'Marcada como hecha.')}>Ya está</Button>
          <Button hint={shortcuts && 'P'} keys="P" onPress={() => decide('snooze', postponed(settings))}>Posponer 3 días</Button>
          <Button hint={shortcuts && 'S'} keys="S" onPress={() => decide('release', 'Quedó en el archivo.')}>Soltar</Button>
        </div>
      </article>
    </section>
  );
}

function Week({ state }) {
  const { closed, done, minutes } = week(state, Date.now());
  if (!closed && !done) return null;
  return (
    <p class="week">
      En los últimos siete días {closed ? <>cerraste <b>{plural(closed, 'página', 'páginas')}</b></> : null}
      {closed && done ? ' y ' : null}
      {done ? <>terminaste <b>{done}</b>, unos <b>{plural(minutes, 'minuto', 'minutos')}</b></> : null}.
    </p>
  );
}

export function Today({ state, act, go, shortcuts, popup, notice }) {
  const items = openToday(state, Date.now());
  const waiting = state.candidates;
  const saved = Object.values(state.items).some(isPending);
  const [announce, setAnnounce] = useState('');
  const count = items.length;
  const before = useRef(count);
  useEffect(() => {
    if (count < before.current) setAnnounce(count ? `Quedan ${count}. Sigue: ${items[0].task || items[0].title}` : 'No queda nada para hoy.');
    before.current = count;
  }, [count]);

  return (
    <div class="today">
      <div class="today-main">
        <h1 class={count ? 'title' : 'sr'}>{count ? `Para hoy, unos ${plural(items.reduce((sum, i) => sum + i.minutes, 0), 'minuto', 'minutos')}` : 'Hoy'}</h1>
        {notice}
        {count
          ? <Deck items={items} act={act} settings={state.settings} />
          : (
            <Empty title={waiting.length ? 'Nada pendiente para hoy' : 'Todo al día'}>
              <p class="soft">Cada mañana aparecen aquí hasta tres de tus páginas guardadas.{saved && ' También puedes traer una ahora.'}</p>
              {saved && <Button onPress={() => go('guardadas')}>Elegir en Guardadas</Button>}
            </Empty>
          )}
        <p class="sr" role="status">{announce}</p>
        {!popup && <Week state={state} />}
      </div>
      {waiting.length > 0 && (
        <aside class="pile" aria-label="Por cerrar">
          <h2>{plural(waiting.length, 'página olvidada', 'páginas olvidadas')}</h2>
          {!popup && (
            <ul>
              {waiting.slice(0, 5).map((c) => <li key={c.key}><Kind kind={c.kind} /><span>{c.title}</span></li>)}
              {waiting.length > 5 && <li class="soft">y {waiting.length - 5} más</li>}
            </ul>
          )}
          <Button primary={!count} hint={shortcuts && '2'} keys="2" onPress={() => go('cerrar')}>Revisar y cerrar</Button>
        </aside>
      )}
    </div>
  );
}
