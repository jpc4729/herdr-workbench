#!/usr/bin/python3 -I
"""A fake claude, codex, agy or grok, by the name of this file. It saves what Workbench reads of the real one.

Each line that it gets is a message. /clear starts another session in the same process, as in Claude Code, and /exit ends
it. Only Claude Code has an ID before the first message. The test reads what runs in runs/TERMINAL beside this folder.
"""

import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

HERE, TOOL = Path(sys.argv[0]).parents[1], Path(sys.argv[0]).name
VARIABLE = {"claude": "CLAUDE_CONFIG_DIR", "codex": "CODEX_HOME", "agy": "GEMINI_HOME", "grok": "GROK_HOME"}[TOOL]


def add(path, *rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as file:
        file.writelines(json.dumps(row) + "\n" for row in rows)


def write(path, data):
    path.unlink(missing_ok=True)
    add(path, data)


class Session:
    def __init__(self, sid):
        self.sid, self.open = sid, []
        self.config, self.cwd = Path(os.environ[VARIABLE]), os.getcwd()
        if TOOL == "claude":
            self.clear() if not sid else self.record()
        elif sid:
            self.hold()
        self.tell()

    def tell(self):
        add(HERE / "runs" / os.environ["HC_TERMINAL_ID"],
            {"pid": os.getpid(), "args": sys.argv[1:], "cwd": self.cwd, "pwd": os.environ.get("PWD"), "config": str(self.config),
             "session": self.sid, "token": "OSC7577_TOKEN" in os.environ, "foreground": "WORKBENCH_FOREGROUND" in os.environ})

    def clear(self):
        self.sid = str(uuid4())
        self.record()

    def record(self):
        write(self.config / f"sessions/{os.getpid()}.json",
              {"pid": os.getpid(), "sessionId": self.sid, "cwd": self.cwd, "kind": "interactive", "entrypoint": "cli"})

    def files(self):
        """The files that the tool keeps open. Claude Code has none."""
        state = self.config / "antigravity-cli"
        return {"claude": [],
                "codex": [self.config / f"sessions/2026/01/01/rollout-2026-01-01T00-00-00-{self.sid}.jsonl",
                          self.config / f"thread-writer-locks/{self.sid}.lock"],
                "agy": [state / f"presence/{self.sid}.lock"],
                "grok": [self.config / f"agent-host/sessions/{self.sid}/session.sqlite"]}[TOOL]

    def hold(self):
        for path in self.files():
            path.parent.mkdir(parents=True, exist_ok=True)
            self.open.append(path.open("a"))

    def message(self, text):
        new = not self.sid
        self.sid = self.sid or str(uuid4())
        getattr(self, TOOL)(text, new)
        if new:
            self.hold()

    def claude(self, text, _):
        add(self.config / f"projects/test/{self.sid}.jsonl",
            {"type": "user", "cwd": self.cwd, "sessionId": self.sid, "message": {"role": "user", "content": text}})

    def codex(self, text, new):
        first = {"type": "session_meta", "payload": {"id": self.sid, "cwd": self.cwd, "source": "cli"}}
        add(self.files()[0], *[first] * new, {"type": "event_msg", "payload": {"type": "user_message", "message": text}})

    def agy(self, text, new):
        state = self.config / "antigravity-cli"
        add(state / f"brain/{self.sid}/.system_generated/logs/transcript_full.jsonl",
            {"type": "USER_INPUT", "source": "USER_EXPLICIT", "status": "DONE", "content": text})
        if not new:
            return
        add(state / f"conversations/{self.sid}.db")
        with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS conversation_summaries(
                conversation_id, title, preview, last_modified_time, workspace_uris, status,
                nesting_depth, parent_conversation_id, not_fully_idle, killed, step_count)""")
            db.execute("""INSERT INTO conversation_summaries VALUES(
                ?, ?, '', '2026-01-01 00:00:00+00:00', ?, 'CASCADE_RUN_STATUS_IDLE', 0, '', 0, 0, 2)""",
                       (self.sid, text, json.dumps([Path(self.cwd).as_uri()])))
            db.commit()

    def grok(self, text, _):
        write(self.files()[0].with_name("meta.json"),
              {"sessionId": self.sid, "workspacePaths": [self.cwd], "updatedAtMs": 1_760_000_000_000, "title": text,
               "origin": "host-native", "isArchived": False})
        add(self.config / f"sessions/{quote(self.cwd, safe='')}/prompt_history.jsonl",
            {"session_id": self.sid, "prompt": text, "is_bash": False, "timestamp": "2026-01-01T00:00:00Z"})


def main(args):
    if args == ["login", "--status"]:
        return print("Signed in as agy@example.org (Google OAuth).")
    resumes = args[-2:-1] and args[-2] in ("--resume", "resume", "--conversation")
    session = Session(args[-1] if resumes else "")
    for line in sys.stdin:
        if line == "/exit\n":
            return None
        if line == "/clear\n":
            session.clear()
        else:
            session.message(line.strip())
        session.tell()
    return None


if __name__ == "__main__":
    main(sys.argv[1:])
