#!/usr/bin/python3 -IB
"""Installs, updates or removes the local program for the current macOS user.

It asks where to keep the notes: in an Obsidian vault, in any other folder, or
nowhere, only to watch the memory. Then it builds a small program that can only
write there. The answer is stored next to that program, never in this repository.
"""

import argparse
import base64
import ctypes
import hashlib
import json
import os
import shutil
import stat
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.realpath(__file__))
# Started without its own folder in the path, so that nothing there can stand for a module.
sys.path.append(HERE)
import note_store  # noqa: E402

HOST_NAME = "dev.pestanas.notes"
MANIFEST = os.path.join(HERE, "..", "extension", "manifest.json")
SUPPORT = os.path.expanduser("~/Library/Application Support")
# The name macOS shows when it asks for permission. It is the one that the extension had
# before: the permission already given belongs to it, as do the names of the host and of its folder.
PROGRAM = "Pestanas"
BUILD = "programa-"
NOTES = "Candela"
OLD_NOTES = "Pestañas"  # What was suggested up to version 1.8.
OLD_FILES = ("host.py", "note_store.py")  # Up to version 1.1.


def extension_id():
    """Chrome derives the ID from the public key in the manifest."""
    with open(MANIFEST, encoding="utf-8") as handle:
        key = base64.b64decode(json.load(handle)["key"])
    digest = hashlib.sha256(key).hexdigest()[:32]
    return "".join(chr(ord("a") + int(char, 16)) for char in digest)


def write_atomic(path, data, mode):
    fd, temp = tempfile.mkstemp(dir=os.path.dirname(path))
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)
    os.chmod(temp, mode)
    os.replace(temp, path)


def notes_folder(vault, inside):
    vault = os.path.realpath(os.path.expanduser(vault))
    if not os.path.isdir(vault):
        sys.exit("No existe la carpeta de la bóveda: " + vault)
    if not os.path.isdir(os.path.join(vault, ".obsidian")):
        sys.exit("Esa carpeta no parece una bóveda de Obsidian (no contiene .obsidian).")
    parts = [part for part in inside.split("/") if part]
    if not parts or any(part.startswith(".") for part in parts):
        sys.exit("La carpeta debe estar dentro de la bóveda, por ejemplo: Candela")
    folder = os.path.join(vault, *parts)
    parent = os.path.dirname(folder)
    if not os.path.isdir(parent):
        sys.exit("Primero crea esta carpeta en Obsidian: " + parent)
    if os.path.realpath(folder) != folder:
        sys.exit("La carpeta no puede ser un enlace a otro lugar.")
    return folder


def ancestors(path):
    """The folder and every one above it, from the inside out."""
    while True:
        yield path
        if path == os.path.dirname(path):
            return
        path = os.path.dirname(path)


def same(path, other):
    # By what they are and not by name: macOS ignores letter case.
    return os.path.exists(path) and os.path.exists(other) and os.path.samefile(path, other)


