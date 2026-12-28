"""Reads and writes the two notes of the extension inside a single folder.

Rules enforced here, regardless of what the extension sends:
- Only two fixed file names are used, relative to an open directory descriptor.
- Page-derived text is escaped, so it can never become active Markdown.
- Text already in a note is never rewritten: only a checkbox mark changes, or a
  whole block moves verbatim between the two notes.
- A write that would overwrite an edit made meanwhile is undone and recomputed.
"""

import ctypes
import errno
import fcntl
import hashlib
import os
import re
import secrets
import stat
import time
import unicodedata
from urllib.parse import urlsplit

TASKS = "Tareas.md"
ARCHIVE = "Archivo.md"
HEADERS = {
    TASKS: "---\ntipo: tareas\n---\n\n# Pestañas\n\n## Pendientes\n",
    ARCHIVE: "---\ntipo: archivo\n---\n\n# Pestañas archivadas\n",
}
SECTION = "## Pendientes"
KINDS = {"leer": "Leer", "hacer": "Hacer", "consultar": "Consultar"}

ID_RE = re.compile(r"^pst-[a-z0-9]{16}\Z")
ANCHOR_RE = re.compile(r"\s\^(pst-[a-z0-9]{16})\s*$")
CHECKBOX_RE = re.compile(r"^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\].*)$", re.S)

MAX_ITEMS = 500
MAX_NOTE_BYTES = 20 * 1024 * 1024
ATTEMPTS = 6

RENAME_SWAP = 0x2
RENAME_EXCL = 0x4
_libc = ctypes.CDLL(None, use_errno=True)


class NoteError(Exception):
    """An expected failure, identified by a stable code the extension knows."""

    def __init__(self, code, detail=""):
        super().__init__(code + (": " + detail if detail else ""))
        self.code = code


class Conflict(Exception):
    """The note changed between reading and writing it."""


# --- Text coming from pages -------------------------------------------------

