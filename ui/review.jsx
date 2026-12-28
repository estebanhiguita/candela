import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { hostOf } from '../extension/lib/url.js';
import { Address } from './address.jsx';
import { Candela, Her, Sill } from './candela.jsx';
import { Button, Choice, effort, inWords, KIND, moveRow, plural, shape, SIDE, useKeepFocus, useKeys, useMedia, useSlide, waited } from './kit.jsx';

const tabsIn = (list) => list.reduce((sum, c) => sum + c.tabIds.length, 0);

/** Sites with several pages get their own group; the rest share one. */
function group(list, by) {
  if (by === 'pila') return [{ id: 'pila', name: 'La pila', list }];
  const groups = new Map();
  const add = (id, name, entry) => {
    if (!groups.has(id)) groups.set(id, { id, name, list: [] });
    groups.get(id).list.push(entry);
  };
  if (by === 'tipo') {
    for (const kind of Object.keys(KIND)) for (const c of list) if (c.kind === kind) add(kind, KIND[kind], c);
    return [...groups.values()];
  }
  const counts = Map.groupBy(list, (c) => hostOf(c.url));
  for (const c of list) {
    const host = hostOf(c.url);
    if (counts.get(host).length > 1) add(host, host.replace(/^www\./, ''), c);
  }
  for (const c of list) if (counts.get(hostOf(c.url)).length === 1) add('otros', groups.size ? 'Otros sitios' : 'Un sitio cada una', c);
  return [...groups.values()];
}

/** A pile of its own, standing on a shelf, with one word to leave it all open. */
function Shelf({ name, list, onToggle, children }) {
  const all = list.every((c) => c.keep);
  return (
    <section class="shelf" aria-label={name}>
      <div class="shelf-name">
        <h2>{name}<span class="count">{list.length}</span></h2>
        <Button quiet aria-label={all ? `Cerrar todas las de ${name}` : `Dejar abiertas todas las de ${name}`} onPress={() => onToggle(list, !all)}>
          {all ? 'Cerrar todas' : 'Dejar abiertas'}</Button>
      </div>
      {children}
    </section>
  );
}

function Summary({ entry, working }) {
  const waiting = entry.ai === 'pending' && working;
  return (
    <>
      {entry.summary && <p class="lead">{entry.summary}</p>}
      {waiting
        ? <p class="loading">Resumiendo esta página…</p>
        : entry.noSummary && <p>{entry.summary ? 'Sin resumen: es la descripción que trae la página.' : 'Sin resumen ni descripción.'}</p>}
      {entry.trimmed && <p>Se guarda sin la clave de acceso que trae su dirección; al reabrirla puede pedirte entrar.</p>}
      {entry.tabIds?.length > 1 && <p>Está abierta {entry.tabIds.length} veces.</p>}
    </>
  );
}