def plain_folder(outside, inside, app_dir=None):
    """A folder of the owner, outside any place that macOS or a program manages."""
    outside = os.path.realpath(os.path.expanduser(outside))
    if not os.path.isdir(outside):
        sys.exit("No existe la carpeta: " + outside)
    parts = [part for part in inside.split("/") if part]
    if not parts or any(part.startswith(".") for part in parts):
        sys.exit("Escribe el nombre de una carpeta, por ejemplo: Candela")
    folder = os.path.join(outside, *parts)
    if not os.path.isdir(os.path.dirname(folder)):
        sys.exit("Primero crea esta carpeta: " + os.path.dirname(folder))
    if os.path.realpath(folder) != folder:
        sys.exit("La carpeta no puede ser un enlace a otro lugar.")
    if os.path.lexists(folder) and not os.path.isdir(folder):
        sys.exit("Ahí ya hay un archivo con ese nombre: " + folder)

    home = os.path.realpath(os.path.expanduser("~"))
    unsafe = "No se pueden guardar notas en: %s\nElige una carpeta tuya, por ejemplo Documentos." % folder
    chain = list(ancestors(folder))
    depth = next((at for at, path in enumerate(chain) if same(path, home)), None)
    if depth == 0:
        sys.exit(unsafe)
    if depth is None:
        # Outside the home folder only another disk can be the owner's.
        disks = next((at for at, path in enumerate(chain) if same(path, "/Volumes")), None)
        if disks is None or disks < 2:
            sys.exit(unsafe)
        own = chain[:disks]
    else:
        own = chain[:depth]
        library = os.path.join(home, "Library")
        synced = [os.path.join(library, name) for name in ("Mobile Documents", "CloudStorage")]
        for at, path in enumerate(own):
            # iCloud Drive and the like live there, one level further down.
            if same(path, library) and not (at > 2 and any(same(own[at - 1], name) for name in synced)):
                sys.exit(unsafe)
    if any(os.path.basename(path).startswith(".") for path in own):
        sys.exit(unsafe)
    for managed in (os.path.join(HERE, ".."), app_dir):
        if managed and any(same(path, managed) for path in chain):
            sys.exit("Esa carpeta es de la extensión y se reemplaza al actualizar. Elige otra.")
    # The home folder too, in case it is somebody else's.
    private = depth is None  # On other disks macOS often gives everything to everybody.
    for path in reversed(list(filter(os.path.exists, own if depth is None else chain[:depth + 1]))):
        info = os.stat(path)
        shared = not private and info.st_mode & (stat.S_IWGRP | stat.S_IWOTH)
        # Nobody else gets past a closed folder, such as Documents.
        private = private or not info.st_mode & (stat.S_IXGRP | stat.S_IXOTH)
        if info.st_uid != os.getuid() or shared:
            sys.exit("Esa carpeta no es solo tuya: %s\nElige una carpeta tuya, por ejemplo Documentos." % path)
    return folder


def saved_choice(app_dir):
    """What was chosen last time, and whether it can still be used."""
    try:
        with open(os.path.join(app_dir, "config.json"), encoding="utf-8") as handle:
            saved = json.load(handle)
        # Up to version 1.7 there was only a folder, always in a vault.
        choice = {"place": saved.get("place", "obsidian"), "folder": saved.get("folder"),
                  "unnamed": saved.get("unnamed", "")}
        if "place" not in saved and os.path.isdir(choice["folder"]):
            choice["unnamed"] = note_store.name_of(os.stat(choice["folder"]))
        if not isinstance(choice["unnamed"], str) or choice["place"] not in ("obsidian", "folder", "none"):
            return None, False
        if choice["place"] == "none":
            return choice, True
        folder = os.fspath(choice["folder"])
    except (OSError, ValueError, AttributeError, TypeError):
        return None, False
    try:
        if choice["place"] == "folder":
            return choice, plain_folder(os.path.dirname(folder), os.path.basename(folder), app_dir) == folder
        vault = os.path.dirname(folder)
        while not os.path.isdir(os.path.join(vault, ".obsidian")):
            if vault == os.path.dirname(vault):
                return choice, False
            vault = os.path.dirname(vault)
        return choice, notes_folder(vault, os.path.relpath(folder, vault)) == folder
    except SystemExit:
        return choice, False


def program_source(folder, ident, place="obsidian", unnamed=""):
    """Everything that runs, as one Python program."""
    lines = ["import sys, types"]
    for name in ("note_store", "mac_memory", "host"):
        with open(os.path.join(HERE, name + ".py"), encoding="utf-8") as handle:
            code = handle.read()
        lines.append("module = sys.modules[%r] = types.ModuleType(%r)" % (name, name))
        lines.append("exec(compile(%r, %r, 'exec'), module.__dict__)" % (code, name + ".py"))
    lines.append("module.main(%r, %r, %r, %r)" % (folder, ident, place, unnamed))
    return "\n".join(lines).encode("utf-8")


