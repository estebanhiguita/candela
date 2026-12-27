import { useMemo, useRef, useState } from 'preact/hooks';
import { isPending, openToday, returnsOn } from '../extension/lib/items.js';
import { hostOf } from '../extension/lib/url.js';
import { Button, Choice, Empty, Kind, KIND, longDate, moveRow, plural, postponed, shortDate, useKeepFocus, useKeys, useMedia, useSlide } from './kit.jsx';

const REASON = {
  ignored: 'Archivada tras 30 días sin atenderla.', released: 'La soltaste.',
  deleted: 'La borraste de la nota.', moved: 'La moviste en Obsidian.',
};
const STATES = {
  pendientes: isPending,
  hechas: (item) => item.done,
  archivo: (item) => item.archived && !item.done,
};
const PAGE = 100;
const STAYS = ['snooze', 'today'];
const BROUGHT = 'Ya está en Hoy.';

/** Ignores accents and letter case. */
const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** `back` is the day a postponed page returns; `today` says whether it is already in Hoy. */
function Details({ item, back, today, act, settle, settings, shortcuts }) {
  return (
    <>
      <p class="where">{item.task && <span>{item.title}</span>}<span>{hostOf(item.url)}</span><span>{item.minutes} min</span></p>
      {item.summary && <p>{item.summary}</p>}
      {item.noSummary && <p class="soft small">{item.summary ? 'Sin resumen: es la descripción que trae la página.' : 'Sin resumen ni descripción.'}</p>}
      {item.archived && REASON[item.reason] && <p class="soft small">{REASON[item.reason]}</p>}
      {back > 0 && <p class="small">Pospuesta. Vuelve a partir del <b>{longDate(back)}</b>.</p>}
      {today && <p class="small">Está en Hoy.</p>}
      <div class="actions">
        <Button primary hint="↵" onPress={() => act(item, 'open')}>Reabrir</Button>
        {isPending(item)
          ? (
            <>
              <Button hint={shortcuts && 'E'} keys="E" onPress={() => settle(item, 'done', 'Marcada como hecha.')}>Ya está</Button>
              {!back && <Button hint={shortcuts && 'P'} keys="P" onPress={() => settle(item, 'snooze', postponed(settings))}>Posponer 3 días</Button>}
              {!today && <Button hint={shortcuts && 'H'} keys="H" onPress={() => settle(item, 'today', BROUGHT)}>Traer a hoy</Button>}
              <Button hint={shortcuts && 'S'} keys="S" onPress={() => settle(item, 'release', 'Quedó en el archivo.')}>Soltar</Button>
            </>
          )
          : <Button hint={shortcuts && 'V'} keys="V" onPress={() => settle(item, 'restore', 'Volvió a pendientes.')}>Volver a pendientes</Button>}
      </div>
    </>
  );
}

