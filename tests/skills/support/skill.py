"""Run installed skills in separate temporary homes with the same isolated Python as the helper tests."""

import json
import os
import shlex
import shutil
import struct
import subprocess as sp
import sys
import tempfile
import unittest
import zlib
from pathlib import Path
from typing import ClassVar

from installed import install

REPO = Path(__file__).resolve().parents[3]
SUPPORT = Path(__file__).resolve().parent
# The Python of Xcode has no compiled standard library and cannot save one, so without a cache each start takes 0.1 s more.
PYTHON = [sys.executable, "-I", "-X", f"pycache_prefix={tempfile.gettempdir()}/herdr-workbench-python"]

SESSION = "01942906-c44c-7501-90cb-a471bc665c89"
SECRET = "PRIVATETEXT"
HC = """
import os, sys
from pathlib import Path
home = Path(__file__).resolve().parents[1]
assert os.environ["HC_SOCKET"] == str(home / "run/hc.sock")
if sys.argv[1:] != ["get", "t7", "--json"] or not (home / "terminal").exists():
    sys.exit(3)
print((home / "terminal").read_text())
"""


def png(width, height, color=b"\x80\x80\x80"):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = (b"\0" + color * width) * height
    header = struct.pack(">2I5B", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def program(path, code):
    """A fake program in Python, also in a folder with a space."""
    path.write_text(f"""#!/bin/sh
'''exec' {shlex.join(PYTHON)} "$0" "$@"
' '''
{code}""")
    path.chmod(0o700)


class SkillCase(unittest.TestCase):
    """Copy the same clean Git repository for each test. Only the installation knows the app home."""

    checkout = "repo"
    mods = ("accounts",)

    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.fixtures = Path(folder.name)
        if cls.checkout:
            # Git creates no links to the original when the entire .git directory is copied.
            repo = cls.fixtures / "repo"
            env = {"HOME": folder.name, "PATH": os.environ["PATH"], "GIT_CONFIG_NOSYSTEM": "1"}
            sp.run(["git", "init", "-q", "-b", "main", repo], env=env, check=True)
            # Background maintenance can remove its lock while setUp copies the repository.
            sp.run(["git", "-c", "maintenance.auto=false", "-c", "user.name=t", "-c", "user.email=t@t",
                    "commit", "-q", "--allow-empty", "-m", "one"], cwd=repo, env=env, check=True)

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.app = self.home / "herdr-app"
        self.app.mkdir()
        skill, _, script = self.entry.partition("/")
        self.script = install(self.app, skill, mods=self.mods) / "skills" / skill / script
        self.command = [sys.executable, "-I", self.script]
        self.repo = self.home / (self.checkout or "work")
        if self.checkout:
            shutil.copytree(self.fixtures / "repo", self.repo)
        else:
            self.repo.mkdir()
        account = self.home / "accounts/claude-work"
        account.mkdir(parents=True)
        self.env = {"HOME": str(account), "PATH": os.environ["PATH"], "GIT_CONFIG_NOSYSTEM": "1",
                    "HERDR_APP_HOME": str(self.home / "wrong")}

    def git(self, *args):
        return sp.check_output(["git", "-C", self.repo, *args], env=self.env, text=True).strip()

    def output(self, *args, text="", cwd=None, code=0):
        done = sp.run([*self.command, *args], input=text, env=self.env, cwd=cwd or self.repo,
                      capture_output=True, text=True, timeout=30, check=False, umask=0)
        self.assertNotIn("Traceback", done.stderr)
        self.assertEqual(done.returncode, code, done.stdout + done.stderr)
        return done.stdout if code == 0 else done.stderr


class SessionCase(SkillCase):
    """Install the scripts of the two mods, with a fake terminal and fake readers of the session."""

    mods = ("accounts", "artifacts")
    readers: ClassVar[dict] = {}

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        # macOS checks each new executable once. Each test gets a link to the same fake executable.
        for name, code in cls.programs.items():
            program(cls.fixtures / name, code)

    def setUp(self):
        super().setUp()
        # Only these suites use the system Python on macOS, whose standard library needs a cache.
        self.command = [*PYTHON, self.script]
        self.sets = self.app / "data" / self.kind
        self.bin = self.home / "bin"
        self.bin.mkdir()
        for name in self.programs:
            os.link(self.fixtures / name, self.bin / name)
        self.scripts = self.app / "mods/workbench-accounts/scripts"
        for name, code in self.readers.items():
            (self.scripts / name).write_text(code)
        self.saver = self.app / "mods/workbench-artifacts/scripts/saved_sets"
        self.env.update(PATH=f".:{self.bin}:{os.environ['PATH']}", HC_TERMINAL_ID="t7",
                        XDG_STATE_HOME=str(Path(self.env["HOME"]) / ".local/state"))
        self.show("claude")

    def show(self, tool, pid=None):
        """What the terminal shows. This test is an ancestor of each run, as the agent is."""
        argv, name = ([tool], "2.1.358") if tool == "claude" else ([f"/opt/bin/{tool}", "--no-daemon"], tool)
        foreground = {"argv": argv, "name": name, "pid": pid or os.getpid(), "cwd": str(self.repo)}
        (self.home / "terminal").write_text(json.dumps({"address": "t7", "foreground": foreground}))

    def run_skill(self, *args, before=(), cwd=None, **env):
        done = sp.run([*before, *self.command, *map(str, args)], stdin=sp.DEVNULL,
                      env={k: v for k, v in {**self.env, **env}.items() if v is not None},
                      cwd=cwd or self.repo, capture_output=True, text=True, timeout=60, check=False)
        # `show` is the only action that prints the saved text.
        self.assertNotIn(SECRET, done.stderr + ("" if args == ("show",) else done.stdout))
        self.assertNotIn("Traceback", done.stderr)
        return done

    def saved(self):
        """The folder and content of each set, newest first."""
        paths = sorted(self.sets.glob("[0-9]*"), reverse=True)
        return [(path, json.loads((path / "set.json").read_text())) for path in paths]

    def files(self):
        return {str(path): path.read_bytes() for path in self.sets.rglob("*") if path.is_file()}