def find_python():
    """Apple's Python itself. /usr/bin/python3 only looks for it, and trusts a
    list that any program of the owner can write: with it, another program would
    run with the permission given to this one.
    """
    path = "/Library/Developer/CommandLineTools/usr/bin/python3"
    if os.path.isfile(path):
        return path
    run = subprocess.run(["/usr/bin/xcrun", "--no-cache", "--find", "python3"], capture_output=True,
                         text=True, env={"PATH": "/usr/bin:/bin"})
    return run.stdout.strip() or sys.exit("Falta Python. Instálalo con: xcode-select --install")


def intact(program):
    return os.path.isfile(program) and not subprocess.run(
        ["/usr/bin/codesign", "--verify", "--strict", program], capture_output=True).returncode


def build(app_dir, source):
    """Build the program unless the same one is already there.

    macOS ties the permission to the exact file, so it must not be rebuilt
    without need. Each version gets its own place: a new file where another one
    had permission could be refused without a question.
    """
    launcher = os.path.join(HERE, "launcher.c")
    python = os.fsencode(find_python()) + b"\0"
    with open(launcher, "rb") as handle:
        version = hashlib.sha256(b"\0".join([handle.read(), python, source])).hexdigest()[:12]
    target = os.path.join(app_dir, BUILD + version)
    program = os.path.join(target, PROGRAM)
    if intact(program):
        return program
    temp = tempfile.mkdtemp(prefix=BUILD, dir=app_dir)
    try:
        with open(os.path.join(temp, "program.h"), "w") as handle:
            for name, data in (("PYTHON", python), ("PROGRAM", source)):
                handle.write("static const unsigned char %s[] = {%s};\n" % (name, ",".join(map(str, data))))
        output = os.path.join(temp, PROGRAM)
        for command in (
            ["/usr/bin/clang", "-Os", "-Wall", "-I", temp, "-o", output, launcher],
            # The hardened runtime keeps other programs from loading code into it.
            ["/usr/bin/codesign", "--force", "--sign", "-", "--options", "runtime",
             "--identifier", HOST_NAME, output],
        ):
            run = subprocess.run(command, capture_output=True, text=True)
            if run.returncode:
                sys.exit("No se pudo preparar el programa; no se cambió nada.\n" + run.stderr)
        os.remove(os.path.join(temp, "program.h"))
        shutil.rmtree(target, ignore_errors=True)
        os.rename(temp, target)
    finally:
        shutil.rmtree(temp, ignore_errors=True)
    return program


def start_alone(program, argument, stdin, stdout):
    """Start it the way Chrome does: answering for its own permissions.

    Otherwise macOS would look at the permissions of Terminal instead.
    """
    system = ctypes.CDLL(None)
    attributes, files, pid = ctypes.c_void_p(), ctypes.c_void_p(), ctypes.c_int()
    system.posix_spawnattr_init(ctypes.byref(attributes))
    system.responsibility_spawnattrs_setdisclaim(ctypes.byref(attributes), 1)
    system.posix_spawn_file_actions_init(ctypes.byref(files))
    system.posix_spawn_file_actions_adddup2(ctypes.byref(files), stdin, 0)
    system.posix_spawn_file_actions_adddup2(ctypes.byref(files), stdout, 1)
    argv = (ctypes.c_char_p * 3)(os.fsencode(program), argument.encode(), None)
    failed = system.posix_spawn(ctypes.byref(pid), argv[0], ctypes.byref(files),
                                ctypes.byref(attributes), argv, (ctypes.c_char_p * 1)(None))
    if failed:
        raise OSError(failed, os.strerror(failed))
    return pid.value


def check(program, origin):
    """Ask the installed program to open the folder. Returns its error, or ''."""
    message = json.dumps({"protocol": 1, "type": "ping"}).encode()
    with tempfile.TemporaryFile() as question, tempfile.TemporaryFile() as answer:
        question.write(struct.pack("=I", len(message)) + message)
        question.seek(0)
        try:
            os.waitpid(start_alone(program, origin, question.fileno(), answer.fileno()), 0)
            answer.seek(4)
            reply = json.loads(answer.read().decode("utf-8"))
        except (OSError, ValueError, AttributeError):
            return "host_failed"
    return "" if reply.get("ok") else reply.get("error", "internal")


