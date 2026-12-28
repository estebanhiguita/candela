// A file with everything saved, and the way back. It works without the local program.
import { useRef, useState } from 'preact/hooks';
import { makeCopy, MAX_BYTES, preview, readCopy } from '../extension/lib/copy.js';
import { placeOf } from '../extension/lib/items.js';
import { load } from '../extension/lib/store.js';
import { Button, longDate, plural } from './kit.jsx';

const pages = (n) => plural(n, 'página', 'páginas');
const WRONG = {
  other: 'Ese archivo no es una copia de Pestañas.',
  newer: 'Esa copia es de una versión más nueva de Pestañas. Actualiza la extensión y vuelve a intentarlo.',
  damaged: 'Ese archivo está dañado y no se puede leer.',
};

function download(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  // Chrome may still be asking where to put it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** What would change, before changing it. */
function Summary({ copy, found, place, dirty, onRecover, onCancel }) {
  const { added, known, sites, settings } = found;
  const nothing = !added && !sites && !settings.length;
  return (
    <>
      <div role="status">
        <p><b>Copia{copy.made > 0 && ` del ${longDate(copy.made)} de ${new Date(copy.made).getFullYear()}`}: {pages(copy.pages.length)}.</b> {nothing ? 'Todo lo que trae ya está aquí.'
          : `${added ? `Se ${added === 1 ? 'añade' : 'añaden'} ${pages(added)}` : 'No añade páginas'}${known ? `; ${added ? (known === 1 ? 'la otra' : `las otras ${known}`) : known === 1 ? 'la que trae' : `las ${known} que trae`} ya ${known === 1 ? 'está aquí y no cambia' : 'están aquí y no cambian'}` : ''}.`}</p>
        {copy.broken > 0 && <p>{copy.broken === 1 ? 'Otra está dañada y se deja fuera.' : `Otras ${copy.broken.toLocaleString('es')} están dañadas y se dejan fuera.`}</p>}
        {sites > 0 && <p>Se {sites === 1 ? 'añade' : 'añaden'} {plural(sites, 'sitio privado', 'sitios privados')} a tu lista.</p>}
        {settings.length > 0 && <p>Vuelven los ajustes que aquí no has cambiado.</p>}
        {added > 0 && ['obsidian', 'folder'].includes(place) && <p>También se escribirán en {place === 'obsidian' ? 'Obsidian' : 'tus notas'}.</p>}
        {dirty && !nothing && <p>Antes guarda los ajustes que tienes a medias.</p>}
      </div>
      <div class="acts">
        {!nothing && <Button disabled={dirty} onPress={onRecover}>{added ? `Recuperar ${pages(added)}` : 'Recuperar los ajustes'}</Button>}
        <Button quiet onPress={onCancel}>{nothing ? 'Entendido' : 'Cancelar'}</Button>
      </div>
    </>
  );
}

export function Copy({ state, ask, say, dirty }) {
  const input = useRef();
  const [copy, setCopy] = useState(null);
  const [wrong, setWrong] = useState('');
  const count = Object.keys(state.items).length;
  const save = async () => {
    const now = new Date();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    const saved = await load();
    download(makeCopy(saved, now.getTime()), `pestanas-copia-${day}.json`);
    say(`Chrome está descargando la copia, con ${pages(Object.keys(saved.items).length)}.`);
  };
  const read = async (event) => {
    const [file] = event.currentTarget.files;
    if (!file) return;
    setCopy(null);
    setWrong('');
    try {
      if (file.size > MAX_BYTES) throw new Error('other');
      setCopy(await readCopy(await file.text(), Date.now()));
    } catch (error) {
      setWrong(WRONG[error.message] ?? WRONG.damaged);
    }
    // The same file can be chosen again.
    if (input.current) input.current.value = '';
  };
  const recover = async () => {
    const reply = await ask({ type: 'recover', copy });
    if (!reply) return;
    setCopy(null);
    const { added, undo } = reply.value;
    say(added ? `${plural(added, 'página recuperada', 'páginas recuperadas')}. Búscalas en Guardadas.` : 'Ajustes recuperados.', undo);
  };
  return (
    <section class="field">
      <h2>Copia de lo guardado</h2>
      <div>
        <p>Quitar la extensión borra lo que hay aquí. La copia es un archivo con {count === 1 ? 'tu página' : count ? `tus ${pages(count)}` : 'tus páginas'} y tus ajustes, y sirve para recuperarlos.</p>
        <p>Va a tu carpeta de descargas. Lleva títulos, direcciones y resúmenes sin proteger: quien abra el archivo puede leerlos.</p>
        <div class="acts">
          <Button onPress={save}>Descargar una copia</Button>
          <Button onPress={() => input.current.click()}>Recuperar una copia</Button>
        </div>
        <input ref={input} type="file" accept=".json,application/json" hidden aria-label="Archivo de la copia" onChange={read} />
        {wrong && <p role="alert">{wrong} No se cambió nada.</p>}
        {copy && <Summary copy={copy} found={preview(state, copy, Date.now())} place={placeOf(state)} dirty={dirty} onRecover={recover} onCancel={() => setCopy(null)} />}
      </div>
    </section>
  );
}
