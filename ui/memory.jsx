// How the memory of the Mac is doing, and the tabs that could sleep.
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { suggested, tabsIn } from '../extension/lib/candela.js';
import { gained } from '../extension/lib/memory.js';
import { Address } from './address.jsx';
import { Candela, Her, Sill } from './candela.jsx';
import { ago, Button, inWords, moveRow, plural, shape, SIDE, useKeepFocus, useMedia, useReturn } from './kit.jsx';

const STATE = { calm: 'Tu Mac va tranquilo', tight: 'Tu Mac va justo de memoria', limit: 'Tu Mac está al límite de memoria' };
const INSTALL = 'Abre native/install.command, en la carpeta donde guardaste la extensión';
const PROBLEM = {
  off: ['La memoria no se está vigilando', 'Lo apagaste en Ajustes. Aun así puedes dormir pestañas desde aquí.'],
  not_installed: ['Falta el programa local', `La memoria del Mac solo se puede leer con él. ${INSTALL}. No hace falta que guardes notas.`],
  old_program: ['El programa local es de una versión anterior', `Todavía no sabe leer la memoria del Mac. ${INSTALL}, y se actualiza solo.`],
};
const OTHER = ['No se pudo leer la memoria', 'El programa local no respondió bien. Se intentará de nuevo.'];
const WHY = { unknown: 'sin comprobar', used: 'puede estar en uso' };

