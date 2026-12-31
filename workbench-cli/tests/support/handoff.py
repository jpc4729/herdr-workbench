"""What the tests of a fork and a hand-over share: an install with one session of each tool, and fake tools that log their start."""

import hashlib
import json
import os
import pty
import select
import shutil
import signal
import stat
import subprocess as sp
import tempfile
import time
from pathlib import Path

from install import CLI, install, install_picker, program, python3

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
    print("Signed in as agy@example.com (Google OAuth).")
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


class World:
    """`plan` says what the fake tools do next and forgets their calls."""

    def __init__(self, home):
        self.home, self.bin = home, install(home, *ACCOUNTS)
        python3(self.bin)
        install_picker(self.bin)
        for name in ("workbench-handoff.py", "panels/workbench-sharpen.py", "insights/agent-stats.py"):
            shutil.copy(CLI / "helpers" / name, self.bin)
        for tool in IDS:
            program(self.bin / tool, FAKE)
        self.scripts = home / "skills/sharpen-prompt/scripts"
        self.scripts.mkdir(parents=True)
        shutil.copy(CLI.parent / "skills/sharpen-prompt/scripts/session.py", self.scripts)
        (home / "tmp").mkdir()
        self.work = (home.parent / "my work").resolve()
        self.work.mkdir()
        git = {"GIT_AUTHOR_NAME": "a", "GIT_AUTHOR_EMAIL": "a@example.com", "GIT_COMMITTER_NAME": "a", "GIT_COMMITTER_EMAIL": "a@example.com"}
        os.umask(0o022)  # as a terminal has it, so each private mode comes from the program
        self.env = {"HOME": str(home.parent), "PATH": f"{self.bin}:/usr/bin:/bin:/usr/sbin:/sbin", "TERM": "xterm-256color"}
        sp.run("git init -q -b topic && git commit -q --allow-empty -m 'first change' && touch orders.ts", shell=True, cwd=self.work, env={**self.env, **git}, check=True)
        self.handoffs = home / "state/workbench/handoffs"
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
        return self.home / "accounts" / account

    def plan(self, **what):
        for name in ("log", "ready", "deleted", "stopping", "paused"):
            (self.home / name).unlink(missing_ok=True)
        (self.home / "plan").write_text(json.dumps({"copy": COPY, "export": self.export, **what}))

    def calls(self):
        return [json.loads(line) for line in (self.home / "log").read_text().splitlines()] if (self.home / "log").exists() else []

    def workbench(self, *args, fails=None):
        done = sp.run([self.bin / "workbench", *args], cwd=self.work, env=self.env, stdin=sp.DEVNULL, capture_output=True, text=True, timeout=60, check=False)
        if fails is None:
            assert done.returncode == 0, (args, done.stdout, done.stderr)
        else:
            assert done.returncode and fails in done.stderr and "Traceback" not in done.stderr, (args, done.stdout, done.stderr)
        return done

    def fork(self, source, target, how="--fork", **more):
        return self.workbench("--here", how, IDS[source.partition("-")[0]], "--from", source, "--account", target, **more)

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

    def terminal(self, until, keys, source="claude-default", args=None, then=()):
        steps = [(until, keys), *then]
        args = args or ["--summary", IDS[source.partition("-")[0]], "--from", source, "--account", "codex-default"]
        pid, fd = pty.fork()
        if not pid:
            os.chdir(self.work)
            os.execve(self.bin / "workbench", ["workbench", "--here", *args], self.env)
        shown, end = b"", time.monotonic() + 30
        paused = self.home / "paused"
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
        main(World(Path(temp).resolve() / "install"))