def ask(question, default=None):
    answer = input(question).strip()
    # Dragging a folder into Terminal adds quotes or backslashes.
    if len(answer) > 1 and answer[0] == answer[-1] and answer[0] in "'\"":
        answer = answer[1:-1]
    else:
        answer = answer.replace("\\", "")
    return answer or default or sys.exit("Cancelado: no se cambió nada.")


def has_pages(folder):
    """Whether its notes are ours, and not somebody's own with the same names."""
    for name in (note_store.TASKS, note_store.ARCHIVE):
        path = os.path.join(folder, name)
        try:
            if os.path.isfile(path):
                with open(path, "rb") as handle:
                    if b" ^pst-" in handle.read(note_store.MAX_NOTE_BYTES):
                        return True
        except OSError:
            pass
    return False


def suggested(outside):
    """The name for the folder of the notes: the one that already holds them, if any."""
    outside = os.path.expanduser(outside)
    return next((name for name in (NOTES, OLD_NOTES) if has_pages(os.path.join(outside, name))), NOTES)


def choose(args, saved, usable):
    """Returns the place and the folder, or None when no notes are kept."""
    if args.no_notes:
        return "none", None
    if args.inside:
        return "folder", plain_folder(args.inside, args.folder or suggested(args.inside), args.app_dir)
    if not args.vault and not args.folder and usable:
        print("Ahora no guardas notas: solo se vigila la memoria." if saved["place"] == "none"
              else "Tus notas están en: " + saved["folder"])
        if not input("Pulsa Enter para seguir igual, o escribe n para cambiar: ").strip():
            return saved["place"], None if saved["place"] == "none" else saved["folder"]
    elif saved and not usable and not args.vault and not args.folder:
        print("No se puede usar la carpeta anterior: %s" % saved["folder"])
    answer = "1" if args.vault or args.folder else ""
    if not answer:
        print("¿Dónde quieres guardar las notas?")
        print("  1  En Obsidian")
        print("  2  En otra carpeta, por ejemplo dentro de Documentos. No hace falta Obsidian.")
        print("  3  En ningún lado: solo vigilar la memoria del Mac")
    while answer not in ("1", "2", "3"):
        answer = ask("Escribe 1, 2 o 3 y pulsa Enter: ")
    if answer == "3":
        return "none", None
    if answer == "2":
        outside = ask("Arrastra aquí la carpeta donde irán y pulsa Enter [Documentos]: ", "~/Documents")
        name = suggested(outside)
        inside = ask("Nombre de la carpeta de notas dentro de ella [%s]: " % name, name)
        return "folder", plain_folder(outside, inside, args.app_dir)
    vault = args.vault or ask("Arrastra aquí la carpeta de tu bóveda de Obsidian y pulsa Enter: ")
    name = suggested(vault)
    inside = args.folder or ask("Carpeta para las notas dentro de la bóveda [%s]: " % name, name)
    return "obsidian", notes_folder(vault, inside)


def tell_change(before, folder):
    """What happens with the notes that were in use."""
    if not before or not before["folder"] or before["folder"] == folder:
        return
    if not os.path.isdir(before["folder"]):
        print("La carpeta anterior ya no está: " + before["folder"])
        return
    if folder is None:
        if before["place"] != "none":
            print("Tus notas se quedan en: %s\nNo se borró nada, pero ya no se actualizan." % before["folder"])
        return
    print("Tus notas anteriores se quedan en: %s\nNo se borró nada. Tus páginas guardadas se escribirán también en la "
          "carpeta nueva; lo que añadiste a mano en las anteriores no se copia." % before["folder"])


def remove(paths):
    for path in paths:
        if os.path.exists(path):
            os.remove(path)


def remove_programs(app_dir, keep=None):
    remove(os.path.join(app_dir, name) for name in OLD_FILES)
    for name in os.listdir(app_dir) if os.path.isdir(app_dir) else ():
        path = os.path.join(app_dir, name)
        if name.startswith(BUILD) and path != keep:
            shutil.rmtree(path)


