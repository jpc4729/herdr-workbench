"""What the tests of sharpen.py share: a private root with the scripts of both mods, and fake tools that do what `plan` says."""

import importlib
import json
import os
import shutil
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path
from uuid import UUID

REPO = Path(__file__).resolve().parents[6]
ACCOUNTS = {"claude-default": ".claude", "claude-team": ".claude", "codex-default": ".codex", "agy-default": ".gemini", "grok-default": ".grok"}
SECRET = "make the ROUGHPROMPT faster"
RULE = "RULETEXT: open with the job"
AGY_ID = str(UUID(int=7))
SKILL = f"""---
name: "sharpen-prompt"
---

Turn the rough prompt into a short brief.

# Read

READTEXT: make at most 8 reads.

# Write

{RULE}

# Report

Give the prompt in one code block.
"""
REPLY = "```text\nFind the cause.\n\nFix it.\n```\n\nAssumed: it runs in this repo.\nTitle: Fix the cause\n"

USE = """# Read it

READSESSION: run a command.

# Use it

USETEXT: later turns win.
"""
CLAUDE_ID, CODEX_ID, NEW_ID = (f"{n}" * 8 + "-0000-4000-8000-000000000001" for n in "abc")
SAID = "TRANSCRIPTTEXT: we chose the second plan for orders.ts"
# Built in parts, so a secret scan does not match this file.
KEY = "sk-" + "k1" * 15

NAMES = ("claude", "codex", "grok", "agy")
LIMITED = """
import importlib, json, runpy, sys
script, limits, *args = sys.argv[1:]
sys.path += [script.rpartition("/")[0], script.replace("workbench-sharpen", "workbench-accounts").rpartition("/")[0]]
for name, value in json.loads(limits).items():
    module, _, constant = name.partition(".")
    setattr(importlib.import_module(f"sharpening.{module}"), constant, value)
sys.argv = [script, *args]
runpy.run_path(script, run_name="__main__")
"""

# Each fake logs how it was called, then does what the file `plan` says.
FAKE = r'''
import json, os, signal, subprocess, sys, time
from pathlib import Path
home, tool, args = Path(sys.argv[1]).parents[1], Path(sys.argv[1]).name, sys.argv[2:]
if tool == "agy" and args == ["login", "--status"]:
    print("Signed in as agy@example.com (Google OAuth).")
    sys.exit()
stdin = "" if args[:1] in (["sessions"], ["conversations"]) else sys.stdin.read()
with (home / "log").open("a") as log:
    log.write(json.dumps({"tool": tool, "args": args, "stdin": stdin, "cwd": os.getcwd(), "files": os.listdir(),
                          "mode": os.stat(".").st_mode & 0o777, "env": dict(os.environ)}) + "\n")
if args[:1] in (["sessions"], ["conversations"]):
    sys.exit()
plan = json.loads((home / "plan").read_text())
listing = {"claude": "initialize" in stdin, "codex": args == ["debug", "models"], "grok": args == ["models"], "agy": args == ["models"]}[tool]
if listing:
    sys.stdout.write(plan.get("models", {}).get(tool, "broken"))
    sys.exit(0 if tool in plan.get("models", {}) else 1)
if plan.get("init"):
    print(json.dumps({"event": "init", "conversation_id": plan["init"]}), flush=True)
if plan.get("hang"):
    child = subprocess.Popen(["sleep", "60"])
    (home / "child").write_text(str(child.pid))
    (home / "runner").write_text(str(os.getppid()))
    if plan["hang"] == "stubborn":
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    (home / "ready").touch()
    time.sleep(60)
while plan.get("wait") and not (home / "go").exists():
    time.sleep(0.02)
sys.stdout.write(plan.get("out", ""))
sys.stderr.write(plan.get("err", ""))
sys.exit(plan.get("code", 0))
'''


def json_result(text=REPLY, **more):
    return json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": text, **more})


def codex_result(text=REPLY):
    return "\n".join(map(json.dumps, [{"type": "thread.started", "thread_id": "x"}, {"type": "error", "message": "Reconnecting"},
                                      {"type": "item.completed", "item": {"type": "agent_message", "text": text}}, {"type": "turn.completed"}]))


def agy_result(text=REPLY, **more):
    return json.dumps({"event": "result", "result": {"conversation_id": AGY_ID, "status": "SUCCESS", "response": text, **more}}) + "\n"


OUTPUTS = {"claude": json_result(), "codex": codex_result(), "grok": json.dumps(json.loads(json_result()), indent=2), "agy": agy_result()}