export function Review({ state, choose, close, scan, shortcuts, popup, ready, notice, wish, granted }) {
  const [by, setBy] = useState('pila');
  const [active, setActive] = useState(null);
  const [work, setWork] = useState('');
  // Shown at once; the stored mark arrives a moment later.
  const [marks, setMarks] = useState({});
  const anchor = useRef(null);
  const hover = useRef(0);
  const root = useRef();
  const wide = useMedia('(min-width: 860px)') && !popup;
  const side = useMedia(SIDE) && !popup;
  const her = useContext(Her);
  useSlide(root);
  // Candela was told to put them together.
  useEffect(() => {
    if (wish?.run !== 'gather') return;
    setBy('sitio');
    granted();
  }, [wish]);
  const keepFocus = useKeepFocus(root);

  const list = useMemo(() => state.candidates.map((c) => ({ ...c, keep: marks[c.key] ?? c.keep === true })), [state.candidates, marks]);
  const groups = useMemo(() => group(list, by), [list, by]);
  const flat = groups.flatMap((g) => g.list);
  const chosen = list.filter((c) => !c.keep);
  const kept = list.length - chosen.length;
  const current = flat.find((c) => c.key === active) ?? (wide ? flat[0] : null);
  const days = plural(state.settings.staleDays, 'día', 'días');

  const mark = (entries, keep) => {
    setMarks((old) => ({ ...old, ...Object.fromEntries(entries.map((c) => [c.key, keep])) }));
    // Then the stored mark counts again, which another window may change.
    return choose(entries.map((c) => c.key), keep).then(() => setMarks((old) => {
      const rest = { ...old };
      for (const { key } of entries) if (rest[key] === keep) delete rest[key];
      return rest;
    }));
  };
  const toggle = (entry, event) => {
    const from = flat.findIndex((c) => c.key === anchor.current);
    const to = flat.indexOf(entry);
    const range = event.shiftKey && from >= 0 ? flat.slice(Math.min(from, to), Math.max(from, to) + 1) : [entry];
    anchor.current = entry.key;
    mark(range, !entry.keep);
  };
  const finish = async () => {
    if (work || !list.length) return;
    setWork('close');
    await close(chosen, list.filter((c) => c.keep));
    setMarks({});
    setWork('');
    requestAnimationFrame(() => document.activeElement === document.body && document.querySelector('main').focus());
  };
  const search = async () => {
    setWork('scan');
    await scan();
    setWork('');
  };
  useKeys({ 'cmd+Enter': finish, a: () => list.length && mark(list, kept === 0) }, shortcuts);

  const { draft, unknown } = state.skipped;
  const left = draft + unknown > 0 && (
    <details>
      <summary>{plural(draft + unknown, 'pestaña quedó fuera', 'pestañas quedaron fuera')}</summary>
      {draft > 0 && <p>{plural(draft, 'tiene', 'tienen')} algo escrito.</p>}
      {unknown > 0 && <p>{unknown} no se {unknown === 1 ? 'pudo' : 'pudieron'} revisar porque Chrome {unknown === 1 ? 'la' : 'las'} tiene en pausa. Míralas una vez y entrarán después.</p>}
    </details>
  );

  if (!list.length) {
    return (
      <div class="review">
        <div class="say">
          <h1>{work === 'scan' ? 'Buscando pestañas olvidadas…' : 'No hay nada por cerrar'}</h1>
          <p class="lead">Aquí se apilan las que pasan {days} sin que las mires.</p>
          <div class="acts"><Button primary onPress={search} disabled={work === 'scan'}>Buscar ahora</Button></div>
          {left}
          {notice}
        </div>
        <div class="scene"><Candela popup={popup} /></div>
        <div class="table" />
        {popup && <Sill />}
      </div>
    );
  }

  const crowd = by === 'pila' ? list.length : Math.max(13, list.length);
  const address = (c) => <Address key={c.key} keys={[c.key, c.cleanKey]} url={c.url} title={c.title} />;
  const spine = (c, at, { length: total }) => {
    const open = !wide && active === c.key;
    return (
      <li
        key={c.key} data-slide={c.key} style={shape(c.key, c.minutes, crowd, total - at)}
        class={`row${c.keep ? ' kept' : ''}${open ? ' open' : ''}`}
        onPointerEnter={() => {
          clearTimeout(hover.current);
          if (wide) hover.current = setTimeout(setActive, 60, c.key);
        }}
        onPointerLeave={() => clearTimeout(hover.current)}
      >
        <div class={`book ${c.kind}${c.keep ? ' pale' : ''}`}>
          <label class="face">
            <input
              type="checkbox" data-row checked={!c.keep} onClick={(event) => toggle(c, event)}
              onFocus={() => wide && setActive(c.key)} aria-describedby={`when-${c.key} about-${c.key}`}
            />
            <span class="name">{c.task || c.title}</span>
          </label>
          {address(c)}
          <span class="aside" id={`when-${c.key}`}>{c.keep ? 'Queda abierta' : `${KIND[c.kind]}, ${waited(c.seenAt)}`}</span>
        </div>
        <span class="sr" id={`about-${c.key}`}>{c.task ? `${c.title}. ` : ''}{c.summary}</span>
        {!wide && (
          <button type="button" class="more" aria-expanded={open} aria-label={`Resumen de ${c.title}`} onClick={() => setActive(open ? null : c.key)} />
        )}
        {open && (
          <div class="pages">
            {c.task && <p>{c.title}</p>}
            <Summary entry={c} working={ready} />
            <p><b>{effort(c)}</b></p>
          </div>
        )}
      </li>
    );
  };
  return (
    <div class="review">
      <div class="say">
        <h1>{list.length === 1 ? 'Solo hay una en la pila' : `La pila ya va por ${inWords(list.length)}`}</h1>
        {/* In the popup Candela may be explaining this, and the pile gets the room. */}
        {!(popup && her?.said?.key === 'cerrar') && <p class="lead">{!popup && `${list.length === 1 ? 'Lleva' : 'Llevan'} ${days} o más sin que ${list.length === 1 ? 'la' : 'las'} mires. `}Entre más grueso el libro, más tiempo te toma. Toca uno para dejarlo abierto.</p>}
        <div class="tools">
          <Choice label="Ordenar" value={by} onChange={setBy} options={[['pila', 'Todas juntas'], ['sitio', 'Por sitio'], ['tipo', 'Por tipo']]} />
          <Button quiet onPress={search} disabled={Boolean(work)}>{work === 'scan' ? 'Buscando…' : 'Buscar ahora'}</Button>
          {left}
        </div>
        {notice}
      </div>
      <div class={by === 'pila' ? 'books' : 'books shelves'} ref={root} onKeyDown={moveRow} {...keepFocus}>
        {groups.map((g) => {
          const pile = <ul class="pile" key={g.id}>{g.list.map((c, at) => spine(c, at, g.list))}</ul>;
          return by === 'pila' ? pile : <Shelf key={g.id} name={g.name} list={g.list} onToggle={mark}>{pile}</Shelf>;
        })}
      </div>
      <div class="table foot">
        <div class="foot-act">
          <Button primary keys="Meta+Enter" onPress={finish} disabled={Boolean(work)}>
            {work === 'close' ? 'Guardando y cerrando…' : chosen.length ? `Guardar y cerrar ${tabsIn(chosen)}${tabsIn(chosen) > chosen.length ? ' pestañas' : ''}` : 'Dejar todas abiertas'}
          </Button>
          <p>{kept ? `${kept === 1 ? 'Una se queda abierta' : `${kept} se quedan abiertas`}.` : 'Se guardan antes de cerrarse.'}</p>
        </div>
        {wide && current && (
          <aside class="caption" aria-label="Vista previa">
            <p class="clip"><b>{current.title}</b></p>
            <div class="caption-text"><Summary entry={current} working={ready} /></div>
            <p>{effort(current)} en {address(current)}</p>
          </aside>
        )}
        <Candela place={side ? 'side' : 'sill'} />
      </div>
    </div>
  );
}
