"""Run checks.py of the report-checks skill in a scratch home and app home, with a fake hc and session reader."""

import json
import os
import re
import shutil
import stat
import struct
import subprocess as sp
import sys
import tempfile
import time
import unittest
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SCRIPT, HELPER = REPO / "skills/report-checks/scripts/checks.py", REPO / "workbench-cli/helpers/workbench-sets.py"
SECRET = "PRIVATETEXT"
SESSION = "01942906-c44c-7501-90cb-a471bc665c89"
OTHER = "01942906-c44c-7501-90cb-a471bc665c90"
DAY = 24 * 60 * 60 * 1000
STEP = {"id": "call-1", "agent": "", "at": 1000, "end": 2000, "state": "done", "kind": "command",
        "text": "", "cwd": "/", "folder": "/repo", "exit": 0, "test": True, "masked": False}
NOTE = {"text": "a", "note": "n"}

HC = r'''#!@PYTHON@ -I
import os, sys
from pathlib import Path
home = Path(__file__).resolve().parents[1]
assert os.environ["XDG_STATE_HOME"] == str(home / "state")
assert os.environ["XDG_CONFIG_HOME"] == str(home / "config")
if sys.argv[1:] != ["get", "t7", "--json"] or not (home / "terminal").exists():
    sys.exit(3)
print((home / "terminal").read_text())
'''

# The identify request is an argument. The work request, which can have a command, comes on stdin.
READER = r'''#!@PYTHON@ -I
import json, os, signal, sys
from pathlib import Path
home, args, stdin = Path(__file__).resolve().parents[1], sys.argv[1:], sys.stdin.read()
with (home / "log").open("a") as log:
    log.write(json.dumps({"args": args, "stdin": stdin}) + "\n")
plan = json.loads((home / "plan").read_text())
if args:
    request = json.loads(args[0])
    print(json.dumps({"live": [{**request["live"][0], **plan["identity"]}]}))
elif plan.get("kill"):
    os.kill(os.getppid(), signal.SIGKILL)
elif plan.get("old"):
    print('{"error":"Session history is unavailable."}')
else:
    step = plan["steps"].get(json.loads(stdin).get("command"))
    here = plan.get("here", True) and bool(step and step["folder"])
    owner = {**plan["identity"], **plan.get("answers", {})}
    more = {"mixed": False, "later": None, "files": [], "cut": {"agents": 0}, **plan.get("reply", {})}
    print(json.dumps({"status": "ok", "session": owner, "step": step, "here": here, "agents": plan["agents"], **more}))
'''
PROGRAMS = {"hc": HC, "workbench-search": READER}