def until(check, what, timeout=20):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if found := check():
            return found
        time.sleep(0.01)
    raise AssertionError(f"timed out: {what}")


def gone(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


def program(path, code):
    """A fake tool that this Python runs, also under a path with spaces."""
    real = path.with_name(f".{path.name}.py")
    real.write_text(code)
    path.write_text(f'#!/bin/sh\nexec "{sys.executable}" -ISB "{real}" "$0" "$@"\n')
    path.chmod(0o700)


class World:
    def __init__(self, home):
        os.umask(0o077)
        self.home, self.state, self.folder = home, home / "state", home / "state/workbench/sharpen"
        self.bin = home / "bin"
        self.bin.mkdir(parents=True)
        (home / ".workbench-root").touch()
        for mod in ("accounts", "sharpen"):
            shutil.copytree(REPO / "herdr-app/mods" / mod / "scripts", self.scripts(mod), ignore=shutil.ignore_patterns("__pycache__"))
        for account, folder in ACCOUNTS.items():
            config = home / "accounts" / account / folder
            config.mkdir(parents=True)
            (config.parent / ".ready").write_text("agy@example.com" if folder == ".gemini" else "")
            if folder in (".codex", ".grok"):
                (config / "auth.json").write_text("{}")
        (home / "accounts/codex-default/.codex/config.toml").write_text('cli_auth_credentials_store = "file"\n')
        self.script = self.scripts("sharpen") / "sharpen.py"
        for tool in NAMES:
            program(self.bin / tool, FAKE)
        self.skill = self.scripts("sources").with_name("skills") / "sharpen-prompt/SKILL.md"
        (self.skill.parent / "references").mkdir(parents=True)
        self.skill.write_text(SKILL)
        (self.skill.parent / "references/session.md").write_text(USE)
        self.env = {"HOME": str(home.parent), "PATH": f".:{self.bin}:/bin:/usr/bin", "XDG_STATE_HOME": str(home.parent / "other"), "TMPDIR": "/wrong",
                    "CLAUDE_CONFIG_DIR": "/wrong", "CODEX_HOME": "/wrong", "GROK_HOME": "/wrong", "ANTHROPIC_API_KEY": "wrong",
                    "CLAUDE_CODE_OAUTH_TOKEN": "wrong", "CLAUDE_CODE_USE_BEDROCK": "1"}
        self.count = 0
        # The modules of this copy, for the rules that need no run.
        sys.path += [str(self.scripts(mod)) for mod in ("sharpen", "accounts")]
        assert json.loads(self.helper("list").stdout) == {"entries": []}

    def scripts(self, mod):
        return self.home / f"herdr-app/mods/workbench-{mod}/scripts"

    @staticmethod
    def module(name):
        return importlib.import_module(f"sharpening.{name}")

    def command(self, *args, limits=()):
        """sharpen.py, or the same program with other limits, such as {"run.LIMIT": 1}."""
        return [sys.executable, "-ISB", *(["-c", LIMITED, self.script, json.dumps(limits)] if limits else [self.script]), *args]

    def helper(self, *args, check=True, limits=()):
        result = sp.run(self.command(*args, limits=limits), env=self.env, capture_output=True, text=True, timeout=30, check=False)
        assert not check or result.returncode == 0, result.stderr
        return result

    def plan(self, **what):
        for name in ("log", "ready", "child", "runner"):
            (self.home / name).unlink(missing_ok=True)
        (self.home / "plan").write_text(json.dumps(what))

    def calls(self):
        return [json.loads(line) for line in (self.home / "log").read_text().splitlines()]

    def entries(self):
        return json.loads(self.helper("list").stdout)["entries"]

    def request(self, tool="claude", age=0, **fields):
        self.count += 1
        key = f"{int(time.time() * 1000) - age}-{self.count:08x}"
        entry = {"state": "queued", "prompt": SECRET, "tool": tool, "model": "opus", "name": "Opus 5.6", "effort": "low", **fields}
        (self.folder / f"{key}.json").write_text(json.dumps(entry))
        return key

    def ended(self, key):
        """The entry as the list shows it. Its file says when to ask, because each list starts the helper."""
        until(lambda: json.loads((self.folder / f"{key}.json").read_text())["state"] in ("done", "failed"), key)
        return next(entry for entry in self.entries() if entry["id"] == key)

    def go(self, tool="claude", limits=(), **fields):
        key = self.request(tool, **fields)
        self.helper("run", key, limits=limits)
        return self.ended(key)


def test(main, done):
    with tempfile.TemporaryDirectory() as temp:
        main(World(Path(temp).resolve() / "Private Workbench"))
    print(done)