def plain(value, limit):
    """One line of visible text: no controls, line breaks or bidi overrides."""
    if not isinstance(value, str):
        return ""
    out = []
    for char in value[: limit * 4]:
        if char.isspace():
            out.append(" ")
        elif char == "\u200d" or unicodedata.category(char)[0] != "C":
            out.append(char)
    text = " ".join("".join(out).split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def escape(value, limit):
    """Escape everything Obsidian could turn into formatting, a link or a tag."""
    text = re.sub(r"([\\`*_\[\]<>#|~=$%^&!{}@])", r"\\\1", plain(value, limit))
    text = text.replace("://", ":\\/\\/")
    return re.sub(r"(?i)\bwww\.", lambda m: m.group(0)[:-1] + "\\.", text)


def safe_url(value):
    """An http(s) URL that cannot break out of a Markdown <...> target."""
    if not isinstance(value, str) or not value or len(value) > 4000:
        return None
    if any(c.isspace() or unicodedata.category(c)[0] == "C" for c in value):
        return None
    try:
        parts = urlsplit(value)
        host = parts.hostname
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not host or "@" in parts.netloc:
        return None
    return re.sub(r'[<>()\[\]\\`|"^{}]', lambda m: "%%%02X" % ord(m.group(0)), value)


def render(item):
    kind = KINDS.get(item.get("kind"), KINDS["leer"])
    title = escape(item.get("title"), 200) or "Sin título"
    task = escape(item.get("task"), 200)
    minutes = item.get("minutes")
    head = "- [%s] %s: %s" % ("x" if item["want"]["done"] else " ", kind, task or title)
    if isinstance(minutes, int) and not isinstance(minutes, bool) and 0 < minutes <= 600:
        head += " (%d min)" % minutes
    lines = [head + " ^" + item["id"]]
    url = safe_url(item.get("url"))
    lines.append("\t- [%s](<%s>)" % (title, url) if url else "\t- " + title)
    summary = escape(item.get("summary"), 600)
    if summary:
        lines.append("\t- " + summary)
    if item.get("noSummary") is True:
        lines.append("\t- Sin resumen")
    return lines


# --- Pure merge --------------------------------------------------------------

def parse_items(raw):
    if not isinstance(raw, list) or len(raw) > MAX_ITEMS:
        raise NoteError("bad_request", "items")
    seen = set()
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            raise NoteError("bad_request", "item")
        if not ID_RE.match(item["id"]) or item["id"] in seen:
            raise NoteError("bad_request", "id")
        seen.add(item["id"])
        for key in ("want", "base"):
            flags = item.get(key)
            if key == "base" and flags is None:
                continue
            if not isinstance(flags, dict) or not all(
                isinstance(flags.get(name), bool) for name in ("done", "archived")
            ):
                raise NoteError("bad_request", key)
    return raw


def index(lines):
    """Map each item id to its first line."""
    found = {}
    for number, line in enumerate(lines):
        match = ANCHOR_RE.search(line)
        if match:
            found.setdefault(match.group(1), number)
    return found


def indent_of(line):
    return len(line) - len(line.lstrip(" \t"))


def block_end(lines, start):
    """End of a list item: everything nested below it, as the owner left it."""
    base, end = indent_of(lines[start]), start + 1
    for number in range(start + 1, len(lines)):
        if not lines[number].strip():
            continue
        if indent_of(lines[number]) <= base:
            break
        end = number + 1
    return end


def insert(name, lines, block):
    """Add a block at the end of its section, or of the note."""
    start, end = 0, len(lines)
    if name == TASKS:
        for number, line in enumerate(lines):
            if line.strip() == SECTION:
                start = number + 1
                for other in range(start, len(lines)):
                    if re.match(r"#{1,2}\s", lines[other]):
                        end = other
                        break
                break
    while end > start and not lines[end - 1].strip():
        end -= 1
    newline = "\r" if any(line.endswith("\r") for line in lines) else ""
    fresh = [line.rstrip("\r") + newline for line in block]
    # A list right after a paragraph or a heading reads better with a gap.
    if end and not re.match(r"\s|[-*+]\s", lines[end - 1]):
        fresh.insert(0, newline)
    if end == len(lines):
        # Keep the note ending in a line break without touching other text.
        lines[end:end] = fresh + [""]
    else:
        lines[end:end] = fresh


def pick(want, base, seen):
    """Three-way merge of a flag: a change made in the extension wins once."""
    return want if want != base else seen


def dedent(block):
    """A block as a top-level list item, so nesting does not affect moves."""
    prefix = block[0][:indent_of(block[0])]
    return [(l[len(prefix):] if l.startswith(prefix) else l).rstrip("\r") for l in block]


def merge(texts, items, remove):
    """Return new texts and one result per item.

    `texts` maps note name to its text, or None when the note does not exist.
    With remove=False a moved block stays in both notes, so that a crash
    between the two writes can duplicate a block but never lose it.
    """
    lines = {name: None if text is None else text.split("\n") for name, text in texts.items()}
    # A note that is not there deleted nothing, also after its first line is written.
    present = {name for name, text in texts.items() if text is not None}
    nothing = {"done": False, "archived": False}

    def find(ident):
        places = {name: index(ls).get(ident) for name, ls in lines.items() if ls is not None}
        return {name: at for name, at in places.items() if at is not None}

    # Checkboxes first, in every copy: moves compare whole blocks, which may
    # contain other items nested by the owner.
    marks, depth = {}, {}
    for item in items:
        base = item.get("base") or nothing
        boxes = []
        for name, at in find(item["id"]).items():
            depth[item["id"]] = min(depth.get(item["id"], 1000), indent_of(lines[name][at]))
            match = CHECKBOX_RE.match(lines[name][at])
            if match:
                boxes.append((name, at, match, match.group(2) in "xX"))
        # Without a checkbox the owner turned the task into something else.
        changed = any(seen != base["done"] for _, _, _, seen in boxes)
        seen_done = base["done"] != changed
        done = pick(item["want"]["done"], base["done"], seen_done) if boxes else item["want"]["done"]
        for name, at, match, seen in boxes:
            if seen != done:
                lines[name][at] = match.group(1) + ("x" if done else " ") + match.group(3)
        marks[item["id"]] = done

    results = []
    for item in sorted(items, key=lambda entry: depth.get(entry["id"], 0)):
        ident, want = item["id"], item["want"]
        base = item.get("base") or nothing
        where = find(ident)

        if not where:
            home = ARCHIVE if base["archived"] else TASKS
            if item.get("lookup") is True or (item.get("base") and home in present):
                results.append({"id": ident, "status": "deleted"})
                continue
            target = ARCHIVE if want["archived"] else TASKS
            if lines[target] is None:
                lines[target] = HEADERS[target].split("\n")
            insert(target, lines[target], render(item))
            results.append({"id": ident, "status": "ok", **want})
            continue

        blocks = {n: dedent(lines[n][at:block_end(lines[n], at)]) for n, at in where.items()}
        if len(where) == 2:
            twins = blocks[TASKS] == blocks[ARCHIVE]
            # Cloud services deliver each note on its own, so half of a move
            # made elsewhere looks like a copy: the new place is the right one.
            seen = twins != base["archived"]
        else:
            twins = False
            seen = ARCHIVE in where
        archived = pick(want["archived"], base["archived"], seen)
        target, other = (ARCHIVE, TASKS) if archived else (TASKS, ARCHIVE)

        if target not in where:
            if lines[target] is None:
                lines[target] = HEADERS[target].split("\n")
            insert(target, lines[target], blocks[other])
        # Drop the original of a move, but never a copy that differs.
        if remove and other in where and (twins or target not in where):
            at = where[other]
            del lines[other][at:block_end(lines[other], at)]
        results.append({"id": ident, "status": "ok", "done": marks[ident], "archived": archived})
    merged = {name: None if ls is None else "\n".join(ls) for name, ls in lines.items()}
    return merged, results


# --- Files -------------------------------------------------------------------

def _rename(dir_fd, source, target, flags):
    done = _libc.renameatx_np(
        dir_fd, os.fsencode(source), dir_fd, os.fsencode(target), ctypes.c_uint(flags)
    )
    if done != 0:
        code = ctypes.get_errno()
        raise OSError(code, os.strerror(code), target)


def name_of(info):
    return hashlib.sha256(b"%d %d" % (info.st_ino, int(info.st_birthtime))).hexdigest()[:16]


class Folder:
    """The only directory this program works in, locked while it is open."""

    def __init__(self, path, quiet_seconds=1.0):
        self.path = path
        self.quiet = quiet_seconds
        self.fd = None

    def __enter__(self):
        parent = os.path.dirname(self.path)
        if not os.path.isdir(parent):
            raise NoteError("folder_missing", parent)
        try:
            os.mkdir(self.path, 0o755)
        except FileExistsError:
            pass
        try:
            self.fd = os.open(self.path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        except OSError as error:
            if error.errno in (errno.ELOOP, errno.ENOTDIR):
                raise NoteError("unsafe_folder")
            raise
        # Every Chrome profile runs its own copy of this program. Locking the
        # folder itself serializes them without leaving a file in the vault.
        deadline = time.monotonic() + 20
        while True:
            try:
                fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                return self
            except BlockingIOError:
                if time.monotonic() > deadline:
                    self.__exit__()
                    raise NoteError("busy")
                time.sleep(0.02)

    def __exit__(self, *_):
        if self.fd is not None:
            os.close(self.fd)
            self.fd = None

    def name(self):
        """Names this very folder: the same after moving it, another if it is made again."""
        return name_of(os.fstat(self.fd))

    def read(self, name, settle=True):
        """Bytes of a note, or None if it does not exist."""
        for _ in range(20):
            try:
                fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.fd)
            except FileNotFoundError:
                if self._exists("." + name + ".icloud"):
                    raise NoteError("icloud_pending", name)
                return None
            except OSError as error:
                if error.errno == errno.ELOOP:
                    raise NoteError("unsafe_file", name)
                raise
            with os.fdopen(fd, "rb") as handle:
                info = os.fstat(handle.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                    raise NoteError("unsafe_file", name)
                if info.st_size > MAX_NOTE_BYTES:
                    raise NoteError("too_big", name)
                # An editor may be halfway through saving: let it finish.
                age = time.time() - info.st_mtime
                if settle and 0 <= age < self.quiet:
                    time.sleep(self.quiet - age)
                    if os.fstat(handle.fileno()).st_mtime != info.st_mtime:
                        continue
                return handle.read()
        raise NoteError("busy")

    def _exists(self, name):
        try:
            os.stat(name, dir_fd=self.fd, follow_symlinks=False)
            return True
        except FileNotFoundError:
            return False

    def write(self, name, expected, content):
        """Replace a note atomically, only if it still holds `expected`."""
        temp = ".%s.%s.tmp" % (name, secrets.token_hex(6))
        mode = 0o644
        if expected is not None:
            try:
                mode = stat.S_IMODE(os.stat(name, dir_fd=self.fd).st_mode)
            except FileNotFoundError:
                raise Conflict()
        fd = os.open(
            temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=self.fd
        )
        keep = False
        try:
            with os.fdopen(fd, "wb") as handle:
                handle.write(content)
                handle.flush()
                os.fchmod(handle.fileno(), mode)
                os.fsync(handle.fileno())
            if expected is None:
                try:
                    _rename(self.fd, temp, name, RENAME_EXCL)
                except FileExistsError:
                    raise Conflict()
            else:
                keep = True
                self._swap(name, temp, expected, content)
                keep = False
            os.fsync(self.fd)
        except Conflict:
            keep = False
            raise
        finally:
            if not keep:
                try:
                    os.unlink(temp, dir_fd=self.fd)
                except FileNotFoundError:
                    pass

    def _swap(self, name, temp, expected, content):
        """Exchange both files, then check what was really replaced.

        Checking first and renaming later would leave a gap where an edit made
        in Obsidian is lost. Here the replaced version is still at hand.
        """
        try:
            _rename(self.fd, temp, name, RENAME_SWAP)
        except FileNotFoundError:
            raise Conflict()
        time.sleep(0.02)
        placed, replaced = content, self.read(temp, settle=False)
        if replaced == expected:
            return
        # Put the newer version back; repeat if it changed again meanwhile.
        for attempt in range(ATTEMPTS):
            try:
                _rename(self.fd, temp, name, RENAME_SWAP)
            except FileNotFoundError:
                raise Conflict()
            placed, previous = replaced, placed
            replaced = self.read(temp, settle=False)
            if replaced == previous:
                if attempt:
                    # Two edits landed on different versions within an instant.
                    # Both cannot be the note, so keep the other one visible.
                    copy = "%s (copia %s).md" % (name[:-3], secrets.token_hex(3))
                    _rename(self.fd, temp, copy, RENAME_EXCL)
                raise Conflict()
        raise NoteError("busy")


def decode(name, data):
    if data is None:
        return None
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        raise NoteError("not_text", name)


def encode(texts):
    return {name: None if text is None else text.encode("utf-8") for name, text in texts.items()}


def sync(path, raw_items, quiet_seconds=1.0):
    items = parse_items(raw_items)
    with Folder(path, quiet_seconds) as folder:
        return sync_open(folder, items)[0]


def sync_open(folder, items):
    """Returns the results and the notes that were not there."""
    missing = None
    for _ in range(ATTEMPTS):
        before = {name: folder.read(name) for name in (TASKS, ARCHIVE)}
        if missing is None:
            missing = [name for name, data in before.items() if data is None]
        texts = {name: decode(name, data) for name, data in before.items()}
        # Copy moved blocks first and drop the originals afterwards.
        copied, _results = merge(texts, items, remove=False)
        final, results = merge(copied, items, remove=True)
        try:
            for step in (encode(copied), encode(final)):
                for name, data in step.items():
                    if data != before[name]:
                        folder.write(name, before[name], data)
                        before[name] = data
            return results, missing
        except Conflict:
            continue
    raise NoteError("busy")