def png(width, height):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = (b"\0" + b"\x80" * width * 3) * height
    header = struct.pack(">2I5B", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


# Outside macOS, supply the external converter in the temporary installation.
# Its output is a synthetic PNG with the requested size, made from the fixture above.
SIPS = r'''#!@PYTHON@ -I
import runpy, struct, sys
from pathlib import Path
args = sys.argv[1:]
data = Path(args[-1] if "-g" in args else args[-3]).read_bytes()
if not data.startswith(b"\x89PNG\r\n\x1a\n") or not data.endswith(b"IEND\xaeB`\x82"):
    sys.exit(1)
width, height = struct.unpack(">16x2I", data[:24])
if "-g" in args:
    print(f"image\n  format: png\n  pixelWidth: {width}\n  pixelHeight: {height}")
else:
    scale = int(args[args.index("-Z") + 1]) / max(width, height) if "-Z" in args else 1
    png = runpy.run_path(@FIXTURE@)["png"]
    Path(args[-1]).write_bytes(png(round(width * scale), round(height * scale)))
'''


def dimensions(path):
    return struct.unpack(">16x2I", path.read_bytes()[:24])


def mode(path):
    return stat.S_IMODE(path.lstat().st_mode)


class Checks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # One file with a link in each test, because macOS checks a new program at its first run.
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.programs = Path(folder.name)
        for name, code in PROGRAMS.items():
            (cls.programs / name).write_text(code.replace("@PYTHON@", sys.executable))
            (cls.programs / name).chmod(0o755)
        cls.wide_picture = png(2000, 1000)

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.app = self.home / "herdr-app"
        self.script = self.home / "skills/report-checks/scripts/checks.py"
        self.script.parent.mkdir(parents=True)
        shutil.copy(SCRIPT, self.script)
        self.sets = self.app / "data/checks"
        self.repo = self.home / "repo"
        for path in (self.app, self.repo, self.home / "bin"):
            path.mkdir()
        for name in PROGRAMS:
            os.link(self.programs / name, self.home / "bin" / name)
        shutil.copy(HELPER, self.home / "bin")
        if not Path("/usr/bin/sips").is_file():
            fake = self.home / "bin/sips"
            fake.write_text(SIPS.replace("@PYTHON@", sys.executable).replace("@FIXTURE@", repr(str(Path(__file__).resolve()))))
            fake.chmod(0o700)
            self.script.write_text(self.script.read_text().replace('"/usr/bin/sips"', repr(str(fake))))
        # A managed provider has a private HOME and XDG paths of its own.
        account = self.home / "accounts/claude-work"
        account.mkdir(parents=True)
        self.env = {"HOME": str(account), "PATH": f".:{self.home}/bin:{os.environ['PATH']}", "HC_TERMINAL_ID": "t7",
                    "XDG_STATE_HOME": str(account / ".local/state"), "HERDR_APP_HOME": str(self.home / "wrong"), "GIT_CONFIG_NOSYSTEM": "1"}
        self.git("init", "-q", "-b", "main")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one")
        self.show("claude")
        self.plan()
        self.wide = self.home / "wide.png"
        self.wide.write_bytes(self.wide_picture)

    def git(self, *args):
        return sp.check_output(["git", "-C", self.repo, *args], env=self.env, text=True).strip()

    def show(self, tool, pid=None):
        """What the terminal shows. This test is an ancestor of each run, as the agent is."""
        argv, name = ([tool], "2.1.358") if tool == "claude" else ([f"/opt/bin/{tool}", "--no-daemon"], tool)
        foreground = {"argv": argv, "name": name, "pid": pid or os.getpid(), "cwd": str(self.repo)}
        (self.home / "terminal").write_text(json.dumps({"address": "t7", "foreground": foreground}))

    def plan(self, tool="claude", key=SESSION, **more):
        plan = {"identity": {"tool": tool, "profile": f"{tool}-work", "id": key}, "steps": {}, "agents": [], **more}
        (self.home / "plan").write_text(json.dumps(plan))

    def run_(self, *args, before=(), cwd=None, **env):
        done = sp.run([*before, sys.executable, "-I", str(self.script), *map(str, args)], stdin=sp.DEVNULL,
                      env={k: v for k, v in {**self.env, **env}.items() if v is not None},
                      cwd=cwd or self.repo, capture_output=True, text=True, timeout=60, check=False)
        # `show` is the only action that prints the saved text.
        self.assertNotIn(SECRET, done.stderr + ("" if args == ("show",) else done.stdout))
        self.assertNotIn("Traceback", done.stderr)
        return done

    def file(self, content, name="report.json"):
        path = self.home / name
        path.write_text(content if isinstance(content, str) else json.dumps(content))
        return path

    def report(self, *checks, **more):
        return {"rate": 1, "verdict": "v", "groups": [{"name": "g", "checks": checks}] if checks else [], **more}

    def attempt(self, *checks, cwd=None, before=(), **more):
        return self.run_("save", self.file(self.report(*checks, **more)), cwd=cwd, before=before)

    def save(self, *checks, **more):
        done = self.attempt(*checks, **more)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"^Saved in ")
        return self.saved()[0]

    def saved(self):
        """The folder and content of each set, newest first."""
        paths = sorted(self.sets.glob("[0-9]*"), reverse=True)
        return [(path, json.loads((path / "set.json").read_text())) for path in paths]

    def checks(self):
        return [check for group in self.saved()[0][1]["groups"] for check in group["checks"]]

    def picture(self, file=None, **more):
        return {"text": SECRET, "picture": str(file or self.wide), **more}

    def files(self):
        return {str(path): path.read_bytes() for path in self.sets.rglob("*") if path.is_file()}

    def refused(self, message, content):
        """The save says why, writes nothing and leaves no work folder."""
        before = self.files()
        done = self.run_("save", self.file(content))
        self.assertEqual((done.returncode, done.stdout), (1, ""))
        self.assertIn(message, done.stderr)
        self.assertEqual(self.files(), before)
        self.assertEqual(list(self.sets.glob(".work-*")), [])

    def test_refuses_an_invalid_file_and_keeps_the_old_report(self):
        self.save(self.picture())
        link, note, cut, pipe = (self.home / name for name in ("link.png", "note.png", "cut.png", "pipe.png"))
        os.mkfifo(pipe)
        link.symlink_to(self.wide)
        note.write_text(SECRET)
        cut.write_bytes(self.wide.read_bytes()[:200])
        for message, checks in {
            "Group 1: checks must be a list of 1 to 40": [NOTE] * 41,
            "Group 1, check 1: cannot read the picture: it is a link": [self.picture(link)],
            "No such file": [self.picture(self.home / SECRET)],
            "must be a file of at most 50 MB": [self.picture(pipe)],
            "Group 1, check 1: the file is not a picture that macOS can read": [self.picture(note)],
            "Group 1, check 2: the file is not a picture": [self.picture(), self.picture(cut)],
            "text must be text of 1 to 120": [{"text": SECRET * 20, "note": "n"}],
            "text has a line break": [{"text": f"{SECRET}\n1", "note": "n"}],
            "note must be text of 1 to 400": [{"text": "a", "note": SECRET * 40}],
            "check 1 needs text": [{"command": SECRET}],
            "check 1 needs a proof or a note": [{"text": "a"}],
            "check 1 can have only text, picture, command, review, note, failed": [self.picture(**{SECRET: 1})],
            "check 1 must be an object": [SECRET],
            "can have only one of picture, command, review": [self.picture(command=SECRET)],
            "failed must be true or false": [self.picture(failed="yes")],
            "`failed` is only for a picture or a note. The session record says it for a command": [{"text": "a", "command": SECRET, "failed": False}],
        }.items():
            with self.subTest(message):
                self.refused(message, self.report(*checks))
        gap = {"text": "a", "why": "b"}
        for message, more in {
            "rate must be a whole number": {"rate": 11}, "from 1 to 10": {"rate": 7.5}, "rate must": {"rate": True},
            "verdict must be text of 1 to 200": {"verdict": SECRET * 20}, "missing must be a list of 0 to 12": {"missing": [gap] * 13},
            "Missing 1 needs why": {"missing": [{"text": SECRET}]}, "why must be text of 1 to 240": {"missing": [{**gap, "why": SECRET * 40}]},
            "Missing 1: blocks must be true or false": {"missing": [{**gap, "blocks": 1}]},
            "groups must be a list of 0 to 8": {"groups": [{"name": "g", "checks": [NOTE]}] * 9},
            "The groups can have 40 checks in all": {"groups": [{"name": "g", "checks": [NOTE] * 21}] * 2},
            "Group 1: name must be text of 1 to 40": {"groups": [{"name": SECRET * 5, "checks": [NOTE]}]},
            "Group 1: checks must be a list of 1 to 40": {"groups": [{"name": "g", "checks": []}]},
            "The file needs a check, or something that is missing": {"groups": []},
        }.items():
            with self.subTest(message):
                self.refused(message, self.report(NOTE, **more))
        before = self.files()
        for text in ("", f'{{"{SECRET}', "[" * 100_000, "[]", "{}", {"claims": []}, self.report(NOTE, **{SECRET: 1}), {SECRET: "x" * 300_000}):
            self.assertEqual(self.run_("save", self.file(text)).returncode, 1)
        for args in ((SECRET,), ("save",), ("save", self.home / SECRET), ("save", self.home), ("show", SECRET)):
            self.assertEqual(self.run_(*args).returncode, 1)
        self.assertEqual(self.files(), before)

    def test_the_rate_cannot_say_more_than_the_report_proves(self):
        self.plan(steps={"pass": STEP, "fail": {**STEP, "exit": 1}, "away": {**STEP, "folder": None}})
        gap = {"text": "a", "why": "b"}
        run = {"text": "a", "command": "pass"}
        for most, why, checks, missing in (
            (3, "with no check", (), [gap]),
            (4, "with a failed check", (run, {"text": "a", "command": "fail"}), []),
            (4, "with a failed check", (run, {**NOTE, "failed": True}), []),
            (6, "blocks the release", (run,), [gap, {**gap, "blocks": True}]),
            (7, "if only notes and commands outside", (NOTE, {"text": "a", "command": "away"}), []),
            (9, "if something is missing", (run, NOTE), [gap]),
            (10, "", (run,), []),
        ):
            with self.subTest(why):
                if most < 10:
                    self.refused(f"Nothing saved: rate can be at most {most} ", self.report(*checks, missing=missing, rate=most + 1))
                _, content = self.save(*checks, missing=missing, rate=most)
                self.assertEqual(content["rate"], most)

    def test_folders_and_files_are_private(self):
        folder, _ = self.save(self.picture())
        for path in (self.sets, folder):
            self.assertEqual(mode(path), 0o700)
        for path in (self.sets / ".lock", *folder.iterdir()):
            self.assertEqual(mode(path), 0o600, path.name)

    def test_a_killed_save_leaves_the_old_report_and_the_next_one_cleans_up(self):
        self.save(self.picture())
        before = self.files()
        self.plan(kill=True)
        self.assertEqual(self.attempt({"text": "a", "command": "test"}).returncode, -9)
        self.assertEqual(self.files(), before)
        self.plan()
        left = self.sets / ".work-killed"
        shutil.copytree(self.saved()[0][0], left / "set")
        self.save(NOTE)
        self.assertTrue(left.exists(), "another save can still use a new work folder")
        os.utime(left, (time.time() - 7200,) * 2)
        self.save(NOTE)
        self.assertFalse(left.exists())

    def test_two_saves_at_the_same_time_leave_one_whole_report(self):
        saves = []
        for n in range(4):
            file = self.file(self.report(self.picture(text=f"save {n}")), f"{n}.json")
            saves.append(sp.Popen([sys.executable, "-I", self.script, "save", file], env=self.env, cwd=self.repo, stdout=sp.DEVNULL))
        self.assertEqual([save.wait(60) for save in saves], [0] * 4)
        ((folder, _),) = self.saved()
        self.assertEqual({path.name for path in folder.iterdir()}, {"set.json", "1.png"})

    def test_a_save_replaces_only_the_report_of_the_same_session(self):
        first, _ = self.save(self.picture())
        # A picture of the replaced report is still good as a source, and the report has no other one on another branch.
        self.git("switch", "-q", "-c", "other")
        second, _ = self.save(self.picture(first / "1.png"))
        self.assertFalse(first.exists())
        self.assertNotEqual(first.name, second.name)
        self.assertEqual(self.checks()[0]["picture"]["at"], self.wide.stat().st_mtime_ns // 1_000_000)
        self.plan(key=OTHER)
        self.save(NOTE)
        self.assertEqual([(s["session"]["id"], s["branch"]) for _, s in self.saved()], [(OTHER, "other"), (SESSION, "other")])

    def test_show_gives_a_file_that_saves_the_same_report(self):
        self.plan(steps={"test": STEP}, agents=[self.agent("Review it", "VERDICT: ready | fine")])
        self.assertEqual(self.run_("show").stdout, "This session has no report yet.\n")
        first, content = self.save(self.picture(failed=True), {"text": "a", "command": "test", "note": "n"}, {"text": "b", "review": "Review it"},
                                   {**NOTE, "failed": True}, missing=[{"text": "c", "why": "d", "blocks": True}], rate=4)
        shown = json.loads(self.run_("show").stdout)
        self.assertEqual(shown["groups"][0]["checks"][0], {"text": SECRET, "picture": str(first / "1.png"), "failed": True})
        self.assertEqual(self.run_("save", self.file(shown)).returncode, 0)
        ((second, again),) = self.saved()
        self.assertNotEqual(first, second)
        for one in (content, again):
            one["at"] = one["groups"][0]["checks"][0]["picture"]["source"] = None
        self.assertEqual(again, content)

    def test_a_replaced_report_goes_also_after_finder_showed_it(self):
        first, _ = self.save(NOTE)
        (first / ".DS_Store").write_bytes(b"x")
        self.save(NOTE)
        self.assertFalse(first.exists())

    def test_show_skips_a_damaged_report_and_one_of_another_session(self):
        folder, content = self.save(NOTE)
        for n, damaged in enumerate(({"groups": 1}, {"groups": [{"name": "g", "checks": [{"text": "a"}]}]}, {"session": None},
                                     {"session": {**content["session"], "id": OTHER}}), 1):
            other = folder.with_name(f"{content['at'] + n}-{n:016x}")
            shutil.copytree(folder, other)
            (other / "set.json").write_text(json.dumps({**content, **damaged}))
        self.assertEqual(json.loads(self.run_("show").stdout)["groups"][0]["checks"], [NOTE])

    def test_a_copied_session_has_its_own_report_and_proof(self):
        first, _ = self.save(NOTE)
        other = {"tool": "claude", "profile": "claude-other", "id": SESSION}
        self.plan(identity=other, answers={"profile": "claude-work"}, steps={"test": STEP})
        self.assertEqual(self.run_("show").stdout, "This session has no report yet.\n")
        self.refused("The session record cannot be read now", self.report({"text": "copy", "command": "test"}))
        self.save(NOTE)
        self.assertTrue(first.exists())
        self.assertEqual(self.saved()[0][1]["session"], other)

    def old_set(self, at, key, size=0):
        folder = self.sets / f"{at}-{key:016x}"
        folder.mkdir(parents=True)
        (folder / "set.json").write_text("{}")
        with (folder / "1.png").open("wb") as file:
            file.truncate(size)
        return folder

    def test_the_sweep_keeps_200_reports(self):
        now = time.time_ns() // 1_000_000
        sets = [self.old_set(now - 1000 - n, n) for n in range(210)]
        new, _ = self.save(NOTE)
        self.assertEqual({path.name for path in self.sets.glob("[0-9]*")}, {path.name for path in (new, *sets[:199])})

    def test_the_sweep_removes_a_report_after_90_days(self):
        now = time.time_ns() // 1_000_000
        kept, expired = self.old_set(now - 89 * DAY, 1), self.old_set(now - 91 * DAY, 2)
        self.save(NOTE)
        self.assertEqual((kept.exists(), expired.exists()), (True, False))

    def test_the_sweep_keeps_500_mb(self):
        now = time.time_ns() // 1_000_000
        sets = [self.old_set(now - 1000 - n, n, 200_000_000) for n in range(3)]
        self.save(NOTE)
        self.assertEqual([path.exists() for path in sets], [True, True, False])

    def test_a_save_is_the_newest_also_after_the_clock_went_back(self):
        later = self.old_set(time.time_ns() // 1_000_000 + DAY, 1, 499_999_900)
        new, _ = self.save(NOTE)
        self.assertEqual((new.exists(), later.exists()), (True, False))

    def test_the_sweep_deletes_only_its_own_files_and_follows_no_link(self):
        outside = self.home / "outside"
        outside.mkdir()
        (outside / "set.json").write_text("keep")
        old = int(time.time() * 1000) - 91 * DAY
        foreign = self.old_set(old, 1)
        (foreign / "notes.txt").write_text("keep")
        inner = self.old_set(old, 2)
        (inner / "2.png").symlink_to(outside / "set.json")
        (self.sets / f"{old}-{3:016x}").symlink_to(outside)
        (self.sets / ".work-link").symlink_to(outside)
        for path in (outside, self.sets / ".work-link"):
            os.utime(path, (0, 0), follow_symlinks=False)
        (self.sets / "mine").mkdir()
        done = self.attempt(NOTE)
        self.assertEqual(done.returncode, 0)
        self.assertRegex(done.stdout, r"^Saved in ")
        self.assertEqual((outside / "set.json").read_text(), "keep")
        self.assertTrue(all(os.path.lexists(self.sets / name) for name in
                            (foreign.name, inner.name, f"{old}-{3:016x}", ".work-link", "mine")))

    def test_refuses_a_linked_data_folder(self):
        outside = self.home / "outside"
        outside.mkdir()
        for path in (self.app / "data", self.sets):
            path.parent.mkdir(exist_ok=True)
            path.symlink_to(outside)
            done = self.attempt(NOTE)
            self.assertIn("must not be a link", done.stderr)
            path.unlink()
            for left in outside.iterdir():
                left.rmdir()

    def test_a_picture_gets_a_view_and_is_never_enlarged(self):
        small = self.home / "small.png"
        small.write_bytes(png(200, 100))
        # A path is relative to the JSON file.
        folder, _ = self.save(self.picture("wide.png"), NOTE, self.picture(small))
        self.assertEqual({path.name for path in folder.iterdir()}, {"set.json", "1.png", "2.png"})
        first, note, second = (check["picture"] for check in self.checks())
        self.assertEqual((first["width"], first["height"], note, second["width"], second["height"]), (1600, 800, None, 200, 100))
        self.assertEqual([dimensions(folder / one["image"]) for one in (first, second)], [(1600, 800), (200, 100)])
        self.assertEqual(first, {"image": "1.png", "width": 1600, "height": 800, "at": self.wide.stat().st_mtime_ns // 1_000_000, "source": str(self.wide)})

    def test_40_checks_can_have_a_picture_and_the_next_save_removes_them(self):
        small = self.home / "small.png"
        small.write_bytes(png(20, 10))
        first, _ = self.save(*[self.picture(small)] * 40)
        self.assertEqual([check["picture"]["image"] for check in self.checks()], [f"{n}.png" for n in range(1, 41)])
        self.save(NOTE)
        self.assertFalse(first.exists())

    def test_the_result_of_a_command_comes_from_the_session_record(self):
        self.plan(here=False, steps={"pass": STEP, "fail\nnow": {**STEP, "id": "call-2", "agent": "a1", "exit": 1},
                                     "elsewhere": {**STEP, "folder": "/copy"}, "unknown": {**STEP, "folder": None}})
        done = self.attempt(*({"text": "a", "command": c} for c in ("pass", "fail\nnow", "elsewhere", "unknown", "pass")), rate=4)
        run = {"text": "pass", "step": "call-1", "agent": "", "at": 1000, "end": 2000, "folder": "/repo", "here": False, "exit": 0}
        self.assertEqual([check["command"] for check in self.checks()],
                         [run, {**run, "text": "fail\nnow", "step": "call-2", "agent": "a1", "exit": 1},
                          {**run, "text": "elsewhere", "folder": "/copy"}, {**run, "text": "unknown", "folder": None}, run])
        self.assertEqual([check["failed"] for check in self.checks()], [False, True, False, False, False])
        first, *others = done.stdout.splitlines()
        self.assertRegex(first, r"^Saved in .*: rate 4, 4 passed, 1 failed\. The user sees it in the Checks panel\.$")
        self.assertEqual([line.partition(". ")[0] for line in others][2:4], [
            'Group 1, check 3: the command ran in "/copy", which is not in this checkout',
            "Group 1, check 4: the record does not tell that this command worked only in this checkout, because it has a path outside of it, works in several folders, or has its folder in a variable, or the folder is gone"])
        # Five checks, but the reader answers once for each different command.
        self.assertEqual(sum('"command"' in json.loads(line)["stdin"] for line in (self.home / "log").read_text().splitlines()), 4)

    def test_a_command_with_no_clear_result_is_no_proof(self):
        for words, step in {"no finished run of exactly this command": None, "can be 0 after a failure": {**STEP, "masked": True},
                            "was stopped": {**STEP, "exit": None, "state": "stopped"}, "could not start this command": {**STEP, "exit": 127}}.items():
            self.plan(steps={"test": step} if step else {})
            self.refused(words, self.report(NOTE, {"text": SECRET, "command": "test"}))
        for words, reply in {"a newer run of this command has no result": {"later": "stopped"}, "failed in another one": {"mixed": True}}.items():
            self.plan(steps={"test": STEP}, reply=reply)
            self.refused(words, self.report({"text": "a", "command": "test"}))
        self.plan(steps={})
        done = self.attempt(NOTE, {"text": "a", "command": SECRET}, {"text": "b", "review": SECRET})
        self.assertEqual([line.partition(":")[0] for line in done.stderr.splitlines()][1:], ["Group 1, check 2", "Group 1, check 3"])

    def test_a_reader_that_cannot_answer_is_no_reason_to_drop_the_proof(self):
        for plan in ({"old": True}, {"answers": {"id": OTHER}, "steps": {"test": STEP}}):
            self.plan(**plan)
            self.refused("Save again in a moment", self.report({"text": "a", "command": "test"}))

    def agent(self, name, *reports, state="done", kind="reviewer"):
        return {"id": "a1", "type": kind, "name": name, "runs": [
            {"state": state, "start": n * 10, "end": None if state == "running" else n * 10 + 5, "report": said} for n, said in enumerate(reports, 1)]}

    def test_the_verdict_of_a_review_comes_from_the_session_record(self):
        self.plan(agents=[self.agent("Review it", "P1 a bug\n\nVERDICT: not ready | a bug is open", "All fixed.\n\nVERDICT: ready | nothing open"),
                          self.agent("Again", "VERDICT: ready | fine", "P1 a bug\nVERDICT: not ready | a bug")])
        self.save(*({"text": "a", "review": name} for name in ("Review it", "Again")), rate=4)
        self.assertEqual([(check["failed"], check["review"]) for check in self.checks()], [
            (False, {"name": "Review it", "start": 20, "at": 25, "ready": True, "reason": "nothing open", "report": "All fixed."}),
            (True, {"name": "Again", "start": 20, "at": 25, "ready": False, "reason": "a bug", "report": "P1 a bug"})])

    def test_a_review_with_no_verdict_is_no_proof(self):
        for words, agent in {"no agent of this session has this name": self.agent("Other", "VERDICT: ready | a"),
                             "has not finished": self.agent("Review it", "", state="running"),
                             "does not end with a line": self.agent("Review it", "VERDICT: ready | a\nBut one more thing."),
                             "does not end with": self.agent("Review it", None),
                             "was stopped": self.agent("Review it", "", state="stopped"),
                             "is no `reviewer`": self.agent("Review it", None, kind="worker")}.items():
            self.plan(agents=[agent])
            self.refused(words, self.report({"text": "a", "review": "Review it"}))

    def test_only_the_newest_run_of_a_review_counts(self):
        content = self.report({"text": "a", "review": "Review it"})
        first = self.agent("Review it", "VERDICT: ready | fine")
        for words, said, state in (("does not end with", "P1 a leak", "done"), ("does not end with", "P1 a leak\n**VERDICT: not ready | leak**", "done"),
                                   ("was stopped", None, "stopped"), ("has not finished", None, "running")):
            later = self.agent("Review it", said, state=state)
            later["runs"][0]["start"] = 20
            self.plan(agents=[later, first])
            self.refused(words, content)
        # One agent that goes on, and two at the same time.
        self.plan(agents=[self.agent("Review it", "VERDICT: ready | fine", "Thanks.")])
        self.refused("does not end with", content)
        self.plan(agents=[first, first])
        self.refused("two agents with this name", content)
        self.plan(reply={"cut": {"agents": 3}})
        self.refused("one of the oldest", content)

    def test_a_proof_from_before_the_last_change_is_named(self):
        self.plan(steps={"test": STEP})
        (self.repo / "one.txt").write_text("1")
        os.utime(self.wide, (time.time() + 60,) * 2)
        done = self.attempt(NOTE, self.picture(), {"text": "a", "command": "test"})
        self.assertEqual(done.stdout.splitlines()[1:], ['Group 1, check 3: 1 file changed after it, such as "one.txt". If that can change the result, check it again and save again.'])
        os.utime(self.repo / "one.txt", (0, 0))
        self.assertEqual(len(self.attempt({"text": "a", "command": "test"}).stdout.splitlines()), 1)
        # The session record knows its edits also after a commit, and a review can be old too.
        edited = [{"path": str(self.repo / "two.txt"), "checkout": str(self.repo), "last": 3000}, {"path": "/copy/x", "checkout": "/copy", "last": 9000}]
        self.plan(steps={"test": STEP}, agents=[self.agent("Review it", "VERDICT: ready | fine")], reply={"files": edited})
        lines = self.attempt({"text": "a", "command": "test"}, {"text": "b", "review": "Review it"}).stdout.splitlines()[1:]
        self.assertEqual([line.partition(". ")[0] for line in lines], [f'Group 1, check {n}: 1 file changed after it, such as "two.txt"' for n in (1, 2)])
        # An edit during a review, which here runs from 10 to 15, can be one that the reviewer did not see.
        edited[0]["last"] = 12
        self.plan(agents=[self.agent("Review it", "VERDICT: ready | fine")], reply={"files": edited})
        (self.repo / "one.txt").unlink()
        self.assertIn('such as "two.txt"', self.attempt({"text": "b", "review": "Review it"}).stdout)

    def test_the_same_command_works_in_claude_and_codex_and_below_another_shell(self):
        for tool in ("claude", "codex"):
            self.show(tool)
            self.plan(tool)
            _, content = self.save(NOTE, before=("/bin/sh", "-c", '"$@"; exit $?', "sh"))
            self.assertEqual(content["session"], {"tool": tool, "profile": f"{tool}-work", "id": SESSION})

    def test_elsewhere_it_saves_nothing_says_why_and_exits_0(self):
        file = self.file(self.report({"text": SECRET, "note": SECRET}))

        def nothing(words, **env):
            for args in (("save", file), ("show",)):
                done = self.run_(*args, **env)
                self.assertEqual((done.returncode, done.stderr), (0, ""))
                self.assertIn(words, done.stdout)
                self.assertFalse(self.sets.exists())

        nothing("no Herdr terminal", HC_TERMINAL_ID=None)
        nothing("does not know this terminal", HC_TERMINAL_ID="t8")
        self.app.rmdir()
        nothing("no folder here")
        self.app.mkdir()
        self.show("zsh")
        nothing("no session that the window can read")
        with sp.Popen(["/bin/sleep", "60"]) as other:
            self.show("codex", other.pid)
            nothing("another session")
            other.kill()
        self.show("claude")
        self.plan(key="")
        nothing("could not identify")
        (self.home / "bin/workbench-search").unlink()
        nothing("could not identify")
        (self.home / "bin/workbench-sets.py").unlink()  # a copy of the skill for another tool
        nothing("Nothing saved: this copy of the skill is not in an installed")

    def test_private_text_goes_out_only_on_stdin_and_each_report_names_its_session(self):
        started = time.time_ns() // 1_000_000
        self.plan(steps={SECRET: STEP})
        tree = self.home / "tree"
        self.git("worktree", "add", "-q", "-b", "feat/x", str(tree))
        folder, saved = self.save({"text": SECRET, "command": SECRET}, cwd=tree)
        live = {"tool": "claude", "pid": os.getpid(), "cwd": str(self.repo)}
        identify, work, files = (json.loads(line) for line in (self.home / "log").read_text().splitlines())
        self.assertEqual((files["args"], json.loads(files["stdin"])), ([], {"op": "work", "live": live}))
        self.assertEqual([json.loads(arg) for arg in identify["args"]], [{"op": "identify", "live": [live]}])
        self.assertEqual((work["args"], json.loads(work["stdin"])), ([], {"op": "work", "live": live, "command": SECRET, "folder": str(tree)}))
        self.assertEqual({key: saved[key] for key in ("schema", "session", "repo", "checkout", "branch", "commit")},
                         {"schema": 1, "session": {"tool": "claude", "profile": "claude-work", "id": SESSION},
                          "repo": str(self.repo / ".git"), "checkout": str(tree), "branch": "feat/x", "commit": self.git("rev-parse", "HEAD")})
        self.assertTrue(started <= saved["at"] <= time.time_ns() // 1_000_000)
        self.assertEqual(folder.name[:13], str(saved["at"]))

    def test_outside_git_the_repo_is_null(self):
        self.plan(steps={"test": STEP})
        _, saved = self.save({"text": "a", "command": "test"}, cwd=self.home)
        self.assertEqual([saved[key] for key in ("repo", "checkout", "branch", "commit")], [None] * 4)
        work = json.loads((self.home / "log").read_text().splitlines()[-1])
        self.assertEqual(json.loads(work["stdin"])["folder"], str(self.home))

    def test_the_example_in_the_help_is_valid(self):
        example = json.loads(re.search(r"^\{.*?^.*\]\}\]\}$", self.run_("--help").stdout, re.MULTILINE | re.DOTALL)[0])
        checks = [check for group in example["groups"] for check in group["checks"]]
        checks[0]["picture"] = str(self.wide)
        self.plan(steps={check["command"]: STEP for check in checks if "command" in check},
                  agents=[self.agent(check["review"], "VERDICT: ready | fine") for check in checks if "review" in check])
        self.assertEqual(self.run_("save", self.file(example)).returncode, 0)
        self.assertEqual([[name for name in ("picture", "command", "review") if check[name]] for check in self.checks()],
                         [["picture"], ["command"], [], ["command"], ["review"]])


if __name__ == "__main__":
    unittest.main()
