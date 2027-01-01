"""The threads of Codex. It names a file by its start and its thread. After a rewind, the thread goes on
in a new file, which also has an ID of its own."""

import re
import shlex

from search_index.files import lines
from search_index.messages import CODEX_INJECTED, UUID

from .transcripts import BAD_SHAPE, record, saved, text_of
from .turns import LONG_CLIP, TOOL_CLIP, as_json, one_line, words

ROLLOUT = re.compile(rf"rollout-[\dT-]{{19}}-({UUID.pattern})(?:_({UUID.pattern}))?\.jsonl(?:\.zst)?")
# Checked on the start of a raw line. The other records repeat these or hold no turn.
HEAD = 300
MARKS = tuple(f'"type":"{name}"'.encode() for name in (
    "session_meta", "item_completed", "user_message", "agent_message", "message", "turn_aborted", "thread_name_updated"))
MESSAGES = (b'"UserMessage"', b'"AgentMessage"', b'"user_message"', b'"agent_message"', b'"type":"message"')
QUIET = {"Reasoning", "ContextCompaction", "ImageView", "SubAgentActivity"}


def files(home, session, _folder):
    """The path of each file of a thread as it is now, and the bytes to read, oldest file first.

    The first record of the file after a rewind names the file and the byte
    where it left, so what the user went back from is not in the list.
    """
    found, current = {}, None
    for path, info in saved(home, 3, "sessions", "archived_sessions"):
        name = ROLLOUT.fullmatch(path.name)
        if not name:
            continue
        key, changed = name[2] or name[1], info.st_mtime
        if key not in found or changed > found[key][0]:
            found[key] = changed, path
        if name[1] == session and (current is None or changed > found[current][0]):
            current = key
    chain, end, seen = [], None, set()
    while current in found and current not in seen:
        seen.add(current)
        path = found[current][1]
        chain.append((path, end))
        with lines(str(path)) as raw:
            first = next(iter(raw), b"")
            for _ in raw if path.suffix == ".zst" else ():
                pass
        try:
            base = record(first)["payload"].get("history_base") or {}
            current, end = base.get("thread_id"), base.get("end_byte_offset")
        except BAD_SHAPE:
            break
        if current and not isinstance(end, int):
            break  # Without the byte, the discarded turns could come back.
    return chain[::-1]


def rows(paths, only=()):
    """Yield the records of the turns, or only those whose line holds a word."""
    for path, end in paths:
        at = 0
        with lines(str(path)) as raw:
            for line in raw:
                at += len(line)
                head = line[:HEAD]
                if end is not None and at > end:
                    continue
                if b'"type":"compacted"' in head:
                    yield {"type": "compacted", "payload": {}}  # It holds a copy of the context.
                elif any(mark in head for mark in MARKS) and (not only or any(word in line for word in only)):
                    row = record(line.decode("utf-8", "replace"))
                    if row is not None and isinstance(row.get("payload"), dict):
                        yield row


def state(paths):
    """As in claude.py. Only the messages are parsed, so a large thread stays fast."""
    replied, last = False, ""
    for row in rows(paths, MESSAGES):
        try:
            role, text = message(row)
        except BAD_SHAPE:
            continue
        replied = replied or role == "assistant"
        last = role == "user" and words(text) or last
    return replied, last


def message(row):
    """The role and the text of a message, else two empty texts. Injected context has no text."""
    data, kind = row["payload"], row.get("type")
    if kind == "event_msg" and data.get("type") == "item_completed":
        role = {"UserMessage": "user", "AgentMessage": "assistant"}.get(data["item"].get("type"))
        content = data["item"].get("content")
    elif kind == "event_msg":
        role = {"user_message": "user", "agent_message": "assistant"}.get(data.get("type"))
        content = data.get("message")
    else:
        role = data.get("role") if kind == "response_item" and data.get("type") == "message" else None
        content = data.get("content")
    if role == "user":
        return role, typed(content)
    return ("assistant", text_of(content)) if role == "assistant" else ("", "")


def typed(content):
    """What the user or another agent wrote. An image has no text here."""
    blocks = content if isinstance(content, list) else [{"type": "text", "text": content}]
    texts = [block.get("text") for block in blocks if isinstance(block, dict) and block.get("type") in ("text", "input_text")]
    return "\n".join(text for text in texts if isinstance(text, str) and not text.lstrip().startswith(CODEX_INJECTED)).lstrip()


def read(paths, turns):
    last, formats = None, set()
    for row in rows(paths):
        try:
            data, event = row["payload"], row["payload"].get("type")
            role, text = message(row)
            if row["type"] == "compacted":
                turns.mark("[context compacted here]")
            elif role and text.strip():
                # Codex can write one message in up to three formats, one after the other.
                kind = row["type"], event
                if (role, text.strip()) == last and kind not in formats:
                    formats.add(kind)
                    continue
                last, formats = (role, text.strip()), {kind}
                turns.messages += 1
                if role == "user":
                    turns.add_prompt("USER:", text)
                else:
                    turns.add("ASSISTANT:", text)
            elif role:
                continue
            elif row["type"] == "session_meta":
                turns.folder = data.get("cwd") or turns.folder
                turns.branch = (data.get("git") or {}).get("branch") or turns.branch
            elif event == "item_completed":
                add_call(turns, data["item"])
            elif event == "turn_aborted":
                turns.mark("[the turn was interrupted here]")
            elif event == "thread_name_updated":
                turns.title = data.get("thread_name") or turns.title
        except BAD_SHAPE:
            turns.skipped += 1


def add_call(turns, item):
    kind, failed = item.get("type"), item.get("status") == "failed"
    label, limit = ("ERROR:", LONG_CLIP) if failed else ("RESULT:", TOOL_CLIP)
    if kind == "CommandExecution":
        command = [str(word) for word in item.get("command") or []]
        shell = len(command) == 3 and command[1] in ("-c", "-lc")
        turns.add("TOOL Bash:", command[2] if shell else shlex.join(command), TOOL_CLIP)
        code = f"exit code {item.get('exit_code')}\n" if failed else ""
        turns.add(label, code + (item.get("aggregated_output") or ""), limit)
    elif kind == "FileChange":
        for path, change in (item.get("changes") or {}).items():
            turns.add_path(f"File {change.get('type')}", path, as_json(change))
        if failed:
            turns.add(label, item.get("stderr") or "", limit)
    elif kind == "McpToolCall":
        turns.add(f"TOOL {one_line(item.get('server'))}.{one_line(item.get('tool'))}:", as_json(item.get("arguments")), TOOL_CLIP)
        turns.add(label, text_of((item.get("result") or {}).get("content")), limit)
    elif kind not in QUIET:
        kept = {key: value for key, value in item.items() if key not in ("type", "id", "results")}
        turns.add(f"TOOL {one_line(kind)}:", as_json(kept), LONG_CLIP if kind == "CollabAgentToolCall" else TOOL_CLIP)
