import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NATIVE = os.path.join(ROOT, "native")
sys.path.insert(0, NATIVE)
import install  # noqa: E402
import mac_memory  # noqa: E402
import note_store as ns  # noqa: E402


def ident(number):
    return "pst-%016d" % number


def item(number=1, done=False, archived=False, base=None, **extra):
    data = {
        "id": ident(number), "title": "Guía de riego", "url": "https://example.com/a",
        "kind": "leer", "task": "", "minutes": 5, "summary": "Cómo regar.",
        "want": {"done": done, "archived": archived}, "base": base,
    }
    data.update(extra)
    return data


OPEN = {"done": False, "archived": False}


class NotesCase(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.vault = os.path.realpath(self.temp.name)
        self.folder = os.path.join(self.vault, "Pestañas")

    def path(self, name=ns.TASKS):
        return os.path.join(self.folder, name)

    def text(self, name=ns.TASKS):
        with open(self.path(name), encoding="utf-8", newline="") as handle:
            return handle.read()

    def put(self, text, name=ns.TASKS):
        os.makedirs(self.folder, exist_ok=True)
        with open(self.path(name), "w", encoding="utf-8", newline="") as handle:
            handle.write(text)

    def sync(self, *items):
        return ns.sync(self.folder, list(items), quiet_seconds=0)


class SyncTest(NotesCase):
    def test_creates_note_with_frontmatter_and_checkbox(self):
        self.assertEqual(self.sync(item()), [{"id": ident(1), "status": "ok", **OPEN}])
        text = self.text()
        self.assertTrue(text.startswith("---\ntipo: tareas\n---\n"))
        self.assertIn("- [ ] Leer: Guía de riego (5 min) ^" + ident(1) + "\n", text)
        self.assertIn("\t- [Guía de riego](<https://example.com/a>)\n", text)

    def test_repeating_a_lost_reply_does_not_duplicate(self):
        self.sync(item())
        self.sync(item())
        self.assertEqual(self.text().count(ident(1)), 1)

    def test_check_in_note_counts_as_done(self):
        for mark in "xX":
            self.sync(item())
            self.put(self.text().replace("- [ ]", "- [%s]" % mark))
            self.assertTrue(self.sync(item(base=OPEN))[0]["done"])

    def test_check_in_note_survives_a_lost_first_reply(self):
        self.sync(item())
        self.put(self.text().replace("- [ ]", "- [x]"))
        self.assertTrue(self.sync(item(base=None))[0]["done"])

    def test_uncheck_in_note_reopens(self):
        self.sync(item(done=True))
        self.put(self.text().replace("- [x]", "- [ ]"))
        result = self.sync(item(done=True, base={"done": True, "archived": False}))
        self.assertFalse(result[0]["done"])

    def test_done_in_extension_only_changes_the_mark(self):
        self.sync(item())
        edited = self.text().replace("Guía de riego (5 min)", "Mi texto **propio**") + "\nNota mía\n"
        self.put(edited)
        self.sync(item(done=True, base=OPEN))
        self.assertEqual(self.text(), edited.replace("- [ ]", "- [x]"))

    def test_nothing_is_written_when_nothing_changes(self):
        self.sync(item())
        before = os.stat(self.path())
        self.sync(item(base=OPEN))
        self.assertEqual(before.st_ino, os.stat(self.path()).st_ino)

    def test_line_removed_by_owner_is_not_recreated(self):
        self.sync(item())
        self.put("# Solo esto\n")
        self.assertEqual(self.sync(item(base=OPEN))[0]["status"], "deleted")
        self.assertEqual(self.text(), "# Solo esto\n")

    def test_missing_note_is_recreated(self):
        self.sync(item())
        os.remove(self.path())
        self.assertEqual(self.sync(item(base=OPEN))[0]["status"], "ok")
        self.assertIn(ident(1), self.text())

    def test_missing_note_is_recreated_whole(self):
        self.assertEqual({r["status"] for r in self.sync(*[item(n, base=OPEN) for n in range(1, 6)])}, {"ok"})
        self.assertEqual(len(ns.index(self.text().split("\n"))), 5)

    def test_archive_moves_the_edited_block_and_back(self):
        self.sync(item(1), item(2))
        self.put(self.text().replace("^" + ident(1) + "\n", "^" + ident(1) + "\n\t- idea mía\n"))
        self.sync(item(1, archived=True, base=OPEN), item(2, base=OPEN))
        self.assertNotIn(ident(1), self.text())
        self.assertIn(ident(2), self.text())
        self.assertIn("\t- idea mía\n", self.text(ns.ARCHIVE))
        self.sync(item(1, base={"done": False, "archived": True}))
        self.assertIn("\t- idea mía\n", self.text())
        self.assertNotIn(ident(1), self.text(ns.ARCHIVE))

    def test_block_moved_by_hand_to_archive(self):
        self.sync(item())
        block = self.text()
        self.put("vacía\n")
        self.put(block, ns.ARCHIVE)
        self.assertTrue(self.sync(item(base=OPEN))[0]["archived"])

    def test_interrupted_move_is_finished(self):
        self.sync(item())
        self.put(self.text(), ns.ARCHIVE)
        self.sync(item(archived=True, base=OPEN))
        self.assertNotIn(ident(1), self.text())
        self.assertEqual(self.text(ns.ARCHIVE).count(ident(1)), 1)

    def test_half_of_a_move_made_on_another_device(self):
        self.sync(item())
        self.put(self.text() + "\t- idea mía\n")
        both = self.text()
        # The archive arrives first: the block is in both notes for a while.
        self.put(both, ns.ARCHIVE)
        self.assertTrue(self.sync(item(base=OPEN))[0]["archived"])
        self.assertIn("idea mía", self.text(ns.ARCHIVE))
        self.assertNotIn("idea mía", self.text())

    def test_copies_that_differ_are_left_alone(self):
        self.sync(item())
        self.put(self.text() + "\t- otra cosa\n", ns.ARCHIVE)
        for _ in range(3):
            self.assertFalse(self.sync(item(base=OPEN))[0]["archived"])
        self.assertIn(ident(1), self.text())
        self.assertIn("otra cosa", self.text(ns.ARCHIVE))

    def test_lookup_never_writes_but_finds_a_line_that_came_back(self):
        look = item(base=OPEN, lookup=True)
        self.assertEqual(self.sync(look)[0]["status"], "deleted")
        self.assertEqual(os.listdir(self.folder), [])
        self.sync(item())
        self.put(self.text().replace("- [ ]", "- [x]"))
        self.assertTrue(self.sync(look)[0]["done"])

    def test_nested_item_travels_with_its_parent(self):
        for order in ((1, 2), (2, 1)):
            for name in (ns.TASKS, ns.ARCHIVE):
                self.put("", name)
            self.put("- [ ] A ^%s\n\t- [ ] B ^%s\n\t\t- nota\n" % (ident(1), ident(2)))
            wants = {1: item(1, archived=True, base=OPEN), 2: item(2, done=True, base=OPEN)}
            results = self.sync(*[wants[n] for n in order])
            self.assertTrue(all(r["archived"] for r in results))
            self.assertNotIn("pst-", self.text())
            self.assertEqual(self.text(ns.ARCHIVE).count("pst-"), 2)
            self.assertIn("\t- [x] B", self.text(ns.ARCHIVE))

    def test_nested_item_moved_alone_becomes_top_level(self):
        self.put("- [ ] A ^%s\n\t- [ ] B ^%s\n\t\t- nota\n" % (ident(1), ident(2)))
        self.sync(item(1, base=OPEN), item(2, archived=True, base=OPEN))
        self.assertIn("\n- [ ] B ^%s\n\t- nota\n" % ident(2), self.text(ns.ARCHIVE))
        self.assertEqual(self.text(), "- [ ] A ^%s\n" % ident(1))

    def test_new_items_stay_inside_their_section(self):
        self.put("## Pendientes\n- [ ] mía\n\n## Otra\ntexto\n")
        self.sync(item())
        text = self.text()
        self.assertLess(text.index(ident(1)), text.index("## Otra"))
        self.assertTrue(text.startswith("## Pendientes\n- [ ] mía\n"))

    def test_keeps_windows_line_breaks(self):
        self.put("## Pendientes\r\n\r\nhola\r\n")
        self.sync(item())
        self.assertNotRegex(self.text(), r"(?<!\r)\n")

    def test_not_utf8_is_never_overwritten(self):
        os.makedirs(self.folder)
        with open(self.path(), "wb") as handle:
            handle.write(b"\xff\xfe")
        with self.assertRaises(ns.NoteError) as caught:
            self.sync(item())
        self.assertEqual(caught.exception.code, "not_text")

    def test_note_not_downloaded_from_icloud(self):
        os.makedirs(self.folder)
        open(self.path(".Tareas.md.icloud"), "w").close()
        with self.assertRaises(ns.NoteError) as caught:
            self.sync(item())
        self.assertEqual(caught.exception.code, "icloud_pending")
        self.assertFalse(os.path.exists(self.path()))


class ConfinementTest(NotesCase):
    def test_missing_vault_is_not_created(self):
        with self.assertRaises(ns.NoteError):
            ns.sync(os.path.join(self.vault, "no", "Pestañas"), [item()], 0)
        self.assertEqual(os.listdir(self.vault), [])

    def test_links_are_refused(self):
        outside = os.path.join(self.vault, "outside.md")
        open(outside, "w").close()
        os.makedirs(self.folder)
        for link in (os.symlink, os.link):
            link(outside, self.path())
            with self.assertRaises(ns.NoteError):
                self.sync(item())
            os.remove(self.path())
        os.rmdir(self.folder)
        os.mkdir(os.path.join(self.vault, "elsewhere"))
        os.symlink(os.path.join(self.vault, "elsewhere"), self.folder)
        with self.assertRaises(ns.NoteError):
            self.sync(item())
        self.assertEqual(os.path.getsize(outside), 0)

    def test_bad_ids_are_refused(self):
        for bad in ("../../x", "pst-1", ident(1) + "\n", None):
            with self.assertRaises(ns.NoteError):
                self.sync(item(id=bad))

    def test_only_notes_are_left_in_the_folder(self):
        self.sync(item(1), item(2, archived=True))
        self.assertEqual(sorted(os.listdir(self.folder)), [ns.ARCHIVE, ns.TASKS])


class InjectionTest(NotesCase):
    def test_text_stays_on_one_line_and_inactive(self):
        evil = "a\n- [x] b ^%s\r\u2028# t [[x]] ![i](javascript:x) <img src=x> #tag %%%%c%%%% $m$" % ident(9)
        self.sync(item(title=evil, task=evil, summary=evil, kind="hacer"))
        lines = [l for l in self.text().split("\n") if "javascript" in l]
        self.assertEqual(len(lines), 3)
        body = re.sub(r"\\.", "", self.text().split("## Pendientes")[1])
        self.assertNotIn("[[", body)
        self.assertNotIn("![", body)
        self.assertNotIn("<img", body)
        self.assertNotIn("%%", body)
        self.assertNotIn(" #", body)
        self.assertEqual(list(ns.index(self.text().split("\n"))), [ident(1)])

    def test_urls(self):
        for bad in ("javascript:alert(1)", "file:///etc/passwd", "obsidian://open", "https://u:p@e.com",
                    "https://e.com/a b", "https://e.com/\n- x", "data:text/html,x", "", None, "https://"):
            self.assertIsNone(ns.safe_url(bad), bad)
        self.assertEqual(ns.safe_url("https://e.com/a>(b)"), "https://e.com/a%3E%28b%29")

    def test_bare_addresses_and_direction_marks(self):
        out = ns.escape("ver https://e.com www.e.com \u202egpj.exe", 200)
        self.assertNotIn("://", out)
        self.assertNotIn("www.", out)
        self.assertNotIn("\u202e", out)


class ConcurrencyTest(NotesCase):
    def race(self, count):
        self.sync(item(1))
        real, edits = ns._rename, []

        def racing(fd, source, target, flags):
            if len(edits) < count:
                edits.append(1)
                with open(self.path(), "a", encoding="utf-8") as handle:
                    handle.write("edición %d\n" % len(edits))
            return real(fd, source, target, flags)

        with mock.patch.object(ns, "_rename", racing):
            self.sync(item(1, base=OPEN), item(2))
        return self.text()

    def test_edit_made_during_the_write_is_kept(self):
        text = self.race(1)
        for expected in ("edición 1", ident(1), ident(2)):
            self.assertEqual(text.count(expected), 1, text)
        self.assertEqual(os.listdir(self.folder), [ns.TASKS])

    def test_colliding_edits_are_both_kept(self):
        text = self.race(2)
        self.assertIn(ident(2), text)
        self.assertIn("edición 2", text)
        copies = [name for name in os.listdir(self.folder) if "copia" in name]
        self.assertEqual(len(copies), 1)
        self.assertIn("edición 1", self.text(copies[0]))

    def test_many_profiles_at_once(self):
        errors = []

        def work(start):
            try:
                for number in range(start, start + 5):
                    ns.sync(self.folder, [item(number)], 0)
            except Exception as error:
                errors.append(error)

        threads = [threading.Thread(target=work, args=(n * 10,)) for n in range(6)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(errors, [])
        self.assertEqual(len(ns.index(self.text().split("\n"))), 30)


def frame(message):
    data = json.dumps(message).encode()
    return struct.pack("=I", len(data)) + data


class HostTest(NotesCase):
    def setUp(self):
        super().setUp()
        os.mkdir(os.path.join(self.vault, ".obsidian"))
        self.browser = os.path.join(self.vault, "browser")
        self.app = os.path.join(self.vault, "app dir")
        os.mkdir(self.browser)
        self.install("--vault", self.vault, "--folder", "Pestañas")

    def install(self, *args, ok=True, typed="", native=NATIVE, home=None):
        run = subprocess.run(
            [os.path.join(native, "install.command"), "--browser-dir", self.browser,
             "--app-dir", self.app, *args], capture_output=True, text=True, input=typed,
            env={**os.environ, "HOME": home or os.environ["HOME"]})
        self.assertEqual(run.returncode == 0, ok, run.stderr)
        registration = os.path.join(self.browser, "NativeMessagingHosts", "dev.pestanas.notes.json")
        if os.path.exists(registration):
            with open(registration) as handle:
                self.manifest = json.load(handle)
        return run

    def old_version(self, commit):
        old = os.path.join(self.vault, "old-" + commit)
        os.makedirs(os.path.join(old, "native"))
        os.makedirs(os.path.join(old, "extension"))
        names = ["native/host.py", "native/install.py", "native/install.command", "native/launcher.c",
                 "native/note_store.py", "extension/manifest.json"]
        if commit != "7fdbf87":
            names.append("native/mac_memory.py")
        for name in names:
            shown = subprocess.run(["git", "-C", ROOT, "show", commit + ":" + name], capture_output=True)
            if shown.returncode:
                self.skipTest("version %s is not in this copy" % commit)
            with open(os.path.join(old, name), "wb") as handle:
                handle.write(shown.stdout)
            os.chmod(os.path.join(old, name), 0o755)
        return os.path.join(old, "native")

    def call(self, message, origin=None, raw=None):
        data = raw if raw is not None else json.dumps(message).encode()
        framed = raw if raw is not None else struct.pack("=I", len(data)) + data
        run = subprocess.run([self.manifest["path"], origin or self.manifest["allowed_origins"][0]],
                             input=framed, capture_output=True)
        self.assertEqual(struct.unpack("=I", run.stdout[:4])[0], len(run.stdout) - 4)
        self.assertEqual(run.stderr, b"")
        reply = json.loads(run.stdout[4:])
        self.notes, self.place = reply.pop("notes", None), reply.pop("place")
        self.unnamed, self.missing = reply.pop("unnamed", None), reply.pop("missing", None)
        return reply

    def test_round_trip(self):
        self.assertEqual(self.call({"protocol": 1, "type": "ping"}), {"ok": True})
        reply = self.call({"protocol": 1, "type": "sync", "items": [item()]})
        self.assertTrue(reply["ok"])
        self.assertIn(ident(1), self.text())

    def test_memory_is_read_even_without_access_to_the_folder(self):
        os.chmod(self.folder, 0)
        self.addCleanup(os.chmod, self.folder, 0o700)
        reply = self.call({"protocol": 1, "type": "memory", "items": ["$(id)"], "name": "hw.memsize"})
        self.assertTrue(reply["ok"], reply)
        memory = reply["memory"]
        self.assertEqual(sorted(memory), ["available", "level", "swap", "total"])
        self.assertIn(memory["level"], (1, 2, 4))
        shown = subprocess.check_output(["/usr/sbin/sysctl", "-n", "hw.memsize"], text=True)
        self.assertEqual(memory["total"], int(shown))
        self.assertTrue(0 < memory["available"] < memory["total"])
        self.assertGreaterEqual(memory["swap"], 0)
        self.assertEqual(self.call({"protocol": 1, "type": "memory"}, "chrome-extension://%s/" % ("a" * 32))["error"], "forbidden")

    def test_memory_that_cannot_be_read_is_an_error_and_not_a_number(self):
        with mock.patch.object(mac_memory, "_sysctl", lambda *_: (3,)):
            with self.assertRaises(ns.NoteError):
                mac_memory.read()

    def test_version_1_3_is_upgraded_in_place(self):
        old = self.old_version("7fdbf87")
        self.install("--uninstall")
        self.install("--vault", self.vault, "--folder", "Pestañas", native=old)
        before = self.manifest["path"]
        run = subprocess.run([before, self.manifest["allowed_origins"][0]], input=frame(
            {"protocol": 1, "type": "sync", "items": [item()]}), capture_output=True)
        self.assertTrue(json.loads(run.stdout[4:])["ok"])
        self.assertIn("Listo", self.install(typed="\n").stdout)
        self.assertNotEqual(self.manifest["path"], before)
        self.assertFalse(os.path.exists(before))
        self.assertTrue(self.call({"protocol": 1, "type": "memory"})["ok"])
        self.assertEqual(self.call({"protocol": 1, "type": "sync", "items": [item(base=OPEN)]})["results"][0]["status"], "ok")
        self.assertEqual(self.text().count(ident(1)), 1)

    def test_other_extension_is_refused(self):
        reply = self.call({"protocol": 1, "type": "ping"}, "chrome-extension://%s/" % ("a" * 32))
        self.assertEqual(reply["error"], "forbidden")

    def test_garbage_gets_an_answer(self):
        for raw in (b"", b"\x01", b"\xff\xff\xff\xff", b"\x02\x00\x00\x00[]", b"\x01\x00\x00\x00{"):
            self.assertEqual(self.call(None, raw=raw)["error"], "bad_request")

    def test_folder_and_extension_are_part_of_the_program(self):
        # Nothing next to it can point the permission somewhere else.
        other = os.path.join(self.vault, "otra")
        with open(os.path.join(self.app, "config.json"), "w") as handle:
            json.dump({"folder": other, "extension_id": "a" * 32}, handle)
        with open(os.path.join(os.path.dirname(self.manifest["path"]), "note_store.py"), "w") as handle:
            handle.write("raise SystemExit(9)")
        self.assertTrue(self.call({"protocol": 1, "type": "sync", "items": [item()]})["ok"])
        self.assertIn(ident(1), self.text())
        self.assertFalse(os.path.exists(other))

    def test_nothing_inherited_changes_what_runs(self):
        with mock.patch.dict(os.environ, {"DEVELOPER_DIR": "/nowhere", "PYTHONHOME": "/nowhere", "PATH": "/nowhere"}):
            self.assertEqual(self.call({"protocol": 1, "type": "ping"}), {"ok": True})

    def test_python_is_not_looked_up_when_it_runs(self):
        # /usr/bin/python3 trusts a list of tools that any program can write.
        code = "import os, subprocess; print(subprocess.check_output(['/bin/ps', '-o', 'args=', '-p', str(os.getpid())], text=True))"
        os.makedirs(os.path.join(self.vault, "build"))
        program = install.build(os.path.join(self.vault, "build"), code.encode())
        with open(program, "rb") as handle:
            data = handle.read()
        self.assertIn(os.fsencode(install.find_python()), data)
        self.assertNotIn(b"\0/usr/bin/python3\0", data)
        self.assertIn("Python", subprocess.run([program], capture_output=True, text=True).stdout)

    def test_a_damaged_program_is_built_again(self):
        with open(self.manifest["path"], "wb") as handle:
            handle.write(b"junk")
        self.install(typed="\n")
        self.assertEqual(self.call({"protocol": 1, "type": "ping"}), {"ok": True})

    def test_a_failed_update_keeps_the_old_version(self):
        hosts = os.path.join(self.browser, "NativeMessagingHosts")
        config = os.path.join(self.app, "config.json")
        with open(config, "w") as handle:
            json.dump({"folder": self.folder, "extension_id": "a" * 32}, handle)
        os.chmod(hosts, 0o500)
        self.addCleanup(os.chmod, hosts, 0o700)
        self.install("--vault", self.vault, "--folder", "Otra", ok=False)
        with open(config) as handle:
            self.assertIn("extension_id", json.load(handle))

    def test_uninstall_removes_an_interrupted_build(self):
        os.mkdir(os.path.join(self.app, install.BUILD + "a_medias"))
        self.install("--uninstall")
        self.assertFalse(os.path.exists(self.app))

    def test_program_is_signed_and_hardened(self):
        program = self.manifest["path"]
        subprocess.run(["/usr/bin/codesign", "--verify", "--strict", program], check=True)
        shown = subprocess.run(["/usr/bin/codesign", "-dv", program], capture_output=True, text=True).stderr
        self.assertIn("runtime", shown)
        self.assertIn("Identifier=dev.pestanas.notes", shown)

    def test_macos_answers_for_the_program_and_not_for_python(self):
        # Python must be a child: replacing the program would lose the permission.
        code = "import os, sys, subprocess; sys.stdout.write(subprocess.check_output(['/bin/ps', '-o', 'comm=', '-p', str(os.getppid())], text=True))"
        os.makedirs(os.path.join(self.vault, "build"))
        program = install.build(os.path.join(self.vault, "build"), code.encode())
        shown = subprocess.run([program], capture_output=True, text=True).stdout
        self.assertTrue(shown.strip().endswith("/Pestanas"), shown)

    def test_installing_again_keeps_the_same_program(self):
        # Rebuilding it would lose the permission given by the owner.
        before = os.stat(self.manifest["path"])
        self.install(typed="\n")
        after = os.stat(self.manifest["path"])
        self.assertEqual((before.st_ino, before.st_mtime_ns), (after.st_ino, after.st_mtime_ns))

    def test_another_folder_replaces_the_program(self):
        old = self.manifest["path"]
        for name in ("host.py", "note_store.py"):  # Left by version 1.1.
            open(os.path.join(self.app, name), "w").close()
        self.install("--vault", self.vault, "--folder", "Otra")
        self.assertFalse(os.path.exists(old))
        self.assertEqual(len(os.listdir(self.app)), 2)
        self.folder = os.path.join(self.vault, "Otra")
        self.assertTrue(self.call({"protocol": 1, "type": "sync", "items": [item()]})["ok"])
        self.assertIn(ident(1), self.text())

    def test_installer_says_when_the_folder_cannot_be_used(self):
        os.chmod(self.folder, 0)
        self.addCleanup(os.chmod, self.folder, 0o700)
        self.assertEqual(self.call({"protocol": 1, "type": "ping"})["error"], "no_access")
        self.assertIn("Archivos y carpetas", self.install(typed="\n", ok=False).stderr)

    def test_installer_rejects_folders_outside_the_vault(self):
        self.install("--vault", self.vault, "--folder", "../x", ok=False)
        self.install("--vault", self.browser, "--folder", "x", ok=False)

    # --- Without Obsidian -------------------------------------------------------

    def home(self):
        home = os.path.join(self.vault, "casa")
        for name in ("Documents", "Library/Mobile Documents/com~apple~CloudDocs", "Library/Preferences"):
            os.makedirs(os.path.join(home, name))
        return home

    def test_updating_from_1_4_to_1_7_changes_nothing_in_obsidian(self):
        for commit in ("00fb247", "b0a4036"):  # Nothing changed here in between.
            old = self.old_version(commit)
            self.install("--uninstall")
            self.install("--vault", self.vault, "--folder", "Pestañas", native=old)
            subprocess.run([self.manifest["path"], self.manifest["allowed_origins"][0]], check=True, capture_output=True,
                           input=frame({"protocol": 1, "type": "sync", "items": [item(1), item(2)]}))
            # The owner's changes, still unseen by the extension.
            self.put(self.text().replace("- [ ] Leer", "- [x] Leer", 1) + "\nNota mía\n")
            before = self.text()
            if commit == "b0a4036":
                # Made again before the extension knows its name: they are other notes.
                self.install(typed="\n")
                os.rename(self.folder, self.folder + "2")
                self.call({"protocol": 1, "type": "ping"})
                self.assertFalse(self.unnamed)
                os.rmdir(self.folder)
                os.rename(self.folder + "2", self.folder)
            shown = self.install(typed="\n").stdout
            self.assertIn("Tus notas están en: " + self.folder, shown)
            self.assertNotIn("anteriores", shown)
            self.assertEqual(self.text(), before)
            # Also for an extension that has not been reloaded and does not name the notes.
            results = self.call({"protocol": 1, "type": "sync", "items": [item(1, base=OPEN), item(2, base=OPEN)]})["results"]
            self.assertEqual([r["done"] for r in results], [True, False])
            self.assertEqual((self.place, self.unnamed), ("obsidian", True))
            self.assertEqual(self.text(), before)
            self.install(typed="\n")
            self.assertTrue(self.call({"protocol": 1, "type": "sync", "items": [item(1, base=OPEN)]})["ok"])
            os.remove(self.path())

    def test_any_folder_without_obsidian(self):
        home = self.home()
        self.install("--uninstall")
        shown = self.install(typed="2\n\n\n", home=home).stdout
        self.folder = os.path.join(home, "Documents", "Candela")
        self.assertIn("Las notas quedarán en: " + self.folder, shown)
        reply = self.call({"protocol": 1, "type": "sync", "items": [item(1), item(2, archived=True)]})
        self.assertEqual([r["status"] for r in reply["results"]], ["ok", "ok"])
        self.assertEqual(self.place, "folder")
        self.assertIn(ident(1), self.text())
        self.assertIn(ident(2), self.text(ns.ARCHIVE))
        self.assertEqual(sorted(os.listdir(self.folder)), [ns.ARCHIVE, ns.TASKS])
        before = os.stat(self.manifest["path"]).st_mtime_ns
        self.install(typed="\n", home=home)
        self.assertEqual(os.stat(self.manifest["path"]).st_mtime_ns, before, "the same program")
        # The same protections as in a vault.
        os.remove(self.path())
        os.symlink("/etc/hosts", self.path())
        self.assertEqual(self.call({"protocol": 1, "type": "sync", "items": [item()]})["error"], "unsafe_file")
        self.assertTrue(self.manifest["path"].startswith(self.app))

    def test_the_folder_that_already_has_the_notes_is_suggested(self):
        home = self.home()
        documents = os.path.join(home, "Documents")
        old = os.path.join(documents, "Pestañas")
        os.makedirs(old)
        with mock.patch.dict(os.environ, {"HOME": home}):
            self.assertEqual(install.suggested("~/Documents"), "Candela", "empty, it says nothing")
            # Somebody can be called that too, and have tasks.
            os.makedirs(os.path.join(documents, "Candela"))
            with open(os.path.join(documents, "Candela", ns.TASKS), "w") as handle:
                handle.write("- [ ] Llamar a Candela\n")
            for name in (ns.TASKS, ns.ARCHIVE):
                with open(os.path.join(old, name), "w") as handle:
                    handle.write("- [ ] Leer: x ^%s\n" % ident(1))
                self.assertEqual(install.suggested("~/Documents"), "Pestañas", name)
                os.remove(os.path.join(old, name))
            with open(os.path.join(old, ns.TASKS), "w") as handle:
                handle.write("- [ ] Leer: x ^%s\n" % ident(1))
        self.install("--uninstall")
        for args, typed in ((("--inside", documents), ""), ((), "n\n2\n%s\n\n" % documents)):
            self.assertIn("Las notas quedarán en: " + old, self.install(*args, typed=typed, home=home).stdout)
        self.assertEqual(os.listdir(os.path.join(documents, "Candela")), [ns.TASKS])

    def test_the_new_name_keeps_the_program_of_1_8(self):
        old = self.old_version("451b7fc")
        self.install("--uninstall")
        self.install("--vault", self.vault, "--folder", "Pestañas", native=old)
        self.call({"protocol": 1, "type": "sync", "items": [item(1), item(2)]})
        before, name = self.manifest, self.notes
        program, note = os.stat(before["path"]), self.text()
        self.install(typed="\n")
        # The permission of macOS belongs to that very file.
        after = os.stat(self.manifest["path"])
        self.assertEqual(self.manifest["path"], before["path"])
        self.assertEqual((after.st_ino, after.st_mtime_ns), (program.st_ino, program.st_mtime_ns))
        self.assertEqual(self.manifest["allowed_origins"], before["allowed_origins"])
        reply = self.call({"protocol": 1, "type": "sync", "notes": name, "items": [item(1, base=OPEN), item(2, base=OPEN)]})
        self.assertEqual([r["status"] for r in reply["results"]], ["ok", "ok"])
        self.assertEqual(self.text(), note)

    def test_only_the_memory(self):
        self.install("--uninstall")
        shown = self.install(typed="3\n").stdout
        self.assertNotIn("Permitir", shown)
        for kind in ("ping", "sync"):
            self.assertEqual(self.call({"protocol": 1, "type": kind, "items": [item()]}), {"ok": True, "results": []})
            self.assertEqual(self.place, "none")
        self.assertTrue(self.call({"protocol": 1, "type": "memory"})["ok"])
        self.assertEqual(os.listdir(self.folder), [], "left by the first installation")
        self.assertIn("solo se vigila", self.install(typed="\n").stdout)
        self.call({"protocol": 1, "type": "ping"})
        self.assertEqual(self.place, "none")

    def test_changing_from_one_choice_to_another(self):
        home = self.home()
        self.call({"protocol": 1, "type": "sync", "items": [item(1), item(2)]})
        vault_name, vault_note = self.notes, self.text()
        vault = self.folder

        shown = self.install(typed="n\n2\n%s\n\n" % os.path.join(home, "Documents"), home=home).stdout
        self.assertIn("Tus notas anteriores se quedan en: " + vault, shown)
        self.assertIn("No se borró nada", shown)
        known = {"protocol": 1, "type": "sync", "items": [item(1, base=OPEN), item(2, base=OPEN)]}
        # What was known of the other notes must not be read as deleted here.
        self.assertEqual(self.call({**known, "notes": vault_name})["error"], "other_notes")
        self.assertEqual(self.call(known)["error"], "other_notes")
        self.assertEqual(self.call({**known, "notes": ""})["error"], "other_notes")
        self.assertNotEqual(self.notes, vault_name)
        folder_name = self.notes
        self.assertTrue(self.call({"protocol": 1, "type": "sync", "notes": folder_name, "items": [item(1), item(2)]})["ok"])
        self.folder = os.path.join(home, "Documents", "Candela")
        self.assertIn(ident(2), self.text())

        shown = self.install(typed="n\n3\n", home=home).stdout
        self.assertIn("Tus notas se quedan en: " + self.folder, shown)
        self.assertEqual(self.call(known), {"ok": True, "results": []})
        # Back to the same folder: they are the same notes.
        self.install("--inside", os.path.join(home, "Documents"), home=home)
        self.assertEqual(self.call({**known, "notes": folder_name})["results"][0]["status"], "ok")
        self.assertEqual(self.notes, folder_name)

        self.install(typed="n\n1\n%s\n\n" % self.vault, home=home)
        self.folder = vault
        self.assertEqual(self.text(), vault_note)
        self.call({"protocol": 1, "type": "ping"})
        self.assertEqual(self.place, "obsidian")

    def test_the_same_folder_is_the_same_notes(self):
        self.call({"protocol": 1, "type": "ping"})
        name = self.notes
        def now():
            self.call({"protocol": 1, "type": "ping"})
            return self.notes
        self.install("--uninstall")
        self.install("--vault", self.vault, "--folder", "Pestañas")
        self.assertEqual(now(), name, "installed again")
        program = self.manifest["path"]
        for other in ("PESTAÑAS", "Pestan\u0303as"):
            shown = self.install("--vault", self.vault, "--folder", other).stdout
            self.assertNotIn("notas anteriores", shown)
            self.assertNotIn("carpeta anterior", shown)
            self.assertEqual(self.manifest["path"], program)
        os.rename(self.folder, os.path.join(self.vault, "Movida"))
        self.assertIn("ya no está", self.install("--vault", self.vault, "--folder", "Movida").stdout)
        self.assertEqual(now(), name, "moved")
        os.rmdir(os.path.join(self.vault, "Movida"))
        self.assertNotEqual(now(), name, "made again")

    def test_unsafe_folders_change_nothing(self):
        home = self.home()
        before = self.manifest
        open(os.path.join(home, "archivo"), "w").close()
        os.symlink("/private/tmp", os.path.join(home, "enlace"))
        os.makedirs(os.path.join(home, "abierta"))
        os.chmod(os.path.join(home, "abierta"), 0o777)
        os.makedirs(os.path.join(home, "grupo"))
        os.chmod(os.path.join(home, "grupo"), 0o775)
        os.chmod(os.path.join(home, "Documents"), 0o700)
        os.makedirs(os.path.join(home, "Documents", "grupo"))
        os.chmod(os.path.join(home, "Documents", "grupo"), 0o775)
        os.makedirs(os.path.join(home, ".oculta"))
        cloud = os.path.join(home, "Library", "Mobile Documents")
        for outside, name in (
            ("/", "Pestañas"), ("/System", "x"), ("/Library", "x"), ("/usr/local", "x"), ("/private/tmp", "x"), ("/Users", "x"),
            ("/Users/Shared", "x"), ("/Volumes", "x"), ("/Volumes/Macintosh HD", "x"), (os.path.dirname(home), "casa"), (os.path.dirname(home), "CASA"),
            (os.path.dirname(home), "x"), (home, "Library"), (home, "library"), (os.path.join(home, "Library"), "x"), (os.path.join(home, "LIBRARY"), "x"),
            (os.path.join(home, "Library", "Preferences"), "x"), (os.path.join(home, "Library"), "Mobile Documents"), (cloud, "x"),
            (home, "../x"), (home, ".."), (home, "."), (home, "/"), (home, ".oculta"), (os.path.join(home, ".oculta"), "x"), (home, "archivo"),
            (home, "enlace"), (os.path.join(home, "enlace"), "x"), (os.path.join(home, "abierta"), "x"), (home, "grupo"), (home, "no/existe"),
            (os.path.join(home, "no"), "x"),
        ):
            with self.subTest(outside=outside, name=name):
                with mock.patch.dict(os.environ, {"HOME": home}), self.assertRaises(SystemExit) as stop:
                    install.plain_folder(outside, name)
                self.assertIsInstance(stop.exception.code, str)
        with mock.patch.dict(os.environ, {"HOME": home}):
            for good in (os.path.join(cloud, "com~apple~CloudDocs"), os.path.join(home, "Documents"), os.path.join(home, "Documents", "grupo"), home):
                self.assertEqual(install.plain_folder(good, "Pestañas"), os.path.join(good, "Pestañas"))
            with mock.patch.object(install.os, "getuid", return_value=os.getuid() + 1), self.assertRaises(SystemExit):
                install.plain_folder(home, "Pestañas")
        with mock.patch.dict(os.environ, {"HOME": os.path.dirname(ROOT)}), self.assertRaises(SystemExit):
            install.plain_folder(ROOT, "docs")
        run = self.install("--inside", "/private/tmp", home=home, ok=False)
        self.assertIn("Documentos", run.stderr)
        self.assertNotIn("Traceback", run.stderr)
        self.assertEqual(self.manifest, before)
        self.assertEqual(self.call({"protocol": 1, "type": "ping"}), {"ok": True})
        self.install("--no-notes", "--vault", self.vault, ok=False)

    def test_a_lost_folder_is_asked_again(self):
        home = self.home()
        self.install("--inside", os.path.join(home, "Documents"), home=home)
        os.rename(os.path.join(home, "Documents"), os.path.join(home, "Otros"))
        run = self.install(typed="\n", home=home, ok=False)
        self.assertIn("No se puede usar la carpeta anterior", run.stdout)
        self.assertIn("no se cambió nada", run.stderr)
        self.assertEqual(self.call({"protocol": 1, "type": "ping"})["error"], "folder_missing")
        self.assertEqual(self.place, "folder")

    def test_uninstall_keeps_notes(self):
        self.call({"protocol": 1, "type": "sync", "items": [item()]})
        self.install("--uninstall")
        self.assertFalse(os.path.exists(self.app))
        self.assertTrue(os.path.exists(self.path()))


if __name__ == "__main__":
    unittest.main()
