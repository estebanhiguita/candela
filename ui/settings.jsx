import { useState } from 'preact/hooks';
import { hostFails, placeOf, waitingForNote } from '../extension/lib/items.js';
import { Candela } from './candela.jsx';
import { Copy } from './copy.jsx';
import { HostProblem } from './host.jsx';
import { Button, plural } from './kit.jsx';
import { MemoryLine } from './memory.jsx';

const INSTALL = 'abre native/install.command, en la carpeta donde guardaste la extensión';
const NOTES = {
  obsidian: 'Conectado: las tareas se escriben en tu bóveda.',
  folder: 'Conectadas: se escriben en la carpeta que elegiste, en Tareas.md y Archivo.md.',
  none: `Elegiste no guardar notas: todo queda aquí, en Chrome. El programa local solo mira la memoria del Mac. Si cambias de idea, ${INSTALL}.`,
};
const IDLE = {
  not_checked: 'Todavía no se ha comprobado la conexión.',
  not_installed: `Todo se guarda aquí, en Chrome. Si además quieres tus páginas en una nota, en Obsidian o en cualquier carpeta, ${INSTALL}.`,
  timeout: 'La carpeta de las notas tardó demasiado en responder. Se intentará de nuevo.',
  icloud_pending: 'iCloud todavía no ha descargado la nota. Se intentará de nuevo.',
  busy: 'La nota se está editando. Se intentará de nuevo.',
};

export function Settings({ state, ask, say, sync, ready, notice, memory, go, her }) {
  const { host, settings } = state;
  const [form, setForm] = useState(null);
  const values = form ?? { ...settings, sensitive: settings.sensitive.join('\n') };
  const set = (name) => (event) => {
    const { type, checked, value } = event.currentTarget;
    setForm({ ...values, [name]: type === 'checkbox' ? checked : value });
  };
  const place = placeOf(state);
  const waiting = place ? waitingForNote(state) : 0;
  const save = async (event) => {
    event.preventDefault();
    const reply = await ask({ type: 'settings', settings: {
      staleDays: Number(values.staleDays), morningHour: Number(values.morningHour),
      sensitive: values.sensitive.split('\n'), shortcuts: values.shortcuts,
      optimizer: values.optimizer, autoSleep: values.autoSleep,
    } });
    if (!reply) return;
    setForm(null);
    say('Ajustes guardados.');
  };
  return (
    <div class="settings">
      <div class="say">
        <h1>Ajustes</h1>
        <section class="field">
          <h2>{place === 'obsidian' ? 'Obsidian' : 'Tus notas'}</h2>
          <div>
            {hostFails(state) ? <HostProblem state={state} sync={sync} /> : (
              <>
                <p>{host.ok || (place === 'none' && host.error !== 'not_installed') ? NOTES[place] : IDLE[host.error]}</p>
                {waiting > 0 && <p>{plural(waiting, 'cambio espera', 'cambios esperan')} para escribirse en la nota.</p>}
                <Button onPress={sync}>Comprobar ahora</Button>
              </>
            )}
          </div>
        </section>
        <Copy state={state} ask={ask} say={say} dirty={form !== null} />
        <section class="field">
          <h2>Memoria del Mac</h2>
          <div>
            <MemoryLine memory={memory} />
            <Button onPress={() => go('memoria')}>Ver la memoria</Button>
          </div>
        </section>
        <section class="field">
          <h2>Resúmenes</h2>
          <div>{notice ?? <p>{ready
            ? 'Activados. Se hacen dentro de este Mac.'
            : 'Este Chrome no ofrece resúmenes en el Mac. Las páginas se guardan con su descripción.'}</p>}</div>
        </section>
        <section class="field">
          <label for="candela">Lámpara que habla</label>
          <div>
            <input id="candela" type="checkbox" checked={her.candela.shown} aria-describedby="candela-help" onChange={(event) => her.show(event.currentTarget.checked)} />
            <p id="candela-help">Es Candela, que comparte nombre con la extensión. Sin ella todo lo demás sigue igual, y los avisos los da la pantalla.</p>
            {her.candela.shown && <Button onPress={() => her.act({ run: 'tour', arg: 0 })}>Repetir el recorrido</Button>}
          </div>
        </section>
      </div>
      <form onSubmit={save}>
        <div class="say">
          <div class="field">
            <label for="days">Días sin mirar una pestaña</label>
            <input id="days" type="number" min="1" max="365" required value={values.staleDays} onInput={set('staleDays')} />
          </div>
          <div class="field">
            <label for="hour">Hora en que empieza tu mañana</label>
            <input id="hour" type="number" min="0" max="23" required value={values.morningHour} onInput={set('morningHour')} />
          </div>
          <div class="field">
            <label for="keys">Atajos de una letra</label>
            <div><input id="keys" type="checkbox" checked={values.shortcuts} onChange={set('shortcuts')} /></div>
          </div>
          <div class="field">
            <label for="optimizer">Avisar cuando falte memoria</label>
            <div><input id="optimizer" type="checkbox" checked={values.optimizer} onChange={set('optimizer')} /></div>
          </div>
          <div class="field">
            <label for="sleep">Dormir pestañas sin preguntar</label>
            <div>
              <input id="sleep" type="checkbox" checked={values.autoSleep && values.optimizer} disabled={!values.optimizer} aria-describedby="sleep-help" onChange={set('autoSleep')} />
              <p id="sleep-help">Solo si el Mac llega al límite. Nunca cierra ninguna, ni toca las fijadas, las que suenan o las que tienen algo escrito.</p>
            </div>
          </div>
          <div class="field">
            <label for="sites">Sitios que nunca se leen, se duermen ni se cierran</label>
            <div>
              <textarea id="sites" spellcheck={false} aria-describedby="sites-help" value={values.sensitive} onInput={set('sensitive')} />
              <p id="sites-help">Uno por línea. Un dominio incluye todo lo que cuelga de él; el asterisco reemplaza cualquier texto.</p>
            </div>
          </div>
        </div>
        <div class="table foot">
          <div class="foot-act">
            <button type="submit" class="go" disabled={!form}>Guardar ajustes</button>
            <p>{form ? 'Hay cambios sin guardar.' : 'Todo está guardado.'}</p>
          </div>
          <Candela place="sill" />
        </div>
      </form>
    </div>
  );
}
