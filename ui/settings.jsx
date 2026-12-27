import { useState } from 'preact/hooks';
import { waitingForNote } from '../extension/lib/items.js';
import { Button, plural } from './kit.jsx';

const HOST_TEXT = {
  not_checked: 'Todavía no se ha comprobado la conexión.',
  not_installed: 'El programa local no está instalado. Las tareas se guardan aquí y se escribirán cuando lo instales.',
  folder_missing: 'No se encuentra la bóveda. Vuelve a instalar el programa local y elige la carpeta.',
  no_access: 'macOS no dio permiso para usar la carpeta. Revísalo en Ajustes del Sistema, Privacidad y seguridad, Archivos y carpetas.',
  icloud_pending: 'iCloud todavía no ha descargado la nota. Abre Obsidian un momento; se intentará de nuevo.',
  busy: 'La nota se está editando. Se intentará de nuevo en unos minutos.',
  timeout: 'La bóveda tardó demasiado en responder. Se intentará de nuevo.',
  not_text: 'La nota tiene un formato que no se puede leer. No se cambió nada.',
};

export function Settings({ state, ask, say, ready, notice }) {
  const { host, settings } = state;
  const [form, setForm] = useState(null);
  const values = form ?? { ...settings, sensitive: settings.sensitive.join('\n') };
  const set = (name) => (event) => {
    const { type, checked, value } = event.currentTarget;
    setForm({ ...values, [name]: type === 'checkbox' ? checked : value });
  };
  const waiting = waitingForNote(state);
  const save = async (event) => {
    event.preventDefault();
    const reply = await ask({ type: 'settings', settings: {
      staleDays: Number(values.staleDays), morningHour: Number(values.morningHour),
      sensitive: values.sensitive.split('\n'), shortcuts: values.shortcuts,
    } });
    if (!reply) return;
    setForm(null);
    say('Ajustes guardados.');
  };
  return (
    <div class="settings">
      <h1 class="title">Ajustes</h1>
      <section class="field">
        <h2>Obsidian</h2>
        <div>
          <p class={host.ok ? 'state on' : 'state off'}>{host.ok
            ? 'Conectado: las tareas se escriben en tu bóveda.'
            : HOST_TEXT[host.error] ?? 'El programa local no respondió bien. Vuelve a instalarlo si sigue pasando.'}</p>
          {waiting > 0 && <p class="soft">{plural(waiting, 'cambio espera', 'cambios esperan')} para escribirse en la nota.</p>}
          <Button onPress={() => ask({ type: 'sync' })}>Comprobar ahora</Button>
        </div>
      </section>
      <section class="field">
        <h2>Resúmenes</h2>
        <div>{notice ?? <p class={ready ? 'state on' : 'state off'}>{ready
          ? 'Activados. Se hacen dentro de este Mac.'
          : 'Este Chrome no ofrece resúmenes en el Mac. Las páginas se guardan con su descripción.'}</p>}</div>
      </section>
      <form onSubmit={save}>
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
          <label for="sites">Sitios que nunca se leen ni se cierran</label>
          <div>
            <textarea id="sites" spellcheck={false} aria-describedby="sites-help" value={values.sensitive} onInput={set('sensitive')} />
            <p id="sites-help" class="soft small">Uno por línea. Un dominio incluye todo lo que cuelga de él; el asterisco reemplaza cualquier texto.</p>
          </div>
        </div>
        <div class="field">
          <span />
          <div><button type="submit" class="btn primary" disabled={!form}>Guardar ajustes</button></div>
        </div>
      </form>
    </div>
  );
}
