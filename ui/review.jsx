import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { hostOf } from '../extension/lib/url.js';
import { Button, Choice, Empty, Kind, KIND, moveRow, plural, useKeepFocus, useKeys, useMedia, useSlide } from './kit.jsx';

const tabsIn = (list) => list.reduce((sum, c) => sum + c.tabIds.length, 0);

/** Sites with several pages get their own group; the rest share one. */
function group(list, by) {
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

function GroupBox({ name, list, onToggle }) {
  const box = useRef();
  const chosen = list.filter((c) => !c.keep).length;
  useEffect(() => { box.current.indeterminate = chosen > 0 && chosen < list.length; });
  return (
    <label class="group-name">
      <input ref={box} type="checkbox" checked={chosen === list.length} onChange={() => onToggle(list, chosen === list.length)} aria-label={`Cerrar todas las de ${name}`} />
      <span>{name}</span><span class="count">{list.length}</span>
    </label>
  );
}

function Summary({ entry, working }) {
  const waiting = entry.ai === 'pending' && working;
  return (
    <>
      {entry.summary && <p>{entry.summary}</p>}
      {waiting
        ? <p class="soft small loading">Resumiendo esta página…</p>
        : entry.noSummary && <p class="soft small">{entry.summary ? 'Sin resumen: es la descripción que trae la página.' : 'Sin resumen ni descripción.'}</p>}
      {entry.trimmed && <p class="soft small">Se guarda sin la clave de acceso que trae su dirección; al reabrirla puede pedirte entrar.</p>}
      {entry.tabIds?.length > 1 && <p class="soft small">Está abierta {entry.tabIds.length} veces.</p>}
    </>
  );
}

export function Review({ state, choose, close, scan, shortcuts, popup, ready, notice }) {
  const [by, setBy] = useState('sitio');
  const [active, setActive] = useState(null);
  const [work, setWork] = useState('');
  // Shown at once; the stored mark arrives a moment later.
  const [marks, setMarks] = useState({});
  const anchor = useRef(null);
  const hover = useRef(0);
  const root = useRef();
  const wide = useMedia('(min-width: 860px)') && !popup;
  useSlide(root);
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
    <details class="left">
      <summary>{plural(draft + unknown, 'pestaña quedó fuera', 'pestañas quedaron fuera')}</summary>
      {draft > 0 && <p>{plural(draft, 'tiene', 'tienen')} algo escrito.</p>}
      {unknown > 0 && <p>{unknown} no se {unknown === 1 ? 'pudo' : 'pudieron'} revisar porque Chrome {unknown === 1 ? 'la' : 'las'} tiene en pausa. Míralas una vez y entrarán después.</p>}
    </details>
  );

  if (!list.length) {
    return (
      <div class="review">
        <h1 class="sr">Por cerrar</h1>
        {notice}
        <Empty title={work === 'scan' ? 'Buscando pestañas olvidadas…' : 'No hay pestañas por cerrar'}>
          <p class="soft">Aquí llegan las que pasan {days} sin que las mires.</p>
          <Button onPress={search} disabled={work === 'scan'}>Buscar ahora</Button>
        </Empty>
        {left}
      </div>
    );
  }
  return (
    <div class="review">
      <div class="head">
        <h1 class="title">{plural(tabsIn(list), 'pestaña', 'pestañas')} sin mirar hace {days}</h1>
        <div class="tools">
          <Choice label="Agrupar" value={by} onChange={setBy} options={[['sitio', 'Por sitio'], ['tipo', 'Por tipo']]} />
          {!popup && <Button quiet onPress={search} disabled={Boolean(work)}>{work === 'scan' ? 'Buscando…' : 'Buscar ahora'}</Button>}
        </div>
      </div>
      {notice}
      <div class="split">
        <div class="list" ref={root} onKeyDown={moveRow} {...keepFocus}>
          <p class="soft small guide">Desmarca las que quieras dejar abiertas.</p>
          {groups.map((g) => (
            <section key={g.id} aria-label={g.name}>
              <GroupBox name={g.name} list={g.list} onToggle={mark} />
              <ul>
                {g.list.map((c) => {
                  const open = !wide && active === c.key;
                  return (
                    <li
                      key={c.key} data-slide={c.key} class={`row${c.keep ? ' kept' : ''}${current?.key === c.key ? ' current' : ''}`}
                      onPointerEnter={() => {
                        clearTimeout(hover.current);
                        if (wide) hover.current = setTimeout(setActive, 60, c.key);
                      }}
                      onPointerLeave={() => clearTimeout(hover.current)}
                    >
                      <label>
                        <input
                          type="checkbox" data-row checked={!c.keep} onClick={(event) => toggle(c, event)}
                          onFocus={() => wide && setActive(c.key)} aria-describedby={`about-${c.key}`}
                        />
                        <span class="name">{c.task || c.title}</span>
                        {by === 'tipo' || g.id === 'otros' ? <span class="host">{hostOf(c.url)}</span> : null}
                        {c.keep ? <span class="stays">Queda abierta</span> : by !== 'tipo' && <Kind kind={c.kind} />}
                      </label>
                      <span class="sr" id={`about-${c.key}`}>{c.task ? `${c.title}. ` : ''}{c.summary}</span>
                      {!wide && (
                        <button type="button" class="more" aria-expanded={open} aria-label={`Resumen de ${c.title}`} onClick={() => setActive(open ? null : c.key)} />
                      )}
                      {open && <div class="inline"><Summary entry={c} working={ready} /></div>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {left}
        </div>
        {wide && current && (
          <aside class={`preview ${current.kind}`} aria-label="Vista previa">
            <Kind kind={current.kind} />
            <h2>{current.task || current.title}</h2>
            <p class="where">
              {current.task && <span>{current.title}</span>}
              <span>{hostOf(current.url)}</span><span>{current.minutes} min</span>
            </p>
            <Summary entry={current} working={ready} />
          </aside>
        )}
      </div>
      <div class="bar">
        <p>
          {kept ? <><b>{plural(kept, 'queda abierta', 'quedan abiertas')}.</b> </> : null}
          {!popup && <span class="soft">Se guardan antes de cerrarse.</span>}
        </p>
        {!popup && shortcuts && <span class="keys soft small" aria-hidden="true"><kbd>↑</kbd><kbd>↓</kbd> mover <kbd>espacio</kbd> desmarcar <kbd>A</kbd> todas</span>}
        <Button primary hint="⌘↵" keys="Meta+Enter" onPress={finish} disabled={Boolean(work)}>
          {work === 'close' ? 'Guardando y cerrando…' : chosen.length ? `Guardar y cerrar ${tabsIn(chosen)}` : 'Dejar todas abiertas'}
        </Button>
      </div>
    </div>
  );
}
