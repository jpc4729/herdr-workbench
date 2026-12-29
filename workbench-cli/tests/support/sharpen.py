"""What the tests of the Sharpen helper share: an install with fake tools that do what `plan` says, and the helper itself."""

import json
import os
import runpy
import shutil
import subprocess as sp
import tempfile
import time
from pathlib import Path
from uuid import UUID

from install import CLI, PYTHON, install, program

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

# Each fake logs how it was called, then does what the file `plan` says.
FAKE = r'''
import json, os, signal, subprocess, sys, time
from pathlib import Path
home, tool, args = Path(sys.argv[0]).parents[1], Path(sys.argv[0]).name, sys.argv[1:]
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
    if plan["hang"] == "stubborn":
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    (home / "ready").touch()
    time.sleep(60)
sys.stdout.write(plan.get("out", ""))
sys.stderr.write(plan.get("err", ""))
sys.exit(plan.get("code", 0))
'''


def until(check, what):
    end = time.monotonic() + 20
    while time.monotonic() < end:
        found = check()
        if found:
            return found
        time.sleep(0.02)
    raise AssertionError(f"timed out: {what}")


def gone(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


def json_result(text=REPLY, **more):
    return json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": text, **more})


def codex_result(text=REPLY):
    return "\n".join(map(json.dumps, [{"type": "thread.started", "thread_id": "x"}, {"type": "error", "message": "Reconnecting"},
                                      {"type": "item.completed", "item": {"type": "agent_message", "text": text}}, {"type": "turn.completed"}]))


def agy_result(text=REPLY, **more):
    return json.dumps({"event": "result", "result": {"conversation_id": AGY_ID, "status": "SUCCESS", "response": text, **more}}) + "\n"


OUTPUTS = {"claude": json_result(), "codex": codex_result(), "grok": json.dumps(json.loads(json_result()), indent=2), "agy": agy_result()}


class World:
    def __init__(self, home):
        self.home, self.state, self.folder = home, home / "state", home / "state/workbench/sharpen"
        self.bin = install(home, "claude-default", "claude-team", "codex-default", "agy-default", "grok-default")
        self.script = shutil.copy(CLI / "helpers/workbench-sharpen.py", self.bin)
        for tool in ("claude", "codex", "grok", "agy"):
            program(self.bin / tool, FAKE)
        self.skill = home / "skills/sharpen-prompt/SKILL.md"
        self.skill.parent.mkdir(parents=True)
        self.skill.write_text(SKILL)
        for name in ("references", "scripts"):
            (self.skill.parent / name).mkdir()
        (self.skill.parent / "references/session.md").write_text(USE)
        shutil.copy(CLI.parent / "skills/sharpen-prompt/scripts/session.py", self.skill.parent / "scripts")
        shutil.copy(CLI / "helpers/agent-stats.py", self.bin)
        self.env = {"HOME": str(home.parent), "PATH": f".:{self.bin}:/bin:/usr/bin", "XDG_STATE_HOME": str(home.parent / "other"), "TMPDIR": "/wrong",
                    "CLAUDE_CONFIG_DIR": "/wrong", "CODEX_HOME": "/wrong", "GROK_HOME": "/wrong", "ANTHROPIC_API_KEY": "wrong",
                    "CLAUDE_CODE_OAUTH_TOKEN": "wrong", "CLAUDE_CODE_USE_BEDROCK": "1"}
        self.count = 0
        # Its functions, for the rules that need no run.
        self.module = runpy.run_path(self.script)
        assert json.loads(self.helper("list").stdout) == {"folder": str(self.folder), "entries": []}

    def helper(self, *args, check=True, limit=None):
        command = [*PYTHON, self.script, *args]
        if limit is not None:  # the same program with shorter time limits
            code = ("import json, runpy, sys; m = runpy.run_path(sys.argv[1]); m['main'].__globals__.update(json.loads(sys.argv[2]))\n"
                    "try: m['main'](sys.argv[3:])\nexcept m['Failure'] as failure: sys.exit(str(failure))")
            limits = limit if isinstance(limit, dict) else {"LIMIT": float(limit)}
            command = [*PYTHON, "-c", code, self.script, json.dumps(limits), *args]
        result = sp.run(command, env=self.env, capture_output=True, text=True, timeout=30, check=False)
        assert not check or result.returncode == 0, result.stderr
        return result

    def plan(self, **what):
        for name in ("log", "ready", "child"):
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

    def go(self, tool="claude", limit=None, **fields):
        key = self.request(tool, **fields)
        self.helper("run", key, limit=limit)
        return self.ended(key)


def test(main, done):
    with tempfile.TemporaryDirectory() as temp:
        main(World(Path(temp).resolve() / "Private Workbench"))
    print(done)
