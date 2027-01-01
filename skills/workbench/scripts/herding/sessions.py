"""The saved session of a worker that ended."""

import json
import re
from contextlib import closing

from .accounts import account_config
from .failure import fail
from .launch import SESSION_START_ARGS
from .terminals import attempt_of, task_name

# Where Codex and agy keep one file per session, below the tool folder of the account.
SESSION_FILES = {
    "codex": ("sessions", "**/rollout-*.jsonl"),
    "agy": ("antigravity-cli/conversations", "*.db"),
}
# The step type of a user message in an agy conversation file, from a probe of agy 1.6.1.
AGY_USER_STEP = 14
SESSION_ID = re.compile(r"[0-9A-Fa-f][0-9A-Fa-f-]{7,63}")


def new_attempt_step():
    return (
        "Fill the Earlier attempt section of the brief, then start a new attempt"
        " with herd.py start."
    )


def user_text(event):
    """The text of a user message in a Codex rollout line, or None.

    Codex 0.179 writes a user message as an `item_completed` event with a
    `UserMessage` item, and older versions as a `user_message` event. Codex
    gives its own instructions as response items, not as such events.
    """
    if not isinstance(event, dict) or event.get("type") != "event_msg":
        return None
    payload = event.get("payload")
    if not isinstance(payload, dict):
        return None
    if payload.get("type") == "user_message":
        text = payload.get("message")
        return text if isinstance(text, str) else ""
    item = payload.get("item")
    if payload.get("type") != "item_completed" or not isinstance(item, dict):
        return None
    if item.get("type") != "UserMessage" or not isinstance(item.get("content"), list):
        return None
    return "".join(
        part["text"]
        for part in item["content"]
        if isinstance(part, dict) and isinstance(part.get("text"), str)
    )


def codex_first_message(path):
    """(session id, first user message) of a worker's Codex rollout, or None.

    The first line gives the session. A subagent's file is not the worker's.
    """
    with open(path, encoding="utf-8", errors="replace") as file:
        try:
            meta = json.loads(file.readline())["payload"]
        except (ValueError, KeyError, TypeError):
            return None
        if not isinstance(meta, dict) or meta.get("source") != "cli":
            return None
        for line in file:
            try:
                text = user_text(json.loads(line))
            except ValueError:
                continue
            if text is not None:
                return meta.get("id"), text
    return None


def agy_first_message(path):
    """(session id, first user message) of an agy conversation file, or None.

    The file name gives the session. herd.py opens the file read-only. Where it
    cannot add the shared memory file, it reads the file as it is on disk.
    """
    import sqlite3

    for options in ("mode=ro", "mode=ro&immutable=1"):
        try:
            with closing(sqlite3.connect(f"{path.as_uri()}?{options}", uri=True)) as db:
                row = db.execute(
                    "SELECT step_payload FROM steps WHERE step_type = ? ORDER BY idx LIMIT 1",
                    (AGY_USER_STEP,),
                ).fetchone()
        except sqlite3.Error:
            continue
        if not row or not isinstance(row[0], bytes):
            return None
        return path.name.split(".")[0], row[0].decode("utf-8", "replace")
    return None


def find_sessions(tool, account, terminal, head):
    """The session ids that a resume of a finished worker can open.

    Claude and Grok started with the id in the `session` label. Codex and agy
    chose their own id, and the old process is gone. So herd.py looks for each
    session file whose first user message holds the attempt's task line head:
    only that worker's first message has it. Another session, such as the
    coordinator's, can mention the paths, but not in its first user message.
    """
    if tool in SESSION_START_ARGS:
        found = terminal["labels"].get("session")
        return [found] if isinstance(found, str) and SESSION_ID.fullmatch(found) else []
    folder, pattern = SESSION_FILES[tool]
    since = terminal["created_ms"] / 1000
    first_message = codex_first_message if tool == "codex" else agy_first_message
    found = set()
    sessions = account_config(account) / folder
    if sessions.resolve() != sessions:
        return []
    for path in sessions.glob(pattern):
        try:
            if path.is_symlink() or not path.is_file() or path.resolve() != path:
                continue
            first = first_message(path) if path.stat().st_mtime >= since else None
        except OSError:
            continue
        if first and head in first[1]:
            session = first[0]
            if isinstance(session, str) and SESSION_ID.fullmatch(session):
                found.add(session)
    return sorted(found)


def resume_session(tool, account, terminal, head, claim):
    """The one session of the attempt. Without exactly one, the resume is lost."""
    sessions = find_sessions(tool, account, terminal, head)
    if len(sessions) == 1:
        return sessions[0]
    claim.write_text("lost", encoding="utf-8")
    found = f"{len(sessions)} sessions" if sessions else "no session id"
    fail(
        f"the session of {task_name(terminal)} attempt {attempt_of(terminal)} is"
        f" lost: herd.py found {found}",
        f"Tell the user that the session is lost. {new_attempt_step()}",
        code="lost",
        sessions=sessions,
    )