const AMOUNT = new Intl.NumberFormat('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const whole = (bytes) => `${(Math.round(bytes / 2 ** 30 * 10) / 10).toLocaleString('es')} GB`;
const gb = (bytes) => `${AMOUNT.format(bytes / 2 ** 30)} GB`;
const wanted = (list) => list.flatMap(({ key, tabIds, why }) => tabIds.map((id) => ({ id, key, asked: Boolean(why) })));

/** What was measured, without claiming more than that. */
function measured(before, after) {
  if (!before || !after) return 'No se pudo medir el cambio.';
  const change = gained(before, after);
  if (!change) return `No hubo un cambio que se pueda medir: siguen disponibles unos ${gb(after.available)}.`;
  return `El Mac pasó de ${gb(before.available)} disponibles a ${gb(after.available)}${change < 0 ? ', porque algo más usó memoria mientras tanto' : ''}.`;
}

function names(list) {
  const shown = list.slice(0, 3).map((name) => `«${name.length > 60 ? `${name.slice(0, 59).trimEnd()}…` : name}»`);
  const rest = list.length - shown.length;
  if (rest) return `${shown.join(', ')} y ${rest === 1 ? 'otra' : `otras ${inWords(rest)}`}`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} y ${shown.at(-1)}` : shown[0];
}

/** One line for Ajustes. */
export function MemoryLine({ memory }) {
  const now = memory.readings.at(-1);
  if (now && STATE[memory.state]) return <p>{STATE[memory.state]}: quedan {gb(now.available)} disponibles de {whole(now.total)}.</p>;
  const [what, how] = PROBLEM[memory.error] ?? OTHER;
  return <p>{memory.error ? `${what}. ${how}` : 'Leyendo la memoria…'}</p>;
}

/** The two ways to free memory, shared by the notice, the page and Candela. */
export function useFree({ ask, say, closed, summaries }) {
  const [work, setWork] = useState('');
  const during = (name, action) => async () => {
    if (work) return;
    setWork(name);
    await action();
    setWork('');
  };
  return {
    work,
    sleep: (list) => during('sleep', async () => {
      const reply = await ask({ type: 'sleep', tabs: wanted(list) });
      if (!reply) return;
      const { count, left, before, after } = reply.value;
      say(count
        ? `${plural(count, 'pestaña duerme', 'pestañas duermen')}. ${left ? `${plural(left, 'se quedó despierta', 'se quedaron despiertas')} porque cambió algo. ` : ''}${measured(before, after)}`
        : 'Ninguna se durmió: están en uso o tienen algo escrito.', null, 12_000, count ? 'glad' : 'worry');
    }),
    close: (list) => during('close', async () => {
      await closed(await ask({ type: 'closeIdle', waitForSummary: summaries, approved: list.map(({ key, tabIds }) => ({ key, tabIds })) }));
    }),
  };
}

/** Asks for the list again when something may have changed it. */
function useIdle(ask, when, slept) {
  const [found, setFound] = useState(null);
  const load = async () => {
    const reply = await ask({ type: 'idle' });
    if (reply) setFound(reply.value);
  };
  useEffect(() => { load(); }, [when]);
  useReturn(load);
  // Tabs are put to sleep in batches: wait for the last one instead of getting in the way.
  useEffect(() => {
    if (!slept) return undefined;
    const timer = setTimeout(load, 8000);
    return () => clearTimeout(timer);
  }, [slept]);
  return [found, load];
}

/** Finds what Candela can offer when she is the one who tells that the Mac runs short. */
export function IdleWatch({ memory, ask, onIdle }) {
  const [found] = useIdle(ask, memory.notice, memory.report?.at);
  useEffect(() => { onIdle(found); }, [found]);
  return null;
}

/** Lamplight across every screen, while the Mac is short of memory. */
export function MemoryNotice({ memory, ask, say, closed, summaries, go }) {
  const [found] = useIdle(ask, memory.notice, memory.report?.at);
  const { work, sleep, close } = useFree({ ask, say, closed, summaries });
  if (!found) return null;
  const list = suggested(found);
  const closable = list.filter((page) => page.closable);
  return (
    <section class="problem band" aria-label="Memoria del Mac">
      <div>
        <p><b>{STATE[memory.state] ?? STATE.tight}.</b> {list.length
          ? `Las que más llevas sin mirar: ${names(list.map((page) => page.title))}.`
          : 'Hay pestañas que quizá puedan dormir, pero pueden estar en uso o tener algo escrito. Elige tú cuáles.'}</p>
        {list.length > 0 && <p>Dormir una pestaña libera su memoria. Sigue en su sitio y se recarga al abrirla.</p>}
      </div>
      <div class="acts">
        {list.length > 0 && <Button onPress={sleep(list)} disabled={Boolean(work)}>{work === 'sleep' ? 'Durmiendo…' : `Dormir ${tabsIn(list)}`}</Button>}
        {closable.length > 0 && <Button onPress={close(closable)} disabled={Boolean(work)}>{work === 'close' ? 'Guardando y cerrando…' : `Guardar y cerrar ${tabsIn(closable)}`}</Button>}
        <Button onPress={() => go('memoria')}>Ver cuáles</Button>
        <Button quiet onPress={() => ask({ type: 'quiet' })}>Ahora no</Button>
      </div>
    </section>
  );
}

/** What was done without asking, until the owner has read it. */
export function SleepReport({ memory, ask }) {
  const { names: slept, before, after } = memory.report;
  return (
    <section class="problem band" aria-label="Pestañas dormidas">
      <div>
        <p><b>El Mac llegó al límite y {slept.length === 1 ? 'se durmió una pestaña' : `se durmieron ${inWords(slept.length)} pestañas`}:</b> {names(slept)}.</p>
        <p>No se cerró ninguna. Siguen en su sitio y se recargan al abrirlas. {measured(before, after)}</p>
      </div>
      <div class="acts"><Button onPress={() => ask({ type: 'quiet', what: 'report' })}>Entendido</Button></div>
    </section>
  );
}

export function Memory({ memory, ask, say, closed, summaries, popup, onIdle }) {
  const [found, reload] = useIdle(ask, memory.result?.at, memory.report?.at);
  const { work, sleep, close } = useFree({ ask, say, closed, summaries });
  const her = useContext(Her);
  const side = useMedia(SIDE) && !popup;
  // Those that could not be checked start out, and only join if the owner says so.
  const [marks, setMarks] = useState({});
  // What was unticked here is not offered by Candela either.
  useEffect(() => {
    const pages = found?.pages.filter((page) => marks[page.key] !== false);
    onIdle(found && { ...found, pages, left: found.pages.length - pages.length });
  }, [found, marks]);
  const root = useRef();
  const keepFocus = useKeepFocus(root);
  const now = memory.readings.at(-1);
  const pages = found?.pages ?? [];
  const isOn = (page) => marks[page.key] ?? !page.why;
  const chosen = pages.filter(isOn);
  const closable = chosen.filter((page) => page.closable);
  const [title, help] = STATE[memory.state] ? [STATE[memory.state]] : memory.error ? PROBLEM[memory.error] ?? OTHER : ['Leyendo la memoria…'];
  const { result } = memory;
  const check = async () => {
    await ask({ type: 'memory' });
    await reload();
  };
  const words = (
    <div class="say">
      <h1>{title}</h1>
      {now && <p>Quedan {gb(now.available)} disponibles de {whole(now.total)}{now.swap >= 2 ** 30 && `, y ${gb(now.swap)} ya pasaron al disco`}.</p>}
      {help && <p>{help}</p>}
      {result && <p>{result.count > 0 && `La última vez ${result.did === 'sleep'
        ? `${result.count === 1 ? 'se durmió' : 'se durmieron'} ${inWords(result.count)}`
        : `${result.count === 1 ? 'se cerró' : 'se cerraron'} ${inWords(result.count)}`}. ${measured(result.before, result.after)}`}</p>}
      <p>{!found ? 'Revisando tus pestañas…'
        : pages.length ? 'Estas llevan más de una hora sin que las mires. Toca una para dejarla despierta.'
          : 'No hay pestañas olvidadas que dormir.'}
        {found?.drafts > 0 && (found.drafts === 1 ? ' Otra tiene algo escrito y no se toca.' : ` Otras ${found.drafts} tienen algo escrito y no se tocan.`)}</p>
      <div class="tools">
        <Button quiet onPress={check}>Revisar otra vez</Button>
        <Button quiet onPress={() => ask({ type: 'chromeMemory' })}>Ahorro de memoria de Chrome</Button>
      </div>
      {!popup && <p class="small">El de Chrome duerme pestañas por su cuenta cuando pasan inactivas. Se complementan: conviene tener los dos.</p>}
    </div>
  );
  if (!pages.length) return <div class="review">{words}<div class="scene"><Candela popup={popup} /></div><div class="table" />{popup && <Sill />}</div>;
  return (
    <div class="review">
      {words}
      <div class="books" ref={root} onKeyDown={moveRow} {...keepFocus}>
        <ul class="pile">
          {pages.map((page, at) => {
            const on = isOn(page);
            return (
              <li key={page.key} data-slide={page.key} class={`row${on ? '' : ' kept'}`} style={shape(page.key, page.minutes, pages.length, pages.length - at)}>
                <div class={`book ${page.kind}${on ? '' : ' pale'}`}>
                  <label class="face">
                    <input type="checkbox" data-row aria-describedby={`when-${page.key}`} checked={on} onChange={() => setMarks({ ...marks, [page.key]: !on })} />
                    <span class="name">{page.title}</span>
                  </label>
                  <Address keys={[page.key, page.cleanKey]} url={page.url} title={page.title} />
                  <span class="aside" id={`when-${page.key}`}>{WHY[page.why] ?? ago(page.seenAt)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      <div class="table foot">
        <div class="foot-act">
          <Button primary onPress={sleep(chosen)} disabled={Boolean(work) || !chosen.length}>{work === 'sleep' ? 'Durmiendo…' : 'Liberar memoria ahora'}</Button>
          {closable.length > 0 && <Button onPress={close(closable)} disabled={Boolean(work)}>{work === 'close' ? 'Guardando y cerrando…' : `Guardar y cerrar ${tabsIn(closable)}`}</Button>}
          {memory.notice > 0 && !her?.said?.alarm && <Button quiet onPress={() => ask({ type: 'quiet' })}>Ahora no</Button>}
        </div>
        <p>{chosen.length ? `${tabsIn(chosen) === 1 ? 'Duerme una: sigue en su sitio y se recarga al abrirla.' : `Duermen ${inWords(tabsIn(chosen))}: siguen en su sitio y se recargan al abrirlas.`}` : 'No has elegido ninguna.'}</p>
        <Candela place={side ? 'side' : 'sill'} />
      </div>
    </div>
  );
}
