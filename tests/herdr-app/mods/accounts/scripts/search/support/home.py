"""A private folder with accounts and their sessions, and what search.py answers there."""

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from pathlib import Path

REPO = Path(__file__).resolve().parents[7]
SCRIPTS = REPO / "herdr-app/mods/accounts/scripts"
ID = "01942906-c44c-7501-90cb-a471bc665c89"
SECOND = "01942906-c44c-7501-90cb-a471bc665c90"
THIRD = "01942906-c44c-7501-90cb-a471bc665c91"
FOLDERS = {"claude": ".claude", "codex": ".codex", "agy": ".gemini", "grok": ".grok"}


class Home:
    def __init__(self, root, profiles):
        self.root = root
        self.time = 1_760_000_000
        self.cache = root / "cache/workbench-search"
        self.db = self.cache / "sessions.sqlite3"
        self.environment = dict.fromkeys(("HOME", "PATH"), str(root))
        root.chmod(0o700)
        for folder in ("state", "state/workbench", "state/workbench/recovery", "accounts"):
            (root / folder).mkdir(mode=0o700)
        self.private(root / ".workbench-root", "")
        # The scripts find the data folder from their own place.
        self.scripts = root / "herdr-app/mods/workbench-accounts/scripts"
        self.scripts.parent.mkdir(parents=True)
        self.scripts.symlink_to(SCRIPTS)
        for profile in profiles:
            self.add(profile)

    def add(self, profile):
        tool = profile.partition("-")[0]
        config = self.config(profile)
        config.parent.mkdir(mode=0o700)
        config.mkdir(mode=0o700)
        self.private(config.parent / ".ready", "test@example.org" if tool == "agy" else "")
        if tool in ("codex", "grok"):
            self.private(config / "auth.json", "{}")
        if tool == "codex":
            self.private(config / "config.toml", 'cli_auth_credentials_store = "file"\n')

    def ready(self):
        """The accounts as search_index gets them, for a test that calls it in this process."""
        homes = [marker.parent for marker in self.root.glob("accounts/*/.ready")]
        return {home.name: str(self.config(home.name)) for home in homes if not (home / ".removed").exists()}

    def config(self, profile):
        return self.root / "accounts" / profile / FOLDERS[profile.partition("-")[0]]

    @staticmethod
    def private(path, text):
        path.write_text(text)
        path.chmod(0o600)

    def program(self, name, script):
        path = self.root / name
        path.write_text(f"#!/bin/sh\n{script}\n")
        path.chmod(0o700)
        return path

    def lsof(self, *paths):
        """Process 72 has these files open, and no process has any other."""
        self.program("lsof", f'''[ "$2" = -t ] && exit 1
[ "$*" = "-nP -a -p 72 -Fn" ] || exit 2
echo p72
/bin/cat "{self.root}/open"''')
        (self.root / "open").write_text("".join(f"n{path}\n" for path in paths))

    def write(self, path, *records):
        """A file with these records, or with this text."""
        path = self.root / path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(item if isinstance(item, str) else json.dumps(item) + "\n" for item in records))
        return self.stamp(path)

    def append(self, path, *records):
        with path.open("a") as file:
            file.writelines(item if isinstance(item, str) else json.dumps(item) + "\n" for item in records)
        return self.stamp(path)

    def stamp(self, path):
        self.time += 1
        os.utime(path, (self.time, self.time))
        return path

    def claude(self, profile, sid, title, *records):
        return self.write(
            self.config(profile) / f"projects/test/{sid}.jsonl",
            {"type": "user", "cwd": str(self.root), "sessionId": sid, "message": {"content": "first prompt"}},
            {"type": "custom-title", "customTitle": title}, {"type": "ai-title", "aiTitle": "fallback"}, *records)

    def codex(self, profile, sid, *records, name="rollout-a", folder="sessions/2026/01/01", **meta):
        meta = {"cwd": str(self.root), "id": sid, "source": "cli", **meta}
        return self.write(self.config(profile) / folder / f"{name}-{sid}.jsonl",
                          {"type": "session_meta", "payload": meta}, *records)

    def command(self):
        return [sys.executable, "-ISB", self.scripts / "search.py"]

    def resumes(self, profile, sid=ID):
        """What resumes a session, as the program says it."""
        return ["/usr/bin/python3", "-ISB", str(self.scripts / "session.py"), "resume", profile, sid]

    def ask(self, op, **request):
        """The answer, which can be an error."""
        done = subprocess.run([*self.command(), json.dumps({"op": op, **request})], env=self.environment,
                              capture_output=True, check=True, timeout=30)
        assert not done.stderr
        assert len(done.stdout) < 8 * 1024 * 1024, "Herdr would cut the answer"
        return json.loads(done.stdout)

    def run(self, op, **request):
        answer = self.ask(op, **request)
        assert "error" not in answer, (op, request, answer)
        return answer

    def refresh(self, **request):
        return self.run("refresh", **request)

    def query(self, q="", **request):
        return self.run("query", q=q, **request)["rows"]

    def texts(self, key):
        return [message["text"] for message in self.run("read", key=key)["messages"]]

    def tables(self):
        return closing(sqlite3.connect(self.db, isolation_level=None))


def check(*scenarios):
    """Run each function in a home of its own. It gives its accounts in `profiles`, and can start with `prefix`."""
    os.umask(0o022)
    for scenario in scenarios:
        folder, home = install(scenario)
        with folder:
            scenario(home)


def accounts(*profiles, prefix="workbench"):
    def mark(scenario):
        scenario.profiles, scenario.prefix = profiles, prefix
        return scenario
    return mark


def install(scenario):
    folder = tempfile.TemporaryDirectory(prefix=scenario.prefix, dir=os.path.realpath(tempfile.gettempdir()))
    return folder, Home(Path(folder.name), scenario.profiles)
