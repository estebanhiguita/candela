#!/usr/bin/python3 -IB
"""Installs, updates or removes the local program for the current macOS user.

It asks for the vault and for the folder inside it, and builds a small program
that can only write there. The answer is stored next to that program, never in
this repository.
"""

import argparse
import base64
import ctypes
import hashlib
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile

HOST_NAME = "dev.pestanas.notes"
HERE = os.path.dirname(os.path.realpath(__file__))
MANIFEST = os.path.join(HERE, "..", "extension", "manifest.json")
SUPPORT = os.path.expanduser("~/Library/Application Support")
# The name macOS shows when it asks for permission.
PROGRAM = "Pestanas"
BUILD = "programa-"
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
        sys.exit("La carpeta debe estar dentro de la bóveda, por ejemplo: Pestañas")
    folder = os.path.join(vault, *parts)
    parent = os.path.dirname(folder)
    if not os.path.isdir(parent):
        sys.exit("Primero crea esta carpeta en Obsidian: " + parent)
    if os.path.realpath(folder) != folder:
        sys.exit("La carpeta no puede ser un enlace a otro lugar.")
    return folder


def saved_folder(app_dir):
    """The folder chosen last time, if it is still inside a vault."""
    try:
        with open(os.path.join(app_dir, "config.json"), encoding="utf-8") as handle:
            folder = json.load(handle)["folder"]
        vault = os.path.dirname(folder)
        while not os.path.isdir(os.path.join(vault, ".obsidian")):
            if vault == os.path.dirname(vault):
                return None
            vault = os.path.dirname(vault)
    except (OSError, ValueError, KeyError, TypeError):
        return None
    try:
        return notes_folder(vault, os.path.relpath(folder, vault))
    except SystemExit:
        return None


def program_source(folder, ident):
    """Everything that runs, as one Python program."""
    lines = ["import sys, types"]
    for name in ("note_store", "mac_memory", "host"):
        with open(os.path.join(HERE, name + ".py"), encoding="utf-8") as handle:
            code = handle.read()
        lines.append("module = sys.modules[%r] = types.ModuleType(%r)" % (name, name))
        lines.append("exec(compile(%r, %r, 'exec'), module.__dict__)" % (code, name + ".py"))
    lines.append("module.main(%r, %r)" % (folder, ident))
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
    parser = argparse.ArgumentParser(description="Instala el programa local de Pestañas.")
    parser.add_argument("--vault", help="carpeta de la bóveda de Obsidian")
    parser.add_argument("--folder", help="carpeta para las notas, dentro de la bóveda")
    parser.add_argument("--browser-dir", default=os.path.join(SUPPORT, "Google", "Chrome"),
                        help="carpeta de datos del navegador")
    parser.add_argument("--app-dir", default=os.path.join(SUPPORT, "Pestanas Chrome"),
                        help="carpeta donde queda el programa")
    parser.add_argument("--uninstall", action="store_true", help="quita el programa, no las notas")
    args = parser.parse_args()

    registration = os.path.join(args.browser_dir, "NativeMessagingHosts", HOST_NAME + ".json")
    if args.uninstall:
        remove([registration, os.path.join(args.app_dir, "config.json")])
        remove_programs(args.app_dir)
        if os.path.isdir(args.app_dir) and not os.listdir(args.app_dir):
            os.rmdir(args.app_dir)
        print("Programa local quitado. Tus notas siguen en la bóveda.")
        return

    if not os.path.isdir(args.browser_dir):
        sys.exit("No se encontró Google Chrome en: " + args.browser_dir)
    folder = None if args.vault or args.folder else saved_folder(args.app_dir)
    if folder:
        print("Tus notas están en: " + folder)
        if input("Pulsa Enter para seguir ahí, o escribe n para elegir otra: ").strip():
            folder = None
    if not folder:
        vault = args.vault or ask("Arrastra aquí la carpeta de tu bóveda de Obsidian y pulsa Enter: ")
        inside = args.folder or ask("Carpeta para las notas dentro de la bóveda [Pestañas]: ", "Pestañas")
        folder = notes_folder(vault, inside)
    origin = "chrome-extension://%s/" % extension_id()

    app_dir = os.path.abspath(args.app_dir)
    os.makedirs(app_dir, mode=0o700, exist_ok=True)
    os.makedirs(os.path.dirname(registration), exist_ok=True)
    program = build(app_dir, program_source(folder, extension_id()))
    manifest = {
        "name": HOST_NAME,
        "description": "Writes the Pestañas notes into one Obsidian folder",
        "path": program,
        "type": "stdio",
        "allowed_origins": [origin],
    }
    write_atomic(registration, json.dumps(manifest, indent=2).encode("utf-8"), 0o644)
    # Only the installer reads it, to offer the same folder next time. Version 1.1 did too:
    # until here, a failure leaves it working.
    write_atomic(os.path.join(app_dir, "config.json"),
                 json.dumps({"folder": folder}, ensure_ascii=False, indent=2).encode("utf-8"), 0o600)
    remove_programs(app_dir, keep=os.path.dirname(program))

    print("Comprobando la carpeta. Si macOS pregunta por «%s», pulsa Permitir." % PROGRAM, flush=True)
    error = check(program, origin)
    if error == "no_access":
        sys.exit("macOS no dio permiso a «%s». Abre Ajustes del Sistema > Privacidad y seguridad > "
                 "Archivos y carpetas, actívalo ahí y vuelve a abrir este instalador." % PROGRAM)
    if error:
        sys.exit("El programa quedó instalado, pero no pudo usar la carpeta (%s)." % error)
    print("Listo. Las notas quedarán en: " + folder)
    print("En la extensión, abre Ajustes y pulsa Comprobar ahora.")


if __name__ == "__main__":
    main()
