"""The sessions of Claude Code and Codex, which each keep a log with one JSON record in a line."""

import hashlib
import json
import os

from .fields import field, mapping, row
from .files import BLOCK, Inventory, go_on, lines, open_file, open_folder
from .messages import UUID, content, new_part, push

TITLES = "session_index.jsonl"
PACKED = ".zst"  # Codex compresses a log some time after its last message, and then deletes the first one.
# A record with none of these words has no message, title or folder. A tool result can have many megabytes.
WORDS = {
    "claude": (b"entrypoint", b"cwd", b"attachment", b"user", b"assistant", b"-title"),
    "codex": (b"session_meta", b"message", b"Message", b"thread_name_updated"),
}


def inventory(tool, config):
    files = Inventory()
    with open_folder(config) as folder:
        if tool == "claude":
            files.tree(folder, config, "projects", 1, ".jsonl")
        else:
            for name in ("sessions", "archived_sessions"):
                files.tree(folder, config, name, 3, (".jsonl", ".jsonl" + PACKED))
            files.file(folder, config, TITLES)
            for path in [path for path in files.marks if path + PACKED in files.marks]:
                del files.marks[path + PACKED]
    return files


def update(account, found):
    """Read the logs that changed."""
    for path, mark in list(found.marks.items()):
        if account.marks.get(path) == mark:
            continue
        try:
            part, time, end, digest = _parse(account.tool, path, account.saved(path))
        except OSError:
            found.fail(path)
            continue
        if path.endswith("/" + TITLES):
            key = account.profile
        else:
            key = account.key(part["id"]) if UUID.fullmatch(part["id"]) else ""
        account.store(path, key, time, part, end, digest)
    for path in account.sources().keys() - found.marks.keys():
        # What a compressed log said before stays, if it cannot be read now.
        if not found.failed(path) and not found.failed(path + PACKED):
            account.drop(path)


def stale(account, found):
    """The sessions that can be older than their files, or the profile for all of them."""
    # An account can have thousands of logs, and most refreshes can read all of them.
    return {key for source, key in account.sources().items() if found.failed(source)} if found.unread else set()


def warning(profile, path):
    return f"Could not read all {profile} sessions." if path.endswith("/") else f"A {profile} file is unavailable."


def _parse(tool, path, saved):
    """The part of a log, its time, how many bytes of it are final, and their digest.

    `saved` gives the part, the bytes and the digest of the last time, or None. Only new lines are parsed then.
    """
    part = new_part(os.path.basename(path)[:-len(".jsonl")] if tool == "claude" else "")
    end = 0
    digest = hashlib.sha256()
    read = _titles if path.endswith("/" + TITLES) else _claude if tool == "claude" else _codex
    if path.endswith(PACKED):
        # Codex does not write in it any more, so each change is a new file.
        time = os.lstat(path).st_mtime_ns // 1_000_000
        with lines(path) as log:
            for line in log:
                if not part["skip"]:
                    _line(tool, read, part, line)
        return dict(new_part(part["id"]), skip=True) if part["skip"] else part, time, 0, b""
    with open_file(path) as log:
        info = os.fstat(log.fileno())
        size, time = info.st_size, info.st_mtime_ns // 1_000_000
        if saved and 0 < saved[1] <= size and (same := go_on(log, saved[1], saved[2])):
            part, end, digest = json.loads(saved[0]), saved[1], same
        while not part["skip"] and end < size:
            line = log.readline(size - end)
            if not line:
                raise OSError("The file is shorter now")
            _line(tool, read, part, line)
            if not line.endswith(b"\n"):
                end = 0  # The next write can still change this line.
                break
            digest.update(line)
            end += len(line)
    if part["skip"]:
        return dict(new_part(part["id"]), skip=True), time, 0, b""
    return part, time, end, digest.digest()


def _line(tool, read, part, line):
    if len(line) < BLOCK or b"\\u" in line or any(word in line for word in WORDS[tool]):
        read(part, row(line))


def _titles(part, record):
    # The user's own names of all Codex sessions of the account.
    if UUID.fullmatch(field(record, "id")):
        part["names"][record["id"]] = field(record, "thread_name")


def _claude(part, record):
    if any(record.get(name) is True for name in ("isSidechain", "isMeta", "isCompactSummary")):
        return
    if field(record, "entrypoint").startswith("sdk"):
        part["skip"] = True
        return
    part["cwd"] = part["cwd"] or field(record, "cwd")
    kind = field(record, "type")
    if kind == "custom-title":
        part["name"] = field(record, "customTitle")
    elif kind == "ai-title":
        part["fallback"] = field(record, "aiTitle")
    elif kind in ("user", "assistant"):
        message = mapping(record.get("message"))
        if message.get("model") == "<synthetic>" or field(message, "role") not in ("", kind):
            return
        text = content(message.get("content"), kind)
        # A fork keeps the ID of its parent in the records that it copied.
        session = field(record, "sessionId")
        if part["parent"] == "" and session != part["id"] and UUID.fullmatch(session):
            part["parent"] = session
        turns = part["turns"]
        if kind == "user" and turns and turns[-1][4] and turns[-1][1] == text:
            turns.pop()  # A queued prompt comes again when the tool takes it.
        push(part, kind, text, field(record, "uuid"))
    elif kind == "attachment":
        queued = mapping(record.get("attachment"))
        if (queued.get("type") == "queued_command" and queued.get("commandMode") == "prompt"
                and queued.get("isMeta") is not True):
            push(part, "user", content(queued.get("prompt"), "user"), field(record, "uuid"), queued=True)


def _codex(part, record):
    kind = record.get("type")
    data = mapping(record.get("payload"))
    event = field(data, "type")
    if kind == "session_meta":
        # A fork copies the records of its parent, so only the first one names this file. The next one is of the
        # parent, and later ones can be of the sessions before it.
        if part["id"]:
            if part["parent"] == "" and field(data, "id") != part["id"] and UUID.fullmatch(field(data, "id")):
                part["parent"] = data["id"]
        else:
            source, parent = data.get("source"), data.get("forked_from_id")
            if isinstance(parent, str):
                part["parent"] = parent if UUID.fullmatch(parent) and parent != field(data, "id") else None
            part.update(id=field(data, "id"), cwd=field(data, "cwd"), name=field(data, "thread_name"))
            part["skip"] = (isinstance(source, dict) or source in ("subagent", "exec", "review")
                            or data.get("thread_source") == "subagent" or data.get("ephemeral") is True)
    elif kind == "event_msg":
        if event == "item_completed":
            item = mapping(data.get("item"))
            role = {"UserMessage": "user", "AgentMessage": "assistant"}.get(field(item, "type"))
            if role:
                push(part, role, content(item.get("content"), role), field(item, "id"))
        elif event in ("user_message", "agent_message"):
            role = "user" if event == "user_message" else "assistant"
            push(part, role, content(data.get("message"), role), field(data, "id"))
        elif event == "thread_name_updated":
            part["name"] = field(data, "thread_name")
    elif kind == "response_item" and event == "message" and field(data, "role") in ("user", "assistant"):
        # Old logs have only these. Later ones have them beside the events.
        push(part, data["role"], content(data.get("content"), data["role"]), field(data, "id"), mirror=True)
