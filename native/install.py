#!/usr/bin/python3 -IB
"""Installs, updates or removes the local program for the current macOS user.

It asks for the vault and for the folder inside it. The answer is stored only in
config.json, next to the installed program, never in this repository.
"""

import argparse
import base64
import hashlib
import json
import os
import sys
import tempfile

HOST_NAME = "dev.pestanas.notes"
HERE = os.path.dirname(os.path.realpath(__file__))
MANIFEST = os.path.join(HERE, "..", "extension", "manifest.json")
SUPPORT = os.path.expanduser("~/Library/Application Support")
FILES = ("host.py", "note_store.py")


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


def ask(question, default=None):
    answer = input(question).strip()
    # Dragging a folder into Terminal adds quotes or backslashes.
    if len(answer) > 1 and answer[0] == answer[-1] and answer[0] in "'\"":
        answer = answer[1:-1]
    else:
        answer = answer.replace("\\", "")
    return answer or default or sys.exit("Cancelado: no se cambió nada.")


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
        for path in [registration] + [os.path.join(args.app_dir, n) for n in FILES + ("config.json",)]:
            if os.path.exists(path):
                os.remove(path)
        if os.path.isdir(args.app_dir) and not os.listdir(args.app_dir):
            os.rmdir(args.app_dir)
        print("Programa local quitado. Tus notas siguen en la bóveda.")
        return

    if not os.path.isdir(args.browser_dir):
        sys.exit("No se encontró Google Chrome en: " + args.browser_dir)
    vault = args.vault or ask("Arrastra aquí la carpeta de tu bóveda de Obsidian y pulsa Enter: ")
    inside = args.folder or ask("Carpeta para las notas dentro de la bóveda [Pestañas]: ", "Pestañas")
    folder = notes_folder(vault, inside)
    ident = extension_id()

    os.makedirs(args.app_dir, mode=0o700, exist_ok=True)
    os.makedirs(os.path.dirname(registration), exist_ok=True)
    config = {"folder": folder, "extension_id": ident}
    write_atomic(os.path.join(args.app_dir, "config.json"),
                 json.dumps(config, ensure_ascii=False, indent=2).encode("utf-8"), 0o600)
    for name in FILES:
        with open(os.path.join(HERE, name), "rb") as handle:
            write_atomic(os.path.join(args.app_dir, name), handle.read(),
                         0o700 if name == "host.py" else 0o600)
    manifest = {
        "name": HOST_NAME,
        "description": "Writes the Pestañas notes into one Obsidian folder",
        "path": os.path.join(os.path.abspath(args.app_dir), "host.py"),
        "type": "stdio",
        "allowed_origins": ["chrome-extension://%s/" % ident],
    }
    write_atomic(registration, json.dumps(manifest, indent=2).encode("utf-8"), 0o644)
    print("Listo. Las notas quedarán en: " + folder)


if __name__ == "__main__":
    main()
