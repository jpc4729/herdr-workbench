"""A private Workbench root with fake tools, and session.py as scripts/pack-layout puts it there."""

import importlib
import json
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[6] / "herdr-app/mods/accounts/scripts/session.py"
SESSION = "01234567-89ab-cdef-0123-456789abcdef"
FAKE = """#!/bin/sh
exec "$PYTHON" -I -c '
import json, os, sys
print(json.dumps([os.getpid(), os.getcwd(), sys.argv[1:], dict(os.environ)]))
' "$@"
"""
# Each tool keeps its login in its folder, and Antigravity tells who is signed in.
FOLDERS = {"claude": ".claude", "codex": ".codex", "agy": ".gemini", "grok": ".grok"}
EMAIL = "agy@example.org"
SIGNED_IN = f"Signed in as {EMAIL} (Google OAuth)."


# The Sources mod, without its work: a test writes the setup itself.
SOURCES = {
    "current": "def current():\n    return True\n",
    "build": "def build(folder, choices):\n    return {}\n\n\ndef replace(choices, force):\n    pass\n",
    "profile": "choices = dict\n",
    "files": "from pathlib import Path\n\nfrom workbench.root import ROOT\n\nSOURCES, CONFIG = Path(__file__).parents[2], ROOT / 'config'\n",
}


def fill(config, tool):
    """The login of a tool in its folder."""
    if tool in ("codex", "grok"):
        (config / "auth.json").write_text("{}")
    if tool == "codex":
        (config / "config.toml").write_text('cli_auth_credentials_store = "file"\n')


class Fixture:
    def __init__(self, folder, standard):
        self.home = folder / "home"
        self.root = self.home / ".local/share/herdr-workbench" if standard else folder / "private root"
        self.app = self.home / ".config/herdr-app" if standard else self.root / "herdr-app"
        self.script = self.app / "mods/workbench-accounts/scripts/session.py"
        self.project = self.home / "test project"
        tools = folder / "tools"
        for path in (self.root, self.script.parent, self.project, tools):
            path.mkdir(parents=True, exist_ok=True)
        for name in ("session.py", "accounts.py", "foreground.zsh", "statusline.sh"):
            shutil.copyfile(SCRIPT.with_name(name), self.script.with_name(name))
        for name in ("workbench", "search_index"):
            shutil.copytree(SCRIPT.with_name(name), self.script.with_name(name), ignore=shutil.ignore_patterns("__pycache__"))
        (self.root / ".workbench-root").touch()
        for tool in FOLDERS:
            (tools / tool).write_text(FAKE)
            (tools / tool).chmod(0o700)
        self.env = {"PATH": str(tools), "HOME": str(self.home), "PYTHON": sys.executable}
        self.accounts = self.root / "accounts"
        self.tools = tools
        self.agy_says(SIGNED_IN)

    def agy_says(self, words, code=0):
        """What `agy login --status` prints."""
        check = f'if [ "$1 $2" = "login --status" ]; then echo "{words}"; exit {code}; fi\n'
        (self.tools / "agy").write_text(FAKE.replace("exec", check + "exec", 1))

    def module(self, name):
        """A module of this copy, which finds the root of the copy from its own path."""
        for loaded in [key for key in sys.modules if key.partition(".")[0] == "workbench"]:
            del sys.modules[loaded]
        with patch.object(sys, "path", [str(self.script.parent), *sys.path]):
            return importlib.import_module(f"workbench.{name}")

    def editor(self):
        """The editor of the Sharpen mod, which this Workbench has too."""
        path = self.app / "mods/workbench-sharpen/scripts/workbench-editor"
        path.parent.mkdir(parents=True)
        path.touch()
        return path

    def sources(self):
        """The Sources mod, and the folder of the setup that a test writes."""
        scripts, setup = self.app / "mods/workbench-sources/scripts", self.root / "setup"
        (scripts / "session_parts").mkdir(parents=True, exist_ok=True)
        (scripts / "sources.py").touch()
        for name, text in SOURCES.items():
            (scripts / f"session_parts/{name}.py").write_text(text)
        setup.mkdir(exist_ok=True)
        (setup / "manifest.json").write_text("{}")
        (self.root / ".setup-lock").touch()
        return setup

    def add(self, name, linked=None):
        path, tool = self.accounts / name, name.partition("-")[0]
        path.mkdir(parents=True)
        (path / ".ready").write_text(EMAIL if tool == "agy" else "")
        if linked:
            (path / ".linked").write_text(f"{linked}\n")
        else:
            (path / FOLDERS[tool]).mkdir()
        fill(linked or path / FOLDERS[tool], tool)
        return path

    def run(self, *args):
        return subprocess.Popen([sys.executable, "-ISB", self.script, *args], cwd=self.project, env=self.env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def call(self, *args, fail=False):
        with self.run(*args) as child:
            try:
                out, err = child.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                raise
        if fail:
            assert child.returncode == 1 and not out and err.startswith("workbench: "), (args, child.returncode, out, err)
            assert "secret" not in err and "Traceback" not in err and err.count("\n") == 1, err
            return err
        assert child.returncode == 0 and not err, (args, child.returncode, err)
        pid, cwd, argv, env = json.loads(out)
        assert pid == child.pid and cwd == env["PWD"] == str(self.project), (pid, child.pid, cwd)
        marker = self.root / f"state/workbench/started/{pid}"
        assert marker.read_text() == f"{args[1]} {'worker' if args[0] == 'herd' else 'main'}\n" and stat.S_IMODE(marker.stat().st_mode) == 0o600
        for directory in [marker.parent, marker.parents[1], marker.parents[2]]:
            assert stat.S_IMODE(directory.stat().st_mode) == 0o700
        return argv, env
