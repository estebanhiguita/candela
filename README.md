# Candela

A personal Chrome extension for people who leave tabs open "to read later". It
collects the ones you have not looked at for three days, summarizes them on your
Mac, closes them when you say so, and proposes up to three each morning. If you
want, they are also kept as tasks in a plain text note, in Obsidian or in any
folder. It also notices when the Mac runs short of memory
and puts forgotten tabs to sleep before it stalls. Any tab can also be saved at once,
from its right-click menu or from the icon. A bedside lamp, also called Candela, helps
with a few words and can be turned off. The interface and the notes are in Spanish.

Each page is a book on a bedside table: its colour is what to do with it (red do,
blue read, green look up) and its thickness is the reading time.

![Deciding on today's pages, undoing, and reviewing the pile](docs/screenshots/recorrido.gif)

| Por cerrar | Guardadas, dark |
|---|---|
| ![Review list](docs/screenshots/por-cerrar.png) | ![Saved pages](docs/screenshots/guardadas-oscuro.png) |

| Going to a tab | The same, dark |
|---|---|
| ![Action on the address of a book](docs/screenshots/ir-cerrar.png) | ![The same in the dark theme](docs/screenshots/ir-cerrar-oscuro.png) |

| The popup, just after saving a tab | Text half written, dark |
|---|---|
| ![Popup with the current tab and undo](docs/screenshots/popup-guardada.png) | ![The tab was saved but stays open](docs/screenshots/popup-escrita-oscuro.png) |

| Memoria | The notice, dark |
|---|---|
| ![Memory of the Mac](docs/screenshots/memoria.png) | ![Notice when memory runs short](docs/screenshots/memoria-aviso-oscuro.png) |

| The lamp | Her questions, dark |
|---|---|
| ![The lamp greets](docs/screenshots/candela-1280-saludo.png) | ![Questions she answers](docs/screenshots/candela-1280-preguntas-oscuro.png) |

| In the popup | Asleep |
|---|---|
| ![The lamp peeks from the bottom](docs/screenshots/popup.png) | ![The lamp asleep, light off](docs/screenshots/candela-1280-dormida.png) |

## Install

Needs macOS and Chrome 138 or later. The menu of the tabs needs Chrome 150; before
that, the same is done from the popup. There is no build step.

1. Download this repository and keep the folder in a permanent place.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load
   unpacked** and select the `extension` folder. Repeat in each Chrome profile
   where you want it.
3. Optional: double-click `native/install.command` to keep your pages in a note
   too, and to watch the memory. It asks where to keep the notes:
   - **In Obsidian:** choose your vault and a folder inside it, such as `Candela`
     or `Personal/Candela`.
   - **In another folder:** for example `Candela` inside Documents. The notes are
     the same two files, `Tareas.md` and `Archivo.md`, which any text editor opens.
   - **Nowhere:** only to watch the memory of the Mac.

   It needs Apple's command line tools (`xcode-select --install`). If the folder is
   in iCloud, Documents or Desktop, macOS asks whether **Pestanas** may use it:
   press **Allow**. That is the local program, which keeps the name that the extension
   had before.
4. In the extension, open **Ajustes** and press **Comprobar ahora**.
5. If **Activar resúmenes** appears, press it once. Chrome then downloads its
   model.

### Without Obsidian

Obsidian is not needed for anything. Without step 3 your pages are kept in the
extension, and tabs can be put to sleep by hand, but the memory is not watched. With
the program and no notes, the memory is watched too. In both cases removing the
extension from Chrome deletes what it stored, so keep a copy now and then:

- **Ajustes > Descargar una copia** saves a file with everything: titles, addresses,
  summaries, decisions and your settings. It goes to your downloads folder, in the
  clear: whoever opens it can read it.
- **Ajustes > Recuperar una copia** says what a file would add before adding it, and
  can be undone for 20 seconds. What you already have stays as it is and is not
  repeated. Private sites are added to your list, never removed. Recovered pages
  are also written to your notes, if you keep them.

### Updating and removing

Up to version 1.8 the extension was called Pestañas. Updating keeps everything: it is the
same extension for Chrome, your notes stay in their folder with the name you gave it, and
copies downloaded before can still be recovered. The local program does not need to be
installed again for the new name. The notes keep their heading, `# Pestañas`, which there
means the tabs.

To update, replace the files, reload the extension and run the installer again if you
use it; Enter keeps your choice and `n` changes it. macOS may ask once more, because the
permission belongs to the exact program that you allowed.

When you choose another folder, the old notes stay where they are and nothing is
deleted. Your saved pages are written in the new folder; what you added by hand to the old
notes is not copied. Going back to an earlier folder joins its notes again. The installer refuses the home folder itself, those of macOS,
`~/Library` except iCloud Drive and other synced folders, hidden ones, links, and those
that belong to somebody else or that others can change.

If notes that you use stop being written, every section says so and what to do. To remove the
local program, run `native/install.command --uninstall`; the notes stay.

## How it behaves

- **Left out of the forgotten ones:** pinned tabs, tabs playing sound, the visible tab of each window,
  incognito, Chrome pages, private sites (editable list) and pages with something
  written in them. If that cannot be determined, the tab is left out too. This
  includes PDFs and pages with a frame that does not answer.
- **Going to a tab:** the address on each book is underlined. Touching it shows
  **Ir a la pestaña**, which brings that tab and its window to the front, also when
  it is asleep; of several copies, the one used last. Without an open tab it shows
  **Abrir la página** instead. The rest of the book does what it always did. When
  you come back, what you visited is no longer on the forgotten lists.
- **Saving by hand:** right-click a tab, or several selected ones, and choose
  **Guardar y cerrar** or **Guardar sin cerrar**. The popup offers the same for the
  current tab. It does not matter how long ago you used it, or whether it is
  pinned or playing. The icon answers with `✓`, or with `!` when something did not
  go as asked, and the popup tells it and can undo it for 20 seconds.
  - A tab with something written, or that could not be checked, is saved but stays
    open, and it says why. What you were writing is not read into
    storage; the title of the page is, even if the page changes it as you write.
  - A private site is not read: only its title and cleaned address are saved, and
    it stays open, because nobody checked whether you were writing.
  - Chrome pages, local files and the extension itself cannot be saved.
  - A page that was already saved keeps its single entry, its day and its place in
    Hoy. One that was done or archived goes back to pending.
  - Closing the last tab of a window leaves a new one.
- **Unloaded tabs:** Chrome unloads idle tabs long before three days. The
  extension checks each tab when you leave it and keeps the answer. Tabs that
  were already unloaded when you installed it must be looked at once.
- **Closing:** only the tabs on the list you approved, after they are stored, and
  after checking again that they have not changed.
- **Postponing:** a page set aside for three days says when it returns. Any saved
  page can also be brought to today from **Guardadas**.
- **Undo:** a tab returns to its group only if the group still exists. closing and every decision can be taken back for 20 seconds. Undoing a
  close opens the same tabs again. New pages wait that long before they are
  written to the note.
- **Notes, if you keep them:** `Tareas.md` has one checkbox per page and `Archivo.md` holds the
  archived ones. Ticking a box there marks the page as done; deleting its
  line archives it in the extension. Your edits are kept: only the checkbox mark
  changes, or the whole block moves to the other note. Keep the `^pst-…` code at
  the end of a line, which is what links it to the extension. The note is read
  every half hour and whenever you open the extension.
- **Not piling up:** what you ignore for 30 days is archived, never deleted.

## Memory

The local program asks macOS how short of memory it is; the number of tabs does
not matter. It looks every 3 minutes when calm and every 30 seconds when something
moves.

- **Short** (two warnings in a row, or swap growing by 1 GB over three readings in
  a row): one notice in the extension, with a mark on its icon. It proposes the
  tabs unused for longest, to put to sleep or to save and close. Once dismissed it
  stays away for two hours, or until the Mac has been calm for five minutes.
- **At the limit** (three critical readings in a row): puts tabs to sleep by
  itself, oldest first and three at a time, looks again after each batch and stops
  as soon as the pressure drops. It never closes any, and tells you which ones.
  This can be turned off in **Ajustes**.
- **Sleeping** means that the tab stays in its place and loads again when opened.
- **Never put to sleep:** visible, pinned or playing tabs, those used in the last
  hour, those with something written, private sites and those that another
  extension protects. Pages that could not be checked, or that may use the
  microphone, the camera or notifications, are only suggested and start unticked.
- **Not detected:** work that a page keeps outside its text fields, such as a
  drawing, and uploads or USB devices in use.
- **Result:** the memory available in the whole Mac before and after, which other
  programs also move. Chrome does not tell how much each tab uses, so no such
  number is shown. A change under 3% is reported as none.

While memory is short, pages are saved with their own description, because Chrome's
model for summaries needs a lot of it. It complements Chrome's own Memory Saver, in `chrome://settings/performance`.
Extensions can neither read nor change that setting. `chrome.tabs.discard()` does
not have its protections: in Chromium 161 it unloaded pinned and protected tabs and
half-filled forms, and lost what was written in rich editors and password fields.

## The lamp

The lamp by the pile is somebody. She is called Candela, like the extension. She says one
thing at a time, always from what is stored or from what just happened, and offers at most
two actions, all of which are also somewhere on the screen. There is no AI model behind her: her sentences are written in
`extension/lib/candela.js`, and nothing is sent anywhere.

- **What she tells:** how long today's pages take, which site has most forgotten
  tabs, what has waited longest, how the memory is, and the result of what you do,
  with **Deshacer**. The notices about the memory and about the notes are hers while she is
  awake and on screen; otherwise the screen shows them, never both.
- **Once:** each remark is made once a day. She makes no sound and never takes the focus.
- **Touch her** for a short list of questions about the section, with written answers.
- **Pull her cord** and she sleeps, silent and with the light off, in every window and
  after a restart, until you touch her or pull it again. Where she has no cord, as in the
  popup, **Apagar la luz** is among her questions.
- **Remove her** in **Ajustes**, with **Lámpara que habla**. The extension stays
  as it was, with a plain lamp.
- Her eyes follow the pointer and she blinks, unless macOS asks for reduced motion or the
  page is hidden.

## Keyboard

Press `?` in the extension to see every shortcut. The main ones: `1` to `4`
change section, `M` opens the memory, arrows move through a list, space unticks a page, `⌘↵` saves and
closes the list, `E`, `P` and `S` finish, postpone or archive a page, `H` brings it to today, `Z` undoes
and `/` searches. The address of a book comes right after it with `Tab`, and
`Escape` closes its action. In the popup the first `Tab` goes to **Guardar y cerrar**. Single-letter shortcuts can be turned off in **Ajustes**.

## Permissions

| Permission | Why |
|---|---|
| Read and change data on all websites | To see the address, title and last visit of tabs, check for unsaved writing and read the text to summarize. Nothing in the page is changed. Private sites on your list are never read, even when you save one by hand. |
| `scripting` | To run that check inside the page. |
| `storage` | To keep saved pages and settings in this Chrome profile. |
| `alarms` | To check every half hour and once each morning, and the memory every few minutes. |
| `contextMenus` | To add the two actions to the right-click menu of a tab. Chrome shows no warning for it. |
| `nativeMessaging` | To talk to the optional local program that reads the memory of the Mac and, if you want, writes the notes. |

It does not ask for history, bookmarks, downloads or notifications.

## Privacy

- The extension makes no network requests, and its security policy blocks them.
  There is no server, account or analytics.
- Summaries use Chrome's built-in AI, which runs on the device. Chrome itself
  downloads the model. See the
  [Summarizer API](https://developer.chrome.com/docs/ai/summarizer-api) and
  [Prompt API](https://developer.chrome.com/docs/ai/prompt-api) documentation.
- The beginning of each readable page is stored in the Chrome profile while its
  tab is open, because it could not be read once unloaded. It is deleted about a
  day after the tab closes, or when its summary is ready if you had already saved it.
  A page saved from the menu waits for its summary until the extension is next open.
- If your notes are in iCloud or another sync service, that service receives the
  notes, with titles, addresses and summaries.
- To undo a close, the exact addresses of those tabs are kept in memory for about
  20 seconds. They are never written to disk.
- Obvious session tokens are removed from saved addresses. An unusual one may
  remain.
- A copy is only made when you ask for it, and leaves out the text of the pages. A file
  that you recover is checked value by value, and can neither replace a page nor
  open anything.
- The local program opens no ports, only answers this extension, and only uses
  the two notes in the chosen folder, if any. The other thing it does is to read four numbers
  about memory from macOS. It is built on your Mac, in
  `~/Library/Application Support/Pestanas Chrome`, which keeps the earlier name so that
  macOS does not take it for another program.
- macOS never asks about Apple's own Python, it just refuses iCloud folders. So
  Chrome starts a small signed program, built from `native/launcher.c`, which runs
  the Python code. The permission goes to that program only, not to Chrome or to
  Python, and it does not need Full Disk Access. macOS grants iCloud Drive as a
  whole, so the code, the folder and the extension ID are built into the program:
  changing any of them loses the permission.
- Page content is treated as untrusted: it is shown as plain text and escaped in
  the notes.

## Built-in AI requirements

Summaries need Chrome's on-device model: at the time of writing, macOS 13 or
later, 22 GB of free disk space, and either more than 4 GB of video memory or
16 GB of RAM with 4 cores. Otherwise pages are saved with their own description
and marked "Sin resumen".

## Development

```sh
npm test                # rules, note writer and local program
npm install             # for the interface and the browser tests
npm run build           # rebuilds extension/ui/dashboard.js after editing ui/
npm run test:browser    # separate Chromium, temporary profile and folders, invented memory readings
npm run screens         # pictures, plus contrast, overflow and style checks; add -- --gif
node ui/icons.js        # redraws the icons from docs/icon.svg
```

The interface lives in `ui/` and is written with Preact. Its bundle is committed,
so installing needs no build. The browser tests use the newest Chromium in
Playwright's cache, or the one in `CHROMIUM`. The built-in AI is replaced there by
a stand-in.

## License

[MIT](LICENSE). It includes [Preact](THIRD-PARTY.md), also MIT, and two
[fonts](THIRD-PARTY.md) under the SIL Open Font License.
