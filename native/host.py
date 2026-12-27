#!/usr/bin/python3 -IB
"""Native messaging host: one JSON message in, one JSON message out.

Chrome starts it for a single message and it exits right after. It opens no
ports and accepts only the extension listed in config.json, which the installer
writes next to this file.
"""

import errno
import json
import os
import struct
import sys

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)

import note_store  # noqa: E402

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


def load_config():
    try:
        with open(os.path.join(HERE, "config.json"), encoding="utf-8") as handle:
            config = json.load(handle)
        folder, extension = config["folder"], config["extension_id"]
    except (OSError, ValueError, KeyError, TypeError):
        raise note_store.NoteError("bad_config")
    if not isinstance(folder, str) or not os.path.isabs(folder):
        raise note_store.NoteError("bad_config")
    return folder, extension


def handle(argv, stream):
    folder, extension = load_config()
    if len(argv) < 2 or argv[1] != "chrome-extension://%s/" % extension:
        raise note_store.NoteError("forbidden")
    message = read_message(stream)
    if message.get("type") == "ping":
        with note_store.Folder(folder):
            return {"ok": True}
    if message.get("type") == "sync":
        return {"ok": True, "results": note_store.sync(folder, message.get("items"))}
    raise note_store.NoteError("bad_request", "type")


def main():
    try:
        reply = handle(sys.argv, sys.stdin.buffer)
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


if __name__ == "__main__":
    main()
