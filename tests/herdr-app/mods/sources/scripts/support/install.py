"""A private Workbench root with the scripts of both mods where pack-layout puts them, fake tools and a fake profile."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[6]
TOOLS = {"claude": ".claude", "codex": ".codex", "agy": ".gemini", "grok": ".grok"}
FAKE = """#!/bin/sh
if [ "$*" = "login --status" ]; then echo "Signed in as agy@example.com (Google OAuth)."; exit; fi
exec "$PYTHON" -I -c 'import json, os, sys; print(json.dumps([sys.argv[1:], dict(os.environ)]))' "$@"
"""


def put(path, words="text\n"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(words if isinstance(words, str) else json.dumps(words), encoding="utf-8")
    return path


def skill(folder, name, about="Does it."):
    return put(folder / name / "SKILL.md", f"---\nname: {name}\ndescription: {about}\n---\nBody\n")


class Install:
    def __init__(self, folder):
        os.umask(0o077)
        self.root, self.home = folder / "root dir", folder / "home"
        self.home.mkdir()
        for mod in ("accounts", "sources"):
            shutil.copytree(REPO / "herdr-app/mods" / mod / "scripts", self.scripts(mod), ignore=shutil.ignore_patterns("__pycache__"))
        self.mod = self.scripts("sources").parent
        put(self.root / ".workbench-root", "")
        self.env = {"HOME": str(self.home), "PATH": f"{folder / 'tools'}:/usr/bin:/bin", "PYTHON": sys.executable}
        for tool in TOOLS:
            put(folder / "tools" / tool, FAKE).chmod(0o700)

    def scripts(self, mod):
        return self.root / f"herdr-app/mods/workbench-{mod}/scripts"

    def program(self, script, *args, error=False):
        """What it prints, or its error if it must fail."""
        done = subprocess.run([sys.executable, "-ISB", script, *map(str, args)], env=self.env, cwd=self.home,
                              capture_output=True, text=True, timeout=30, check=False)
        assert bool(done.returncode) == error and "Traceback" not in done.stderr, (args, done.returncode, done.stderr)
        return done.stderr if error else done.stdout

    def sources(self, *args, error=False):
        return self.program(self.scripts("sources") / "sources.py", *args, error=error)

    def add(self, name, linked=None):
        """A connected account, and the folder of its tool."""
        tool, home = name.partition("-")[0], self.root / "accounts" / name
        config = linked or home / TOOLS[tool]
        config.mkdir(parents=True, exist_ok=True)
        put(home / ".ready", "agy@example.com" if tool == "agy" else "")
        if linked:
            put(home / ".linked", f"{linked}\n")
        if tool in ("codex", "grok"):
            put(config / "auth.json", "{}")
        if tool == "codex":
            put(config / "config.toml", 'cli_auth_credentials_store = "file"\n')
        return config

    def start(self, name, action="start", *args, error=False):
        """The arguments and the environment that the tool gets."""
        said = self.program(self.scripts("accounts") / "session.py", action, name, *args, error=error)
        return said if error else json.loads(said)


def with_install(*tests):
    """Each test gets its own root."""
    for test in tests:
        with tempfile.TemporaryDirectory() as folder:
            test(Install(Path(folder).resolve()))
