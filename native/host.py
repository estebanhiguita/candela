"""Native messaging host: one JSON message in, one JSON message out.

Chrome starts it for a single message and it exits right after. It opens no
ports and accepts only one extension and one folder. The installer puts both,
with this code, inside the program that launcher.c describes.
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


def handle(folder, extension, argv, stream):
    if len(argv) < 2 or argv[1] != "chrome-extension://%s/" % extension:
        raise note_store.NoteError("forbidden")
    message = read_message(stream)
    if message.get("type") == "memory":
        # Never opens the folder: it must work even if macOS denies it.
        return {"ok": True, "memory": mac_memory.read()}
    if message.get("type") == "ping":
        with note_store.Folder(folder):
            return {"ok": True}
    if message.get("type") == "sync":
        return {"ok": True, "results": note_store.sync(folder, message.get("items"))}
    raise note_store.NoteError("bad_request", "type")


def main(folder, extension):
    try:
        reply = handle(folder, extension, sys.argv, sys.stdin.buffer)
    except note_store.NoteError as error:
        reply = {"ok": False, "error": error.code}
    except OSError as error:
        denied = error.errno in (errno.EPERM, errno.EACCES)
        reply = {"ok": False, "error": "no_access" if denied else "io_error"}
    except Exception:  # The extension must always get an answer.
        reply = {"ok": False, "error": "internal"}
    data = json.dumps(reply).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()
