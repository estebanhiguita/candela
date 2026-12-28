"""Native messaging host: one JSON message in, one JSON message out.

Chrome starts it for a single message and it exits right after. It opens no
ports and accepts only one extension and one folder, or none when it is only
used to read the memory. The installer puts both, with this code, inside the
program that launcher.c describes.
"""

import errno
import json
import struct
import sys

import mac_memory
import note_store

PROTOCOL = 1
MAX_REQUEST = 8 * 1024 * 1024


def read_exact(stream, size):
    data = b""
    while len(data) < size:
        chunk = stream.read(size - len(data))
        if not chunk:
            raise note_store.NoteError("bad_request", "truncated")
        data += chunk
    return data


def read_message(stream):
    size = struct.unpack("=I", read_exact(stream, 4))[0]
    if size > MAX_REQUEST:
        raise note_store.NoteError("bad_request", "size")
    try:
        message = json.loads(read_exact(stream, size).decode("utf-8"))
    except (ValueError, RecursionError):
        raise note_store.NoteError("bad_request", "json")
    if not isinstance(message, dict) or message.get("protocol") != PROTOCOL:
        raise note_store.NoteError("bad_request", "protocol")
    return message


def handle(folder, extension, argv, stream, place="obsidian", unnamed=""):
    if len(argv) < 2 or argv[1] != "chrome-extension://%s/" % extension:
        raise note_store.NoteError("forbidden")
    message = read_message(stream)
    kind = message.get("type")
    if kind == "memory":
        # Never opens the folder: it must work even if macOS denies it.
        return {"ok": True, "memory": mac_memory.read()}
    if kind not in ("ping", "sync"):
        raise note_store.NoteError("bad_request", "type")
    if folder is None:
        # The owner chose to keep no notes. That is not a failure.
        return {"ok": True, "place": place, "results": []}
    items = note_store.parse_items(message.get("items")) if kind == "sync" else []
    with note_store.Folder(folder) as notes:
        about = {"place": place, "notes": notes.name(), "unnamed": notes.name() == unnamed}
        if kind == "ping":
            return {"ok": True, **about}
        # What the extension knows may be about other notes, and a line missing
        # here was not deleted by anybody. Before version 1.8 they had no name.
        known = message.get("notes") or ""
        silent = "notes" not in message and not any(item.get("base") for item in items)
        if known != about["notes"] and not silent and not (about["unnamed"] and not known):
            return {"ok": False, "error": "other_notes", **about}
        results, missing = note_store.sync_open(notes, items)
        return {"ok": True, "results": results, "missing": missing, **about}


def main(folder, extension, place="obsidian", unnamed=""):
    """`place` is obsidian, folder or none. `unnamed` is the name
    of the folder if version 1.7 or earlier used it, when they had none."""
    try:
        reply = handle(folder, extension, sys.argv, sys.stdin.buffer, place, unnamed)
    except note_store.NoteError as error:
        reply = {"ok": False, "error": error.code}
    except OSError as error:
        denied = error.errno in (errno.EPERM, errno.EACCES)
        reply = {"ok": False, "error": "no_access" if denied else "io_error"}
    except Exception:  # The extension must always get an answer.
        reply = {"ok": False, "error": "internal"}
    reply["place"] = place
    data = json.dumps(reply).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()
