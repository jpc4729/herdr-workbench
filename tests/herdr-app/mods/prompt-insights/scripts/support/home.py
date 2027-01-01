"""What the tests of insights.py share: a private root with both mods and fake accounts, and made logs."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[6]
ZONE = timezone(timedelta(hours=-3))
NOW = datetime.now(ZONE)
SECRET = "zebra-prompt"
STOP = "[Request interrupted by user]"
BRIEF = "Workbench worker task: fix.\n\nBrief: /r/b.md. Report: /r/fix.a1.r1.md. Coordinator: t1. Mode: send."


def day(ago):
    return (NOW.date() - timedelta(days=ago)).isoformat()


def at(ago, clock):
    """The UTC timestamp of a local clock time some days ago."""
    moment = datetime.fromisoformat(f"{day(ago)}T{clock}").replace(tzinfo=ZONE).astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def put(path, lines):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")
    return path


def claude(kind, ts, content, **extra):
    return json.dumps({"type": kind, "timestamp": ts, "message": {"content": content}, **extra})


def reply(ts, rid, out, *calls, model="claude-opus-5-5", **extra):
    usage = {"input_tokens": 1, "cache_read_input_tokens": 20, "cache_creation_input_tokens": 300, "output_tokens": out}
    content = [{"type": "tool_use", "id": call, "name": "Bash", "input": {}} for call in calls]
    message = {"model": model, "usage": usage, "content": content, "stop_reason": "end_turn"}
    return json.dumps({"type": "assistant", "timestamp": ts, "requestId": rid, "effort": "high", "message": message, **extra})


def result(ts, call, error=True, **extra):
    return claude("user", ts, [{"type": "tool_result", "tool_use_id": call, "is_error": error, "content": SECRET}], **extra)


def codex(kind, ts, **payload):
    return json.dumps({"timestamp": ts, "type": kind, "payload": payload})


def codex_item(ts, kind, **item):
    return codex("event_msg", ts, type="item_completed", item={"type": kind, **item})


def codex_usage(ts, rid, out):
    usage = {"input_tokens": 100, "cached_input_tokens": 60, "cache_write_input_tokens": 10, "output_tokens": out}
    return codex("token_usage_record", ts, response_id=rid, model="gpt-6.3-astra", usage=usage)


def codex_prompt(ts, uid, text):
    return codex_item(ts, "UserMessage", id=uid, content=[{"type": "text", "text": text}])


class Home:
    """A Workbench of its own, with its scripts, its accounts and its time zone."""

    def __init__(self, folder):
        os.umask(0o077)
        self.path = folder.resolve() / "Private Workbench"
        # The cache makes each start after the first one faster.
        (self.path / "cache").mkdir(parents=True)
        (self.path / ".workbench-root").touch()
        for mod in ("accounts", "prompt-insights"):
            shutil.copytree(REPO / "herdr-app/mods" / mod / "scripts", self.scripts(mod), ignore=shutil.ignore_patterns("__pycache__"))
        for name in ("claude-default", "claude-b", "codex-default"):
            config = self.config(name)
            config.mkdir(parents=True)
            (config.parent / ".ready").touch()
        (self.config("codex-default") / "auth.json").write_text("{}")
        (self.config("codex-default") / "config.toml").write_text('cli_auth_credentials_store = "file"\n')
        self.store = self.path / "state/workbench/insights"
        self.env = {
            "HOME": str(self.path.parent), "PATH": os.environ["PATH"], "TZ": "Etc/GMT+3",
            "XDG_STATE_HOME": str(self.path.parent / "other"), "GIT_CONFIG_GLOBAL": "/dev/null",
            "CLAUDE_CONFIG_DIR": str(self.path.parent / ".claude"), "CODEX_HOME": str(self.path.parent / ".codex"),
        }

    def scripts(self, mod):
        return self.path / f"herdr-app/mods/workbench-{mod}/scripts"

    def config(self, name):
        return self.path / "accounts" / name / f".{name.partition('-')[0]}"

    def claude(self, name, lines, account="claude-default"):
        return put(self.config(account) / "projects/p" / f"{name}.jsonl", lines)

    def codex(self, name, lines):
        return put(self.config("codex-default") / "sessions" / f"rollout-{name}.jsonl", lines)

    def command(self, *args):
        return [sys.executable, "-ISB", str(self.scripts("prompt-insights") / "insights.py"), *args]

    def run(self, *args):
        return subprocess.run(self.command(*args), env=self.env, capture_output=True, text=True, check=False)

    def ask(self, *args):
        done = self.run(*args)
        assert done.returncode == 0 and not done.stderr, (args, done)
        return json.loads(done.stdout)

    def fail(self, *args):
        """The plain reason of an error: one line, with no output."""
        done = self.run(*args)
        assert done.returncode == 1 and not done.stdout and done.stderr.count("\n") == 1, (args, done)
        assert "Traceback" not in done.stderr, done
        return done.stderr.strip()

    def saved(self):
        return (self.store / "usage.json").read_bytes()

    def git(self, repo, *args, **env):
        subprocess.run(["git", "-C", str(repo), *args], env={**self.env, **env}, check=True, capture_output=True)

    def commit(self, repo, moment, subject):
        self.git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-m", subject,
                 GIT_AUTHOR_DATE=moment, GIT_COMMITTER_DATE=moment)


def some(row, **expected):
    """Compare the named numbers of a row, and require 0 for its other ones."""
    found = {key: value for key, value in row.items() if value and key not in ("name", "day", "previous")}
    assert found == expected, (found, expected)


def named(rows, name):
    return next(row for row in rows if row["name"] == name)


def run(tests, done):
    """Each test has its own home, and most of its time is the start of the program."""
    def one(check):
        with tempfile.TemporaryDirectory() as folder:
            check(Home(Path(folder)))

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, tests))
    assert datetime.now(ZONE).date() == NOW.date(), "the day changed during the tests: run them again"
    print(done)
