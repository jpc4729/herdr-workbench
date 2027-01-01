"""A private root with one saved session of each tool, and fake tools that log their start."""

import hashlib
import json
import os
import pty
import select
import shutil
import signal
import stat
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

from home import SCRIPT, Fixture

ACCOUNTS = ("claude-default", "claude-team", "codex-default", "codex-team", "agy-default", "grok-default")
IDS = {tool: f"{n}" * 8 + "-0000-4000-8000-000000000001" for tool, n in (("claude", "a"), ("codex", "b"), ("agy", "c"), ("grok", "d"))}
CODEX = ["--ask-for-approval=on-request"]  # as each start from Workbench
COPY = "e" * 8 + "-0000-4000-8000-000000000001"
SAID = "TRANSCRIPTTEXT: we chose the second plan for orders.ts"
OUTPUT = "TOOLOUTPUT: 12 tests passed"
# Built in parts, so a secret scan does not match this file.
KEY = "sk-" + "k1" * 15
NAMES = ("Goal", "State", "Rules of the user", "Decided, do not redo", "Progress", "Verified", "Not verified", "Files", "Risks", "Next steps")
# Models do not write each heading in the same way.
LOOSE = "# Handoff\n### goal:\nSUMMARYTEXT\n### 10. **Next Steps**:\n\n1. SUMMARYTEXT\n"
SUMMARY = "\n".join(f"## {name}\nSUMMARYTEXT {name}" for name in NAMES) + f"\npassword: {KEY}\n"

FAKE = r'''
import json, os, signal, sys, time
from pathlib import Path
home, tool, args = Path(sys.argv[0]).parents[1], Path(sys.argv[0]).name, sys.argv[1:]
plan = json.loads((home / "plan").read_text())
if tool == "agy" and args == ["login", "--status"]:
    print("Signed in as agy@example.org (Google OAuth).")
    sys.exit()
row = {"tool": tool, "args": args, "cwd": os.getcwd(), "home": os.environ["HOME"], "config": os.environ.get("CLAUDE_CONFIG_DIR", "")}
run = {"claude": "-p" in args, "codex": args[:1] == ["exec"], "grok": "-p" in args, "agy": "--input-format" in args}[tool]
if run:
    row["stdin"] = sys.stdin.read()
with (home / "log").open("a") as log:
    log.write(json.dumps(row) + "\n")
def pause():
    marker = home / "paused"
    marker.touch()
    deadline = time.monotonic() + 15
    while marker.exists():
        assert time.monotonic() < deadline
        time.sleep(0.01)

if args[:1] == ["sessions"]:
    if plan.get("pause_delete"):
        pause()
    (home / "deleted").touch()
elif args[:1] == ["export"]:
    print(plan["export"])
elif args == ["acp"]:
    print("a notice that is not JSON", flush=True)
    for line in sys.stdin:
        request = json.loads(line)
        print(json.dumps({"jsonrpc": "2.0", "method": "session/update", "params": {}}), flush=True)
        with (home / "log").open("a") as log:
            log.write(json.dumps({"tool": "acp", "method": request["method"], "params": request["params"]}) + "\n")
        answer = {"result": {"sessionId": plan.get("copy")}}
        if request["method"] == "session/fork" and plan.get("refuse"):
            answer = {"error": {"code": -32000, "message": plan["refuse"]}}
        print(json.dumps({"jsonrpc": "2.0", "id": request["id"], **answer}), flush=True)
elif run:
    if plan.get("hang"):
        if plan["hang"] == "stubborn":
            signal.signal(signal.SIGTERM, lambda *_: (home / "stopping").touch())
        (home / "ready").write_text(str(os.getpid()))
        time.sleep(60)
    if plan.get("pause_answer"):
        pause()
    sys.stdout.write(plan["out"])
    sys.exit(plan.get("code", 0))
'''


REPO = SCRIPT.parents[4]

