"""Run visuals.py of the demo skill in a scratch home and app home, with a fake hc and session reader."""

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

SCRIPT = Path(__file__).resolve().parents[1] / "skills/my-skills/demo/scripts/visuals.py"
SECRET = "PRIVATETEXT"
SESSION = "01942906-c44c-7501-90cb-a471bc665c89"
OTHER = "01942906-c44c-7501-90cb-a471bc665c90"
DAY = 24 * 60 * 60 * 1000
STEP = {"id": "call-1", "agent": "", "at": 1000, "end": 2000, "state": "done", "kind": "command",
        "text": "", "cwd": "/", "folder": "/repo", "exit": 0, "test": True, "masked": False}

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

# The identify request is an argument. The work request, which has a command, comes on stdin.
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
    step = plan["steps"].get(json.loads(stdin)["command"])
    here = plan.get("here", True) and bool(step and step["folder"])
    owner = {**plan["identity"], **plan.get("answers", {})}
    print(json.dumps({"status": "ok", "session": owner, "step": step, "here": here}))
'''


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


def box(name="one", column=1, row=1, **more):
    return {"name": name, "state": "new", "column": column, "row": row, **more}


def flow(boxes, arrows=(), **more):
    return {"kind": "flow", "when": "after", "label": "flow", "caption": SECRET, "boxes": boxes, "arrows": list(arrows), **more}


class Visuals(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.app = self.home / "herdr-app"
        self.script = self.home / "skills/demo/scripts/visuals.py"
        self.script.parent.mkdir(parents=True)
        shutil.copy(SCRIPT, self.script)
        self.sets = self.app / "data/session-visuals"
        self.repo = self.home / "repo"
        for path in (self.app, self.repo, self.home / "bin"):
            path.mkdir()
        for path, code in ((self.home / "bin/hc", HC), (self.home / "bin/workbench-search", READER)):
            path.write_text(code.replace("@PYTHON@", sys.executable))
            path.chmod(0o755)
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
        self.wide.write_bytes(png(2000, 1000))

    def git(self, *args):
        return sp.check_output(["git", "-C", self.repo, *args], env=self.env, text=True).strip()

    def show(self, tool, pid=None):
        """What the terminal shows. This test is an ancestor of each run, as the agent is."""
        argv, name = ([tool], "2.1.358") if tool == "claude" else ([f"/opt/bin/{tool}", "--no-daemon"], tool)
        foreground = {"argv": argv, "name": name, "pid": pid or os.getpid(), "cwd": str(self.repo)}
        (self.home / "terminal").write_text(json.dumps({"address": "t7", "foreground": foreground}))

    def plan(self, tool="claude", key=SESSION, **more):
        plan = {"identity": {"tool": tool, "profile": f"{tool}-work", "id": key}, "steps": {}, **more}
        (self.home / "plan").write_text(json.dumps(plan))

    def run_(self, action, text="", before=(), cwd=None, **env):
        command = [*before, sys.executable, "-I", str(self.script), action]
        done = sp.run(command, input=text, env={k: v for k, v in {**self.env, **env}.items() if v is not None},
                      cwd=cwd or self.repo, capture_output=True, text=True, timeout=60, check=False)
        self.assertNotIn(SECRET, done.stdout.replace(self.shown_text(action), "") + done.stderr)
        self.assertNotIn("Traceback", done.stderr)
        return done

    def shown_text(self, action):
        # `list` is the only action that prints the saved text.
        return SECRET if action == "list" else "\0"

    def save(self, content, **more):
        done = self.run_("save", json.dumps(content), **more)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertRegex(done.stdout, r"^Saved ")
        return self.saved()[0]

    def saved(self):
        """The folder and content of each set, newest first."""
        paths = sorted(self.sets.glob("[0-9]*"), reverse=True)
        return [(path, json.loads((path / "set.json").read_text())) for path in paths]

    def picture(self, file=None, **more):
        return {"kind": "picture", "when": "after", "label": "wide", "caption": SECRET, "picture": str(file or self.wide), **more}

    def files(self):
        return {str(path): path.read_bytes() for path in self.sets.rglob("*") if path.is_file()}

    # C32

    def test_refuses_an_invalid_document_and_keeps_the_old_set(self):
        self.save({"visuals": [self.picture()]})
        before = self.files()
        link, note, cut = (self.home / name for name in ("link.png", "note.png", "cut.png"))
        link.symlink_to(self.wide)
        note.write_text(SECRET)
        cut.write_bytes(self.wide.read_bytes()[:200])
        grid = [box(f"box {n}", n % 3 + 1, n // 3 + 1) for n in range(12)]
        two = [box("one"), box("two", 2)]
        cases = {
            "visuals must be a list of 0 to 6": {"visuals": [self.picture(label=f"p{n}") for n in range(7)]},
            "Visual 1: boxes must be a list of 1 to 12": {"visuals": [flow([*grid, box("extra")])]},
            "Visual 1: two boxes are in the same cell": {"visuals": [flow([box("one"), box("two")])]},
            "Visual 1: two boxes have the same name": {"visuals": [flow([box("one"), box("one", 2)])]},
            "arrow 1: `to` is not the name of a box": {"visuals": [flow(two, [{"from": "one", "to": SECRET}])]},
            "arrow 1 must go to another box": {"visuals": [flow(two, [{"from": "one", "to": "one"}])]},
            "two arrows have the same start and end": {"visuals": [flow(two, [{"from": "one", "to": "two"}] * 2)]},
            "it is a link": {"visuals": [self.picture(link)]},
            "Visual 1: the file is not a picture that macOS can read": {"visuals": [self.picture(note)]},
            "Visual 2: the file is not a picture": {"visuals": [self.picture(), self.picture(cut, label="cut")]},
            "No such file": {"visuals": [self.picture(self.home / SECRET)]},
            "Is a directory": {"visuals": [self.picture(self.home)]},
            "column must be a number from 1 to 3": {"visuals": [flow([box(column=4)])]},
            "row must be a number from 1 to 4": {"visuals": [flow([box(row=True)])]},
            "state must be new, changed or unchanged": {"visuals": [flow([box(state=SECRET)])]},
            "caption must be text of 1 to 120": {"visuals": [self.picture(caption=SECRET * 20)]},
            "caption has a line break": {"visuals": [self.picture(caption=f"{SECRET}\n1")]},
            "label has a line break or a control": {"visuals": [self.picture(label="\ud800")]},
            "Visual 1 can have only": {"visuals": [self.picture(**{SECRET: 1})]},
            "Visual 1 needs boxes": {"visuals": [{**self.picture(), "kind": "flow"}]},
            "Visual 1: kind must be": {"visuals": [SECRET]},
            "two have the same `when` and `label`": {"visuals": [self.picture(), self.picture()]},
            "Claim 1: visual must be the place of a picture": {"claims": [{"text": SECRET, "visual": 1}]},
            "A diagram is no evidence": {"visuals": [flow(two)], "claims": [{"text": SECRET, "visual": 1}]},
            "not both": {"visuals": [self.picture()], "claims": [{"text": "a", "visual": 1, "command": SECRET}]},
            "no visual and no claim": {},
            "must be an object": [SECRET],
        }
        for message, content in cases.items():
            with self.subTest(message):
                done = self.run_("save", json.dumps(content))
                self.assertEqual((done.returncode, done.stdout), (1, ""))
                self.assertIn(message, done.stderr)
                self.assertEqual(self.files(), before)
                self.assertEqual(list(self.sets.glob(".work-*")), [])
        for text in ("", f'{{"{SECRET}', "[" * 100_000, json.dumps({SECRET: "x" * 300_000})):
            self.assertEqual(self.run_("save", text).returncode, 1)
        done = sp.run([sys.executable, "-I", self.script, SECRET], env=self.env, capture_output=True, text=True, check=False)
        self.assertEqual(done.returncode, 1)
        self.assertNotIn(SECRET, done.stderr)
        self.assertEqual(self.files(), before)

    # C33

    def test_folders_and_files_are_private(self):
        folder, _ = self.save({"visuals": [self.picture()]})
        for path in (self.sets, folder):
            self.assertEqual(mode(path), 0o700)
        for path in (self.sets / ".lock", *folder.iterdir()):
            self.assertEqual(mode(path), 0o600, path.name)

    def test_a_killed_save_leaves_the_old_set(self):
        self.save({"visuals": [self.picture()]})
        before = self.files()
        self.plan(kill=True)
        content = {"visuals": [self.picture()], "claims": [{"text": "a", "command": "test"}]}
        self.assertEqual(self.run_("save", json.dumps(content)).returncode, -9)
        (left,) = self.sets.glob(".work-*")
        self.assertEqual({path: data for path, data in self.files().items() if ".work-" not in path}, before)
        self.plan()
        self.save(content)
        self.assertTrue(left.exists(), "another save can still use a new work folder")
        os.utime(left, (time.time() - 7200,) * 2)
        self.save(content)
        self.assertFalse(left.exists())

    def test_two_saves_at_the_same_time_leave_one_whole_set(self):
        saves = []
        for n in range(4):
            content = json.dumps({"visuals": [self.picture(label=f"save {n}")]})
            saves.append(sp.Popen([sys.executable, "-I", self.script, "save"], env=self.env, cwd=self.repo, stdin=sp.PIPE,
                                  stdout=sp.DEVNULL, text=True))
            saves[-1].stdin.write(content)
            saves[-1].stdin.close()
        self.assertEqual([save.wait(60) for save in saves], [0] * 4)
        ((folder, _),) = self.saved()
        self.assertEqual({path.name for path in folder.iterdir()}, {"set.json", "1.png", "1-thumb.png"})

    def test_a_save_replaces_only_the_set_of_the_same_session_and_branch(self):
        first, _ = self.save({"visuals": [self.picture()]})
        # A picture of the replaced set is still good as a source.
        old = first / "1.png"
        second, content = self.save({"visuals": [self.picture(old)]})
        self.assertFalse(first.exists())
        self.assertNotEqual(first.name, second.name)
        self.assertEqual(content["visuals"][0]["at"], self.wide.stat().st_mtime_ns // 1_000_000)
        self.git("switch", "-q", "-c", "other")
        self.save({"claims": [{"text": SECRET}]})
        self.plan(key=OTHER)
        self.save({"claims": [{"text": SECRET}]})
        self.assertEqual([(s["session"]["id"], s["branch"]) for _, s in self.saved()],
                         [(OTHER, "other"), (SESSION, "other"), (SESSION, "main")])
        self.plan()
        listed = json.loads(self.run_("list").stdout)
        self.assertEqual([s["branch"] for s in listed], ["other", "main"])
        self.assertEqual(listed[1], {"folder": str(second), **content})

    def test_copied_session_has_its_own_visuals_and_evidence(self):
        first, _ = self.save({"claims": [{"text": "original"}]})
        other = {"tool": "claude", "profile": "claude-other", "id": SESSION}
        self.plan(identity=other, answers={"profile": "claude-work"}, steps={"test": STEP})
        self.assertEqual(json.loads(self.run_("list").stdout), [])
        _, content = self.save({"claims": [{"text": "copy", "command": "test"}]})
        self.assertIsNone(content["claims"][0]["run"])
        self.assertTrue(first.exists())
        self.assertEqual([s["session"] for s in json.loads(self.run_("list").stdout)], [other])

    def old_set(self, at, key, size=0):
        folder = self.sets / f"{at}-{key:016x}"
        folder.mkdir(parents=True)
        (folder / "set.json").write_text("{}")
        with (folder / "1.png").open("wb") as file:
            file.truncate(size)
        return folder

    def test_the_sweep_keeps_200_sets_and_90_days(self):
        now = time.time_ns() // 1_000_000
        sets = [self.old_set(now - 1000 - n, n) for n in range(210)]
        expired = self.old_set(now - 91 * DAY, 999)
        new, _ = self.save({"claims": [{"text": "a"}]})
        self.assertEqual({path.name for path in self.sets.glob("[0-9]*")}, {path.name for path in (new, *sets[:199])})
        self.assertFalse(expired.exists())

    def test_the_sweep_removes_a_set_after_90_days(self):
        now = time.time_ns() // 1_000_000
        kept, expired = self.old_set(now - 89 * DAY, 1), self.old_set(now - 91 * DAY, 2)
        self.save({"claims": [{"text": "a"}]})
        self.assertEqual((kept.exists(), expired.exists()), (True, False))

    def test_the_sweep_keeps_500_mb(self):
        now = time.time_ns() // 1_000_000
        sets = [self.old_set(now - 1000 - n, n, 200_000_000) for n in range(3)]
        self.save({"claims": [{"text": "a"}]})
        self.assertEqual([path.exists() for path in sets], [True, True, False])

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
        done = self.run_("save", '{"claims": [{"text": "a"}]}')
        self.assertEqual(done.returncode, 0)
        self.assertRegex(done.stdout, r"^Saved 0 visuals and 1 claim in ")
        self.assertEqual((outside / "set.json").read_text(), "keep")
        self.assertTrue(all(os.path.lexists(self.sets / name) for name in
                            (foreign.name, inner.name, f"{old}-{3:016x}", ".work-link", "mine")))

    def test_refuses_a_linked_data_folder(self):
        outside = self.home / "outside"
        outside.mkdir()
        for path in (self.app / "data", self.sets):
            path.parent.mkdir(exist_ok=True)
            path.symlink_to(outside)
            done = self.run_("save", '{"claims": [{"text": "a"}]}')
            self.assertIn("must not be a link", done.stderr)
            path.unlink()
            for left in outside.iterdir():
                left.rmdir()

    def test_a_picture_gets_a_small_view_and_is_never_enlarged(self):
        small = self.home / "small.png"
        small.write_bytes(png(200, 100))
        folder, content = self.save({"visuals": [self.picture(files=["src/a.py"]), self.picture(small, label="small")]})
        self.assertEqual({path.name for path in folder.iterdir()},
                         {"set.json", "1.png", "1-thumb.png", "2.png", "2-thumb.png"})
        first, second = content["visuals"]
        self.assertEqual((first["width"], first["height"], second["width"], second["height"]), (1600, 800, 200, 100))
        self.assertEqual([dimensions(folder / name) for name in (first["image"], first["thumb"], second["image"], second["thumb"])],
                         [(1600, 800), (720, 360), (200, 100), (200, 100)])
        self.assertEqual((first["files"], first["source"]), ([str(self.repo / "src/a.py")], str(self.wide)))

    # C34

    def test_the_exit_code_and_time_come_from_the_reader(self):
        steps = {"pass": STEP, "fail\nnow": {**STEP, "id": "call-2", "agent": "a1", "exit": 1},
                 "pass | tail": {**STEP, "masked": True}, "stop": {**STEP, "exit": None, "state": "stopped"}}
        self.plan(steps=steps)
        commands = [*steps, "never", "pass"]
        content = {"visuals": [self.picture()],
                   "claims": [*({"text": "a", "command": c} for c in commands), {"text": "b", "visual": 1}, {"text": "c"}]}
        done = self.run_("save", json.dumps(content))
        ((_, saved),) = self.saved()
        run = {"step": "call-1", "agent": "", "at": 1000, "end": 2000, "folder": "/repo", "here": True, "exit": 0, "masked": False}
        self.assertEqual([c["run"] for c in saved["claims"]],
                         [run, {**run, "step": "call-2", "agent": "a1", "exit": 1}, {**run, "exit": None, "masked": True},
                          {**run, "exit": None}, None, run, None, None])
        self.assertEqual([c["command"] for c in saved["claims"]], [*commands, None, None])
        self.assertEqual([c["visual"] for c in saved["claims"]], [None] * 6 + [1, None])
        self.assertRegex(done.stdout, r"^Saved 1 visual and 8 claims in ")
        lines = done.stdout.splitlines()[1:]
        for line, words in zip(lines, ("exit code 0", "exit code 1", "result hidden", "stopped", "no evidence, because",
                                       "exit code 0", "visual 1", "no evidence")):
            self.assertIn(words, line)
        self.assertEqual(len(lines), 8)

    def test_a_run_elsewhere_is_no_evidence(self):
        for folder, code, words in (("/copy", None, "because the command ran in /copy: run it in this checkout"),
                                    (None, 0, "the session record does not tell in which folder")):
            for masked in (False, True):
                self.plan(here=False, steps={"test": {**STEP, "folder": folder, "masked": masked}})
                done = self.run_("save", '{"claims": [{"text": "a", "command": "test"}]}')
                self.assertRegex(done.stdout, f"\nClaim 1: no evidence, .*{words}")
                run = self.saved()[0][1]["claims"][0]["run"]
                self.assertEqual([run[key] for key in ("folder", "here", "exit", "masked")],
                                 [folder, False, None if masked else code, masked])

    def test_a_reader_that_cannot_answer_gives_no_evidence(self):
        for plan in ({"old": True}, {"answers": {"id": OTHER}, "steps": {"test": STEP}}):
            self.plan(**plan)
            _, content = self.save({"claims": [{"text": "a", "command": "test"}]})
            self.assertIsNone(content["claims"][0]["run"])

    # C35

    def test_the_same_command_works_in_claude_and_codex_and_below_another_shell(self):
        for tool in ("claude", "codex"):
            self.show(tool)
            self.plan(tool)
            _, content = self.save({"claims": [{"text": "a"}]}, before=("/bin/sh", "-c", '"$@"; exit $?', "sh"))
            self.assertEqual(content["session"], {"tool": tool, "profile": f"{tool}-work", "id": SESSION})

    def test_elsewhere_it_saves_nothing_says_why_and_exits_0(self):
        def refused(words, **env):
            for action in ("save", "list"):
                done = self.run_(action, f'{{"claims": [{{"text": "{SECRET}"}}]}}', **env)
                self.assertEqual((done.returncode, done.stderr), (0, ""))
                self.assertIn(words, done.stdout)
                self.assertFalse(self.sets.exists())

        refused("no Herdr terminal", HC_TERMINAL_ID=None)
        refused("does not know this terminal", HC_TERMINAL_ID="t8")
        self.app.rmdir()
        refused("no folder here")
        self.app.mkdir()
        self.show("zsh")
        refused("no session that the panel can read")
        with sp.Popen(["/bin/sleep", "60"]) as other:
            self.show("codex", other.pid)
            refused("another session")
            other.kill()
        self.show("claude")
        self.plan(key="")
        refused("could not identify")
        (self.home / "bin/workbench-search").unlink()
        refused("could not identify")

    # C36

    def test_private_text_comes_only_on_stdin_and_each_set_names_its_session(self):
        started = time.time_ns() // 1_000_000
        tree = self.home / "tree"
        self.git("worktree", "add", "-q", "-b", "feat/x", str(tree))
        content = {"visuals": [flow([box(SECRET)])], "claims": [{"text": SECRET, "command": SECRET}]}
        folder, saved = self.save(content, cwd=tree)
        live = {"tool": "claude", "pid": os.getpid(), "cwd": str(self.repo)}
        identify, work = (json.loads(line) for line in (self.home / "log").read_text().splitlines())
        self.assertEqual([json.loads(arg) for arg in identify["args"]], [{"op": "identify", "live": [live]}])
        self.assertEqual((work["args"], json.loads(work["stdin"])),
                         ([], {"op": "work", "live": live, "command": SECRET, "folder": str(tree)}))
        self.assertEqual({key: saved[key] for key in ("schema", "session", "repo", "checkout", "branch", "commit")},
                         {"schema": 1, "session": {"tool": "claude", "profile": "claude-work", "id": SESSION},
                          "repo": str(self.repo / ".git"), "checkout": str(tree), "branch": "feat/x",
                          "commit": self.git("rev-parse", "HEAD")})
        self.assertTrue(started <= saved["at"] <= time.time_ns() // 1_000_000)
        self.assertEqual(folder.name[:13], str(saved["at"]))

    def test_outside_git_the_repo_is_null(self):
        _, saved = self.save({"claims": [{"text": "a", "command": "test"}]}, cwd=self.home)
        self.assertEqual([saved[key] for key in ("repo", "checkout", "branch", "commit")], [None] * 4)
        work = json.loads((self.home / "log").read_text().splitlines()[-1])
        self.assertEqual(json.loads(work["stdin"])["folder"], str(self.home))

    # D6

    def test_the_example_in_the_help_is_a_valid_document(self):
        text = self.run_("--help").stdout
        example = json.loads(re.search(r"^\{\n.*?^\}$", text, re.MULTILINE | re.DOTALL)[0])
        example["visuals"][0]["picture"] = str(self.wide)
        _, saved = self.save(example)
        _, diagram, table = saved["visuals"]
        self.assertEqual(diagram["files"], [str(self.repo / "src/send.ts"), str(self.repo / "src/queue.ts")])
        self.assertEqual(diagram["boxes"][2], {"name": "Customer API", "state": "unchanged", "column": 2, "row": 2, "file": None})
        self.assertEqual(diagram["arrows"][1], {"from": "Retry queue", "to": "Customer API", "label": None})
        self.assertEqual(table["boxes"][0]["fields"], [{"name": "webhook_id uuid", "state": "new"}])


if __name__ == "__main__":
    unittest.main()