def main():
    parser = argparse.ArgumentParser(description="Instala el programa local de Candela.")
    parser.add_argument("--vault", help="carpeta de la bóveda de Obsidian")
    parser.add_argument("--inside", help="carpeta tuya, fuera de Obsidian, donde quedará la de las notas")
    parser.add_argument("--folder", help="nombre de la carpeta de notas, dentro de la bóveda o de la carpeta")
    parser.add_argument("--no-notes", action="store_true", help="sin notas, solo para vigilar la memoria")
    parser.add_argument("--browser-dir", default=os.path.join(SUPPORT, "Google", "Chrome"),
                        help="carpeta de datos del navegador")
    parser.add_argument("--app-dir", default=os.path.join(SUPPORT, "Pestanas Chrome"),
                        help="carpeta donde queda el programa")
    parser.add_argument("--uninstall", action="store_true", help="quita el programa, no las notas")
    args = parser.parse_args()
    if bool(args.vault) + bool(args.inside) + args.no_notes > 1 or (args.no_notes and args.folder):
        parser.error("elige solo un lugar para las notas")

    registration = os.path.join(args.browser_dir, "NativeMessagingHosts", HOST_NAME + ".json")
    if args.uninstall:
        remove([registration, os.path.join(args.app_dir, "config.json")])
        remove_programs(args.app_dir)
        if os.path.isdir(args.app_dir) and not os.listdir(args.app_dir):
            os.rmdir(args.app_dir)
        print("Programa local quitado. Tus notas siguen donde estaban.")
        return

    if not os.path.isdir(args.browser_dir):
        sys.exit("No se encontró Google Chrome en: " + args.browser_dir)
    before, usable = saved_choice(args.app_dir)
    place, folder = choose(args, before, usable)
    if folder is None:
        # Remembered, in case the same notes are used again.
        kept, unnamed = (before["folder"], before["unnamed"]) if before else (None, "")
    else:
        again = bool(before and before["folder"]) and (before["folder"] == folder or same(folder, before["folder"]))
        # Written in another way it is still the same one, and so is the program.
        folder = before["folder"] if again else folder
        kept, unnamed = folder, before["unnamed"] if again else ""
    origin = "chrome-extension://%s/" % extension_id()

    app_dir = os.path.abspath(args.app_dir)
    os.makedirs(app_dir, mode=0o700, exist_ok=True)
    os.makedirs(os.path.dirname(registration), exist_ok=True)
    program = build(app_dir, program_source(folder, extension_id(), place, unnamed if folder else ""))
    manifest = {
        "name": HOST_NAME,
        "description": "Keeps the notes of Candela and reads the memory of the Mac",
        "path": program,
        "type": "stdio",
        "allowed_origins": [origin],
    }
    write_atomic(registration, json.dumps(manifest, indent=2).encode("utf-8"), 0o644)
    # Only the installer reads it, to offer the same choice next time. Version 1.1 did too:
    # until here, a failure leaves it working.
    write_atomic(os.path.join(app_dir, "config.json"),
                 json.dumps({"place": place, "folder": kept, "unnamed": unnamed}, ensure_ascii=False, indent=2).encode("utf-8"), 0o600)
    remove_programs(app_dir, keep=os.path.dirname(program))

    tell_change(before, folder)
    if folder:
        print("Comprobando la carpeta. Si macOS pregunta por «%s», el nombre anterior de Candela, pulsa Permitir." % PROGRAM, flush=True)
    error = check(program, origin)
    if error == "no_access":
        sys.exit("macOS no dio permiso a «%s», el nombre anterior de Candela. Abre Ajustes del Sistema > Privacidad y seguridad > "
                 "Archivos y carpetas, actívalo ahí y vuelve a abrir este instalador." % PROGRAM)
    if error:
        sys.exit("El programa quedó instalado, pero no %s (%s)."
                 % ("pudo usar la carpeta" if folder else "respondió bien", error))
    print("Listo. " + ("Las notas quedarán en: " + folder if folder else "No se guardan notas: solo se vigila la memoria."))
    print("En la extensión, abre Ajustes y pulsa Comprobar ahora.")


if __name__ == "__main__":
    main()