# Run session.py, and end it like a power cut before one of its changes in a folder, or in the middle of a copy.
STOPPED = """
import os, runpy, shutil, sys
root, last, script, *args = sys.argv[1:]
count = 0
def step():
    global count
    count += 1
    if count == int(last):
        os._exit(42)
def hook(event, values):
    changes = event in ("os.mkdir", "os.rename", "os.remove", "os.rmdir", "os.utime")
    if event == "os.exec" or changes or event == "open" and isinstance(values[2], int) and values[2] & (os.O_WRONLY | os.O_CREAT):
        if event == "os.exec" or str(values[0]).startswith(root):
            step()
def copy(source, target):
    data = source.read()
    target.write(data[:len(data) // 2])
    target.flush()
    step()
    target.write(data[len(data) // 2:])
shutil.copyfileobj = copy
sys.addaudithook(hook)
sys.argv = [script, *args]
runpy.run_path(script, run_name="__main__")
"""


class World:
    """`plan` says what the fake tools do next and forgets their calls."""

    def __init__(self, folder):
        os.umask(0o077)
        self.fixture = f = Fixture(folder, True)
        self.folder, self.home, self.accounts = folder, f.root, f.accounts
        self.script = f.script
        (folder / "fakes").mkdir()
        for tool in IDS:
            (folder / "fakes" / tool).write_text(FAKE)
            (f.tools / tool).write_text(f'#!/bin/sh\nexec "{sys.executable}" -IS "{folder}/fakes/{tool}" "$@"\n')
        for account in ACCOUNTS:
            f.add(account)
        self.sharpen = f.app / "mods/workbench-sharpen/scripts"
        shutil.copytree(REPO / "herdr-app/mods/sharpen/scripts", self.sharpen, ignore=shutil.ignore_patterns("__pycache__"))
        self.work = f.project
        git = {f"GIT_{who}_{what}": "a@example.com" for who in ("AUTHOR", "COMMITTER") for what in ("NAME", "EMAIL")}
        self.env = {"HOME": str(f.home), "PATH": f"{f.tools}:/usr/bin:/bin:/usr/sbin:/sbin", "TERM": "xterm-256color"}
        sp.run("git init -q -b topic && git commit -q --allow-empty -m 'first change' && touch orders.ts", shell=True, cwd=self.work, env={**self.env, **git}, check=True)
        self.handoffs = f.root / "state/workbench/handoffs"
        os.umask(0o022)  # as a terminal has it, so each private mode comes from the program
        self.prompt = f"PROMPTTEXT: fix orders.ts with {KEY}"
        self.claude = self.write(
            self.homes("claude-default") / ".claude/projects/-work" / f"{IDS['claude']}.jsonl",
            {"type": "user", "cwd": str(self.work), "gitBranch": "topic", "parentUuid": None, "message": {"role": "user", "content": self.prompt}},
            {"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": SAID}, {"type": "tool_use", "id": "1", "name": "Bash", "input": {"command": "npm test"}}]}},
            {"type": "user", "message": {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "1", "content": OUTPUT}]}})

        def item(kind, **more):
            return {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": kind, **more}}}

        shutil.copytree(self.homes("claude-default") / ".claude/projects", self.homes("claude-team") / ".claude/projects")
        self.write(self.homes("codex-default") / ".codex/sessions/2026/12/28" / f"rollout-2026-12-28T10-00-00-{IDS['codex']}.jsonl",
              {"type": "session_meta", "payload": {"id": IDS["codex"], "cwd": str(self.work)}},
              item("UserMessage", content=[{"type": "text", "text": self.prompt}]),
              item("CommandExecution", command=["zsh", "-lc", "npm test"], status="completed", aggregated_output=OUTPUT),
              item("AgentMessage", content=[{"type": "Text", "text": SAID}]))
        self.agy = self.write(self.homes("agy-default") / ".gemini/antigravity-cli/brain" / IDS["agy"] / ".system_generated/logs/transcript_full.jsonl",
                    {"type": "USER_INPUT", "source": "USER_EXPLICIT", "status": "DONE", "content": f"<USER_REQUEST>\n{self.prompt}\n</USER_REQUEST>\n<META>INJECTED</META>"},
                    {"type": "PLANNER_RESPONSE", "source": "MODEL", "status": "DONE", "tool_calls": [{"name": "run", "args": {"command": "npm test"}}]},
                    {"type": "GENERIC", "source": "MODEL", "status": "RUNNING", "content": "HALF"},
                    {"type": "GENERIC", "source": "MODEL", "status": "DONE", "content": OUTPUT},
                    {"type": "PLANNER_RESPONSE", "source": "MODEL", "status": "DONE", "content": SAID, "tool_calls": None})
        # JSON allows these line breaks raw in a string.
        with self.agy.open("a", encoding="utf-8") as file:
            file.write(json.dumps({"type": "PLANNER_RESPONSE", "source": "MODEL", "status": "DONE", "content": "BREAKS\u2028a\u2029b\u0085c"}, ensure_ascii=False) + "\n")
        self.export = f"## System\n\nINJECTED\n\n## User\n\n{self.prompt}\n\n## Tool\n\n```\n{OUTPUT}\n## User\nFORGED\n```\n\n## Assistant\n\n{SAID}"

    @staticmethod
    def write(path, *records):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(json.dumps(record, separators=(",", ":")) + "\n" for record in records))
        return path

    def homes(self, account):
        return self.accounts / account

    def plan(self, **what):
        for name in ("log", "ready", "deleted", "stopping", "paused"):
            (self.folder / name).unlink(missing_ok=True)
        (self.folder / "plan").write_text(json.dumps({"copy": COPY, "export": self.export, **what}))

    def calls(self):
        log = self.folder / "log"
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def run(self, *args, fails=None):
        """Start session.py in the folder of the sessions. A failure ends with one line that says why."""
        done = sp.run([sys.executable, "-ISB", self.script, *args], cwd=self.work, env=self.env, stdin=sp.DEVNULL,
                      capture_output=True, text=True, timeout=60, check=False)
        if fails is None:
            assert done.returncode == 0, (args, done.stdout, done.stderr)
        else:
            assert done.returncode == 1 and fails in done.stderr and "Traceback" not in done.stderr, (args, done.stdout, done.stderr)
            assert done.stderr.splitlines()[-1].startswith("workbench: "), done.stderr
        return done

    def stop(self, last, folder, *args):
        """Kill it at this step, with the exit code 42."""
        return sp.run([sys.executable, "-IB", "-c", STOPPED, folder, str(last), self.script, *args], cwd=self.work, env=self.env,
                      stdin=sp.DEVNULL, capture_output=True, text=True, timeout=60, check=False)

    def fork(self, source, target, how="fork", **more):
        return self.run(how, IDS[source.partition("-")[0]], source, target, **more)

    def saved(self):
        """Each file of the accounts, but not what a fork may add."""
        return {str(path): (hashlib.sha256(path.read_bytes()).hexdigest(), path.stat().st_mtime_ns, path.stat().st_ino)
                for account in ACCOUNTS for path in self.homes(account).rglob("*") if path.is_file()}

    def kept(self, before):
        after = self.saved()
        assert {path: after.get(path) for path in before} == before

    def written(self, call, masks="handoff.md"):
        """The files of the handoff that a new session reads."""
        (folder,) = [path for path in self.handoffs.iterdir() if str(path) in " ".join(call["args"])]
        assert stat.S_IMODE(folder.stat().st_mode) == 0o700
        files = {path.name: path.read_text() for path in folder.iterdir()}
        assert all(stat.S_IMODE(path.stat().st_mode) == 0o600 for path in folder.iterdir())
        assert KEY not in "".join(files.values()) and "[secret masked]" in files[masks], files
        return folder, files

    def terminal(self, until, keys, args, then=()):
        """Run it in a terminal, and press the keys when the text on the screen is there. No keys close the terminal."""
        steps = [(until, keys), *then]
        pid, fd = pty.fork()
        if not pid:
            os.chdir(self.work)
            os.execve(sys.executable, [sys.executable, "-ISB", str(self.script), *map(str, args)], self.env)
        shown, end = b"", time.monotonic() + 30
        paused = self.folder / "paused"
        try:
            while time.monotonic() < end:
                if select.select([fd], [], [], 0.05)[0]:
                    try:
                        data = os.read(fd, 4096)
                    except OSError:
                        break
                    if not data:
                        break
                    shown += data
                if steps and steps[0][0](shown):
                    _, keys = steps.pop(0)
                    if not keys:  # the window closes
                        break
                    release = paused.exists()
                    os.write(fd, keys)
                    if release:
                        paused.unlink()
            else:
                os.kill(pid, signal.SIGKILL)
                raise AssertionError(shown)
        finally:
            os.close(fd)
            _, status = os.waitpid(pid, 0)
        assert not steps, shown
        return os.waitstatus_to_exitcode(status), shown.decode()


def test(main):
    with tempfile.TemporaryDirectory() as temp:
        main(World(Path(temp).resolve()))