export function Saved({ state, act, shortcuts }) {
  const { settings } = state;
  const [text, setText] = useState('');
  const [status, setStatus] = useState('pendientes');
  const [kind, setKind] = useState('todas');
  const [active, setActive] = useState(null);
  const [limit, setLimit] = useState(PAGE);
  const input = useRef();
  const root = useRef();
  const wide = useMedia('(min-width: 860px)');
  useSlide(root);
  const keepFocus = useKeepFocus(root);

  const all = useMemo(() => Object.values(state.items)
    .sort((a, b) => b.touchedAt - a.touchedAt)
    .map((item) => ({ item, text: fold(`${item.title} ${item.task} ${item.summary} ${hostOf(item.url)}`) })), [state.items]);
  const words = fold(text).split(/\s+/).filter(Boolean);
  const matches = all.filter((entry) => words.every((word) => entry.text.includes(word))).map((entry) => entry.item);
  const inState = matches.filter(STATES[status]);
  const list = kind === 'todas' ? inState : inState.filter((item) => item.kind === kind);
  const at = Math.max(0, list.findIndex((item) => item.id === active));
  const current = wide ? list[at] : list.find((item) => item.id === active);
  const reset = (change) => (value) => { change(value); setLimit(PAGE); };

  const now = Date.now();
  const back = (item) => (isPending(item) ? returnsOn(item, now, settings.morningHour) : 0);
  const today = new Set(openToday(state, now).map((item) => item.id));

  const settle = (item, action, message) => {
    const place = list.indexOf(item);
    // The next page takes its place in the panel, unless this one stays in the list.
    if (wide && !STAYS.includes(action)) setActive((list[place + 1] ?? list[place - 1])?.id ?? null);
    return act(item, action, message);
  };
  const decide = (action, message) => async () => {
    // Letters act only on the row that has the focus, never on one merely shown.
    const id = document.activeElement?.closest('[data-slide]')?.dataset.slide;
    const item = list.find((entry) => entry.id === id);
    if (!item || isPending(item) !== (action !== 'restore')) return;
    if ((action === 'snooze' && back(item)) || (action === 'today' && today.has(item.id))) return;
    await settle(item, action, message);
  };
  useKeys({
    '/': () => input.current.focus(),
    e: decide('done', 'Marcada como hecha.'),
    p: decide('snooze', postponed(settings)),
    h: decide('today', BROUGHT),
    s: decide('release', 'Quedó en el archivo.'),
    v: decide('restore', 'Volvió a pendientes.'),
  }, shortcuts);

  return (
    <div class="saved">
      <div class="head">
        <h1 class="sr">Guardadas</h1>
        <div class="search">
          <input
            ref={input} type="search" value={text} placeholder="Buscar en lo guardado" aria-label="Buscar en lo guardado"
            aria-keyshortcuts="/" onInput={(event) => reset(setText)(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowDown') return;
              event.preventDefault();
              root.current?.querySelector('[data-row]')?.focus();
            }}
          />
          {shortcuts && !text && <kbd aria-hidden="true">/</kbd>}
        </div>
        <div class="tools">
          <Choice label="Estado" value={status} onChange={reset(setStatus)} options={[
            ['pendientes', 'Pendientes', matches.filter(STATES.pendientes).length],
            ['hechas', 'Hechas', matches.filter(STATES.hechas).length],
            ['archivo', 'Archivo', matches.filter(STATES.archivo).length]]} />
          <Choice label="Tipo" value={kind} onChange={reset(setKind)} options={[
            ['todas', 'Todas'], ...Object.entries(KIND).map(([id, name]) => [id, name, inState.filter((i) => i.kind === id).length])]} />
        </div>
      </div>
      <p class="sr" role="status">{plural(list.length, 'resultado', 'resultados')}</p>
      {list.length === 0
        ? (
          <Empty title={words.length || kind !== 'todas' ? 'Nada coincide' : 'No hay nada aquí'}>
            <p class="soft">{words.length || kind !== 'todas'
              ? 'Prueba con otra palabra o quita los filtros.'
              : 'Las páginas que cierres desde Por cerrar quedan guardadas aquí.'}</p>
            {(words.length > 0 || kind !== 'todas') && <Button onPress={() => { setText(''); setKind('todas'); input.current.focus(); }}>Quitar filtros</Button>}
          </Empty>
        )
        : (
          <div class="split">
            <div class="list" ref={root} onKeyDown={moveRow} {...keepFocus}>
              <ul>
                {list.slice(0, limit).map((item) => {
                  const open = current?.id === item.id;
                  return (
                    <li key={item.id} data-slide={item.id} class={`row${open ? ' current' : ''}`}>
                      <button
                        type="button" data-row class="pick" aria-expanded={wide ? undefined : open} aria-current={wide && open ? 'true' : undefined}
                        onFocus={() => wide && setActive(item.id)}
                        onClick={() => setActive(!wide && open ? null : item.id)}
                        onDblClick={() => wide && act(item, 'open')}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' || event.repeat || event.metaKey) return;
                          event.preventDefault();
                          act(item, 'open');
                        }}
                      >
                        <span class="name">{item.task || item.title}</span>
                        <span class="host">{hostOf(item.url)}</span>
                        {back(item) > 0 && <span class="when"><span class="sr">Vuelve el </span>{shortDate(back(item))}</span>}
                        {today.has(item.id) && <span class="when">Hoy</span>}
                        <Kind kind={item.kind} />
                      </button>
                      {!wide && open && <div class="inline"><Details item={item} back={back(item)} today={today.has(item.id)} act={act} settle={settle} settings={settings} shortcuts={false} /></div>}
                    </li>
                  );
                })}
              </ul>
              {list.length > limit && <Button onPress={() => setLimit(limit + PAGE)}>Mostrar más</Button>}
            </div>
            {wide && current && (
              <aside class={`preview ${current.kind}`} aria-label="Página elegida" data-slide={current.id}>
                <Kind kind={current.kind} />
                <h2>{current.task || current.title}</h2>
                <Details item={current} back={back(current)} today={today.has(current.id)} act={act} settle={settle} settings={settings} shortcuts={shortcuts} />
              </aside>
            )}
          </div>
        )}
    </div>
  );
}
