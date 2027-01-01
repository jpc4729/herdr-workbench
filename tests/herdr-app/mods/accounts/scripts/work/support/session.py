"""A fake session of Claude Code or Codex, and what work.py answers about it."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "search/support"))
import home
from home import ID, accounts

OTHER, AGENT = home.SECOND, home.THIRD
INNER = "01942906-c44c-7501-90cb-a471bc665c92"
START = 1_767_323_040_000  # 2026-01-02T03:04:00Z
UNKNOWN = {"status": "unknown", "reason": "unreadable"}


def as_line(record):
    """A record without spaces, as the tools write it."""
    return record if isinstance(record, str) else json.dumps(record, separators=(",", ":")) + "\n"


def time(second):
    return START + second * 1000


class Home(home.Home):
    def __init__(self, root, profiles):
        super().__init__(root, profiles)
        self.saved = root / "cache/session-work"
        self.checkout("repo")
        self.lsof()

    def file(self, name):
        return str(self.root / name)

    def folder(self, *names):
        for name in names:
            (self.root / name).mkdir(parents=True, exist_ok=True)

    def checkout(self, *names):
        self.folder(*(f"{name}/.git" for name in names))

    def write(self, path, *records):
        return super().write(path, *map(as_line, records))

    def append(self, path, *records):
        return super().append(path, *map(as_line, records))

    def show(self, sid=ID):
        """The terminal shows this session of Claude Code."""
        self.write("accounts/claude-default/.claude/sessions/72.json",
                   {"pid": 72, "sessionId": sid, "cwd": str(self.root)})

    def claude(self, *records, sid=ID):
        return self.write(f"accounts/claude-default/.claude/projects/p/{sid}.jsonl", *records)

    def claude_agent(self, agent, facts, *records, folder="subagents"):
        path = f"accounts/claude-default/.claude/projects/p/{ID}/{folder}/agent-{agent}"
        self.write(f"{path}.meta.json", facts)
        return self.write(f"{path}.jsonl", *records)

    def codex(self, *records, name=ID, folder="sessions/2026/01/02", **meta):
        meta = {"id": name[:36], "cwd": str(self.root), "source": "cli", **meta}
        return self.write(f"accounts/codex-default/.codex/{folder}/rollout-2026-01-02T03-04-00-{name}.jsonl",
                          {"timestamp": stamp(0), "type": "session_meta", "payload": meta}, *records)

    def session(self, tool, *records):
        """The session that the terminal shows, with these records."""
        if tool == "claude":
            self.show()
            return self.claude(*records)
        path = self.codex(*records)
        self.lsof(path)
        return path

    def request(self, tool, stdin=False, **asked):
        live = {"tool": tool, "pid": 72, "cwd": str(self.root)}
        text = json.dumps({"op": "work", "live": live, **asked})
        return self.program_says(*(() if stdin else (text,)), stdin=text if stdin else "")

    def program_says(self, *args, stdin=""):
        done = subprocess.run([sys.executable, "-ISB", self.scripts / "work.py", *args], env=self.environment, input=stdin.encode(), capture_output=True,
                              check=True, timeout=30, cwd=self.root)
        assert not done.stderr
        assert len(done.stdout) <= 280 * 1024, len(done.stdout)
        return json.loads(done.stdout)

    def ask(self, tool, **asked):
        answer = self.request(tool, **asked)
        assert answer["status"] == "ok", answer
        return answer

    def work(self, tool):
        """What the session did with the reports, the same with and without what earlier requests saved."""
        answer = self.ask(tool, reports=True)
        if self.saved.exists():
            aside = self.root / "aside"
            self.saved.rename(aside)
            assert self.ask(tool, reports=True) == answer, "the saved state changed the answer"
            shutil.rmtree(self.saved)
            aside.rename(self.saved)
        return answer

    def holds(self, text):
        """Whether the saved state has this text."""
        return any(text.encode() in path.read_bytes() for path in self.saved.iterdir())


def scenario(function):
    return accounts("claude-default", "codex-default")(function)


def check(*scenarios):
    home.Home = Home  # `check` makes it
    home.check(*scenarios)


# What the tools write.


def stamp(second):
    return f"2026-01-02T03:{4 + second // 60:02}:{second % 60:02}.000Z"


def said(second, sid, content):
    return {"parentUuid": None, "type": "user", "uuid": sid, "timestamp": stamp(second),
            "message": {"role": "user", "content": content}}


def call(second, sid, name, given, cwd="/repo"):
    return {"parentUuid": None, "type": "assistant", "timestamp": stamp(second), "cwd": cwd, "message": {
        "role": "assistant", "model": "model-a", "content": [
            {"type": "tool_use", "id": sid, "name": name, "input": given}]}}


def result(second, sid, text="", extra=None, cwd="/repo", **block):
    return {"parentUuid": None, "type": "user", "timestamp": stamp(second), "cwd": cwd,
            "toolUseResult": {} if extra is None else extra, "message": {"role": "user", "content": [
                {"type": "tool_result", "tool_use_id": sid, "content": text, **block}]}}


def without_details(record):
    """A result as Claude Code often writes it, with only its text."""
    return {name: value for name, value in record.items() if name != "toolUseResult"}


def refused(second, sid, text, **more):
    return result(second, sid, text, text, is_error=True, **more)


def bash(second, sid, script, cwd="/repo", text="", code=0):
    end = refused(second + 1, sid, f"Exit code {code}\n{text}", cwd=cwd) if code else result(
        second + 1, sid, text, {"stdout": text, "interrupted": False}, cwd)
    return [call(second, sid, "Bash", {"command": script}, cwd), end]


def notice(second, sid, task, summary, status="completed"):
    return {"type": "queue-operation", "operation": "enqueue", "timestamp": stamp(second), "content":
            f"<task-notification>\n<task-id>{task}</task-id>\n<tool-use-id>{sid}</tool-use-id>\n"
            f"<status>{status}</status>\n<summary>{summary}</summary>\n</task-notification>"}


def event(second, **payload):
    return {"timestamp": stamp(second), "type": "event_msg", "payload": payload}


def item(start, end, **fields):
    return event(end, type="item_completed", item=fields, started_at_ms=time(start), completed_at_ms=time(end))


def shell(start, sid, script, code=0, end=None, cwd="/repo", text="hidden-text", process="1"):
    return item(start, start + 1 if end is None else end, type="CommandExecution", id=sid,
                command=["/bin/zsh", "-lc", script], cwd=cwd, exit_code=code, aggregated_output=text,
                process_id=process, status="failed" if code else "completed")


def activity(second, agent, kind):
    return item(second, second, type="SubAgentActivity", id=f"{kind}-{second}", kind=kind, agent_thread_id=agent)


def turn(second, sid, kind, **fields):
    return event(second, type=kind, turn_id=sid, **fields)


def command(tool, second, sid, script, code=0, cwd="/repo", text=""):
    """A finished command of a tool."""
    if tool == "claude":
        return bash(second, sid, script, cwd, text, code)
    return [shell(second, sid, script, code, cwd=cwd, text=text)]


def full_session(home, tool):
    """A prompt, an edit, a failed test, an image, and a reviewer that runs a command and then goes on."""
    file = home.file("repo/a.rs")
    if tool == "claude":
        image = [{"type": "image", "source": {"type": "base64", "data": "AAAA"}}]
        home.session(
            tool, said(0, "ask", "Fix the table"),
            call(1, "edit", "Edit", {"file_path": file, "old_string": "old", "new_string": "new"}),
            result(2, "edit", "done", {"type": "update"}),
            call(3, "test", "Bash", {"command": "cargo test"}), refused(5, "test", "Exit code 101\nhidden-text"),
            call(7, "view", "Read", {"file_path": "/shot.png"}), result(8, "view", image),
            call(10, "review", "Agent", {"subagent_type": "reviewer", "description": "look"}),
            result(11, "review", "", {"status": "async_launched", "agentId": AGENT}),
            notice(20, "review", AGENT, 'Agent "look" finished'),
            call(30, "again", "SendMessage", {"to": AGENT}), result(31, "again", "", {"resumedAgentId": AGENT}),
            notice(40, "again", AGENT, 'Agent "look" finished'))
        home.claude_agent(AGENT, {"agentType": "reviewer", "description": "look", "spawnDepth": 1},
                          *bash(12, "read", "git diff"))
        return
    home.session(
        tool, {"timestamp": stamp(0), "type": "turn_context", "payload": {"model": "model-a"}},
        item(0, 0, type="UserMessage", id="ask", content=[{"type": "text", "text": "Fix the table"}]),
        item(1, 2, type="FileChange", id="edit", status="completed", changes={file: {"type": "update"}}),
        shell(3, "test", "cargo test", 101, end=5), item(7, 8, type="ImageView", id="view", path="/shot.png"),
        activity(10, AGENT, "started"), activity(20, AGENT, "completed"),
        activity(30, AGENT, "interacted"), activity(40, AGENT, "completed"))
    home.codex(
        turn(10, "review", "task_started"), shell(12, "read", "git diff"), turn(20, "review", "task_complete"),
        turn(30, "again", "task_started"), turn(40, "again", "task_complete"),
        name=AGENT, parent_thread_id=ID, agent_role="reviewer", agent_path="/root/look", source={"subagent": {}})


def texts(answer):
    return [step.get("names", step["kind"]) for step in answer["steps"]]


def agent(answer, name):
    (found,) = (one for one in answer["agents"] if one["name"] == name)
    return found


def run(start, end, state="done", **report):
    return {"start": time(start), "end": None if end is None else time(end), "state": state, **report}
