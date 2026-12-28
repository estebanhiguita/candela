// Tells, on every screen, that the notes are not reaching their folder and what to do.
import { placeOf, waitingForNote } from '../extension/lib/items.js';
import { Button, plural } from './kit.jsx';

const INSTALL = 'Abre native/install.command, en la carpeta donde guardaste la extensión';
/** The same problems, in the words of who uses Obsidian or of who does not. */
const problems = (vault) => ({
  not_installed: ['El programa local no está instalado.', `${INSTALL}, y elige ${vault ? 'tu bóveda' : 'tu carpeta'}.`],
  folder_missing: [`No se encuentra la carpeta de ${vault ? 'tu bóveda' : 'tus notas'}.`, `${INSTALL}, y elígela otra vez.`],
  no_access: [`macOS no dejó abrir la carpeta de ${vault ? 'tu bóveda' : 'tus notas'}.`, `${INSTALL}, y pulsa Permitir cuando macOS pregunte por «Pestanas», el nombre anterior de Candela. Si no pregunta, actívalo en Ajustes del Sistema, Privacidad y seguridad, Archivos y carpetas.`],
  timeout: [`${vault ? 'Tu bóveda' : 'La carpeta de tus notas'} tardó demasiado en responder.`, 'Si macOS pregunta por «Pestanas», el nombre anterior de Candela, pulsa Permitir. Si no, se intentará de nuevo.'],
  icloud_pending: ['iCloud todavía no ha descargado la nota.', `Abre ${vault ? 'Obsidian' : 'su carpeta en Finder'} un momento; se intentará de nuevo.`],
  busy: ['La nota se está editando.', 'Se intentará de nuevo en unos minutos.'],
  not_text: ['La nota tiene un formato que no se puede leer y no se cambió nada.', `Revisa Tareas.md y Archivo.md en ${vault ? 'Obsidian' : 'tu carpeta'}.`],
  unsafe_file: ['Una de las notas es un enlace o no es un archivo normal, y no se tocó.', `Revisa Tareas.md y Archivo.md en la carpeta de tus notas${vault ? ', en tu bóveda' : ''}.`],
  unsafe_folder: ['La carpeta de las notas es un enlace a otro lugar, y no se tocó.', `${INSTALL}, y elige la carpeta verdadera.`],
  too_big: ['La nota es demasiado grande para leerla.', 'Mueve parte de Archivo.md o Tareas.md a otra nota.'],
  io_error: ['El Mac no pudo leer o escribir la nota.', `Comprueba que haya espacio libre y que la carpeta se abra en ${vault ? 'Obsidian' : 'Finder'}; se intentará de nuevo.`],
});
const OTHER = ['El programa local no respondió bien.', `${INSTALL}, para instalarlo de nuevo.`];

/** A band of lamplight across the screen, or plain text inside Ajustes. */
export function HostProblem({ state, sync, band }) {
  const vault = placeOf(state) === 'obsidian';
  const [what, step] = problems(vault)[state.host.error] ?? OTHER;
  const waiting = waitingForNote(state);
  return (
    <section class={band ? 'problem band' : 'problem'} aria-label={`Problema con ${vault ? 'Obsidian' : 'tus notas'}`}>
      <div>
        <p><b>{vault ? 'Obsidian no recibe' : 'Tus notas no reciben'} tus páginas.</b> {what}</p>
        <p>{step}</p>
        <p>Todo está a salvo en la extensión.{waiting > 0
          && ` ${plural(waiting, 'cambio se escribirá solo', 'cambios se escribirán solos')} en la nota cuando se resuelva.`}</p>
      </div>
      <Button onPress={sync}>Comprobar ahora</Button>
    </section>
  );
}
