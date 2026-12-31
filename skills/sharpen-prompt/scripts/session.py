#!/usr/bin/env -S python3 -I
"""Find a saved session, or print it in a compact form.

Reads transcripts of ready Workbench accounts only. `find` and `read` know
Claude Code, and `context` also knows Codex.
The transcript format is internal to its tool, so a record of an unknown shape
is skipped and counted, and a transcript with no message is an error.

Usage:
  session.py find [--skip ID] [WORD ...]   latest sessions that hold every word,
                                           without the current one
  session.py read ID [--part N]            one part of the session
  session.py read ID --item N [--part N]   one clipped piece, whole
  session.py context ACCOUNT ID [--check]  the newest part of a Claude or Codex
                                           session as one text, for a reader that
                                           cannot ask for more. --folder PATH takes
                                           the copy of that folder if there is one
The ID `current` is the session that runs the command. Nothing here writes.
"""

import argparse
import json
import os
import re
import runpy
import shlex
import subprocess
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
# An agent tool can cut the output of a command at 30,000 characters.
PART_CHARS = 25_000
FIND_ROWS = 15
TOOL_CLIP = 400
# What the user and the agents said, and why a call failed, is worth more than
# tool output.
LONG_CLIP = 4_000
# What `context` gives: about 50,000 tokens, of which a part is for older prompts.
CONTEXT_CHARS = 200_000
OLDER_CHARS = 50_000
TURN_CLIP = 20_000
LONG_TOOLS = {"Agent", "Task", "SendMessage", "AskUserQuestion", "ExitPlanMode"}
PATH_ONLY = {"Read", "Edit", "Write"}
USER_QUEUED = "USER (queued):"
NOTICE = "NOTICE:"
NOTICE_TEXT = (
    "<task-notification",
    "<local-command-",
    "<bash-stdout",
    "<bash-stderr",
    "[Request interrupted by user",
)
PASTED = re.compile(r"(<pasted_content[^>]*>)(.*?)(</pasted_content>)", re.DOTALL)
# A command that only Claude Code handles, such as /copy, starts with its name. A skill starts with its message.
LOCAL_COMMAND = "<command-name>"
COMMAND = re.compile(r"<command-name>(.*?)</command-name>(?:.*?<command-args>(.*?)</command-args>)?", re.DOTALL)
PROMPT_TAG = re.compile(r"</?(?:pasted_content|hc)\b[^>]*>")
# Common shapes only. The skill still tells the model to copy no secret. A command
# can hold text that is already escaped, so \n can come before a key and \ before a quote.
SECRET = re.compile(
    r"(?:(?<![A-Za-z0-9_-])|(?<=\\[nrt]))(?:sk-(?=[A-Za-z_-]*[0-9])[A-Za-z0-9_-]{20,}"
    r"|gh[pousr]_[A-Za-z0-9]{30,}"
    r"|github_pat_[A-Za-z0-9_]{30,}"
    r"|xox[abprs]-[A-Za-z0-9-]{10,}"
    r"|A[KS]IA[0-9A-Z]{16}"
    r"|AIza[A-Za-z0-9_-]{35}"
    r"|xai-[A-Za-z0-9]{20,}"
    r"|[rs]k_(?:live|test)_[A-Za-z0-9]{16,}"
    r"|glpat-[A-Za-z0-9_-]{20,}"
    r"|(?:npm|hf)_[A-Za-z0-9]{30,}"
    r"|[A-Z][A-Z0-9_]*_(?:KEY|PASS|PWD|SECRET|TOKEN)\\*[\"']?\s*[:=]\s*\\*[\"']?[^\s\"',;]{8,}"
    r"|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"
    r"|(?s:-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----)"
    r"|(?i:bearer|authorization\\*[\"']?\s*:\s*\\*[\"']?basic)\s+[A-Za-z0-9._~+/=-]{16,}"
    r"|(?<=://)[^\s/:@\"']*:[^\s/@\"']+(?=@)"
    r"|(?i:password|passwd|api[_-]?key|secret[_-]?key|secret[_-]?access[_-]?key|(?:access|session)[_-]?token"
    r"|auth[_-]?token|client[_-]?secret)"
    r"\\*[\"']?\s*[:=]\s*\\*[\"']?[^\s\"',;]{8,}"
)
MASKED = "[secret masked]"
# Queued text shorter than this can match a user record by chance.
MIN_REPEAT = 20
# Checked on the raw line, so the large records are never parsed.
FIND_MARKS = (
    b'"type":"user"',
    b'"queued_command"',
    b'"type":"ai-title"',
    b'"type":"custom-title"',
)
READ_MARKS = (*FIND_MARKS, b'"type":"assistant"', b'"compact_boundary"')
TOOL_RESULT_MARK = b'"tool_use_id":'
BAD_SHAPE = (AttributeError, KeyError, TypeError)
# Codex names a file by its start and its thread. After a rewind, the thread goes on
# in a new file, which also has an ID of its own.
UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
ROLLOUT = re.compile(rf"rollout-[\dT-]{{19}}-({UUID})(?:_({UUID}))?\.jsonl(?:\.zst)?")
# Checked on the start of a raw line. The other records repeat these or hold no turn.
CODEX_MARKS = (
    b'"type":"session_meta"',
    b'"type":"item_completed"',
    b'"type":"user_message"',
    b'"type":"agent_message"',
    b'"type":"message"',
    b'"type":"turn_aborted"',
    b'"type":"thread_name_updated"',
)
CODEX_HEAD = 300
CODEX_MESSAGES = (b'"UserMessage"', b'"AgentMessage"', b'"user_message"', b'"agent_message"', b'"type":"message"')
LAST_CHARS = 80
# The exit code of `context` for a session with no reply yet.
NO_REPLY = 4
CODEX_QUIET = {"Reasoning", "ContextCompaction", "ImageView", "SubAgentActivity"}
CURRENT = os.environ.get("CLAUDE_CODE_SESSION_ID", "")


def transcripts():
    """{id: copies}, newest session first, each ID's longest copy first.

    A session resumed with another account has a copy in each home, and the
    copies can differ. A copy is (size, mtime, path).
    """
    try:
        homes = STATS["managed_homes"]()["claude"]
    except (OSError, subprocess.SubprocessError):
        sys.exit("Could not list Workbench accounts.")
    copies = defaultdict(list)
    for home in homes:
        projects = home / "projects"
        if projects.is_symlink():
            continue
        folders = (p for p in projects.glob("*") if not p.is_symlink() and p.is_dir())
        for path in (file for folder in folders for file in folder.glob("*.jsonl")):
            if path.name.startswith("agent-") or path.is_symlink():
                continue
            try:
                stat = path.stat()
                if not path.is_file() or stat.st_nlink != 1 or stat.st_uid != os.geteuid():
                    continue
            except OSError:
                continue  # Deleted during the scan.
            copies[path.stem].append((stat.st_size, stat.st_mtime, path))
    for found in copies.values():
        found.sort(key=lambda copy: copy[:2], reverse=True)
    newest_first = sorted(
        copies.items(), key=lambda row: max(c[1] for c in row[1]), reverse=True
    )
    return dict(newest_first)


def load(path, marks, skip_tool_results=False):
    """Yield each parsed record whose raw line holds one of the marks."""
    with STATS["transcript_file"](path) as lines:
        for line in lines:
            if not any(mark in line for mark in marks):
                continue
            if skip_tool_results and TOOL_RESULT_MARK in line:
                continue
            try:
                record = json.loads(line.decode("utf-8", "replace"))
            except ValueError:
                continue  # A line that is still being written.
            if isinstance(record, dict) and not record.get("isSidechain"):
                yield record


def text_of(content):
    """The text of a string or of a list of content blocks."""
    if isinstance(content, str):
        return content
    parts = []
    for block in content if isinstance(content, list) else []:
        if not isinstance(block, dict):
            continue
        text = block.get("text")
        if isinstance(text, str) and text:
            parts.append(text)
        elif block.get("type") == "image":
            parts.append("[image]")
    return "\n".join(parts)


def blocks(record):
    message = record.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    if isinstance(content, str):
        return [{"type": "text", "text": content}]
    if isinstance(content, list):
        return [block for block in content if isinstance(block, dict)]
    return []


def user_text(record):
    return text_of([block for block in blocks(record) if block.get("type") == "text"])


def is_conversation(record):
    """Whether a user record holds a message, not injected context."""
    return (
        record.get("type") == "user"
        and not record.get("isMeta")
        and not record.get("isCompactSummary")
    )


def is_typed(record):
    """Whether a user record holds a prompt that a person wrote."""
    if not is_conversation(record):
        return False
    text = user_text(record).lstrip()
    return bool(text) and not text.startswith(NOTICE_TEXT)


def queued(record):
    """(label, text) of a message that arrived while the agent was busy, else None.

    A prompt or an agent's final report may exist only in this record.
    """
    attachment = record.get("attachment")
    if (
        record.get("type") != "attachment"
        or not isinstance(attachment, dict)
        or attachment.get("type") != "queued_command"
    ):
        return None
    from_user = attachment.get("commandMode") == "prompt" and not attachment.get(
        "isMeta"
    )
    return (USER_QUEUED if from_user else NOTICE, text_of(attachment.get("prompt")))


def repeats(text, later):
    """Whether a later user record holds this queued text.

    A queued prompt reaches its user record after the queue, so an earlier
    match is a new prompt with the same words.
    """
    text = text.strip()
    return len(text) >= MIN_REPEAT and any(text[:200] in other for other in later)


def rewinds(records, cancelled=False):
    """{start index: end index} of each branch that the user went back from.

    With `cancelled`, also of each prompt that the user took back before a reply.

    Two typed prompts with one parent, with a reply between them, are a rewind.
    Tool results also share parents, so only typed prompts count. The first
    prompt has a null parent, and so has its replacement after a rewind to it.
    """
    latest, spans = {}, {}
    replies = 0
    for index, record in enumerate(records):
        if record.get("type") == "assistant":
            replies += 1
        elif (
            is_typed(record)
            and "parentUuid" in record
            and isinstance(record["parentUuid"], (str, type(None)))
        ):
            parent = record["parentUuid"]
            if parent in latest and (cancelled or latest[parent][1] < replies):
                spans[latest[parent][0]] = index
            latest[parent] = (index, replies)
    return spans


def as_json(value):
    """JSON with each string masked first: an escape such as \\n before a key would hide its shape."""

    def masked(part):
        if isinstance(part, str):
            return SECRET.sub(MASKED, part)
        if isinstance(part, dict):
            return {key: masked(inner) for key, inner in part.items()}
        return [masked(inner) for inner in part] if isinstance(part, list) else part

    return json.dumps(masked(value), ensure_ascii=False)


def gutter(text):
    """Mark each content line, so text cannot forge a label."""
    return "\n".join(f"| {line}" for line in text.splitlines() or [""])


def one_line(text):
    """A value for a header or a label: masked, and with no line break."""
    return " ".join(SECRET.sub(MASKED, str(text)).split())


def display(path):
    return str(path).replace(str(ROOT) + "/", "<root>/", 1)


def stamp(mtime):
    return datetime.fromtimestamp(mtime).strftime("%Y-%m-%d %H:%M")


def note_title(record, titles):
    custom, generated = record.get("customTitle"), record.get("aiTitle")
    if record.get("type") == "custom-title" and isinstance(custom, str):
        titles["custom"] = custom
    elif record.get("type") == "ai-title" and isinstance(generated, str):
        titles["ai"] = generated


def title_from(titles):
    return titles.get("custom") or titles.get("ai") or ""


def overview(path):
    """(title, prompts, words to search, folder) of a transcript."""
    titles, prompts, places, folder = {}, [], set(), ""
    for record in load(path, FIND_MARKS, skip_tool_results=True):
        try:
            note_title(record, titles)
            folder = record.get("cwd") or folder
            places.update(str(record.get(key) or "") for key in ("cwd", "gitBranch"))
            arrived = queued(record)
            if arrived and arrived[0] == USER_QUEUED and arrived[1]:
                prompts.append(arrived[1])
            elif is_typed(record):
                prompts.append(user_text(record))
        except BAD_SHAPE:
            continue
    return title_from(titles), prompts, places, folder


def find(words, skip):
    words = [word.lower() for word in words]
    shown = 0
    for session, copies in transcripts().items():
        if session == skip:
            continue
        path = copies[0][2]
        try:
            title, prompts, places, folder = overview(path)
        except OSError:
            continue  # Deleted or locked during the scan.
        if not prompts:
            continue
        haystack = "\n".join([session, title, *places, *prompts]).lower()
        if not all(word in haystack for word in words):
            continue
        date = stamp(max(copy[1] for copy in copies))
        label = one_line(title or prompts[0])[:80]
        home = path.parents[3].name
        count = f"{len(prompts)} prompt{'' if len(prompts) == 1 else 's'}"
        print(f"{session}  {date}  {home}  {one_line(display(folder))}  {count}  {label}")
        shown += 1
        if shown == FIND_ROWS:
            print(f"(the latest {FIND_ROWS} matches; add words to narrow them)")
            return 0
    if not shown:
        print("no session matches", file=sys.stderr)
        return 1
    return 0


def locate(prefix):
    sessions = transcripts()
    hits = [session for session in sessions if session.startswith(prefix)]
    if not hits:
        sys.exit(f"no session has an ID that starts with {prefix}")
    if len(hits) > 1:
        sys.exit(
            f"{len(hits)} sessions match, give more of the ID:\n"
            + "\n".join(hits[:FIND_ROWS])
        )
    return hits[0], sessions[hits[0]]


class Turns:
    """The turns of a session as text: masked, clipped and marked."""

    def __init__(self, whole=True):
        self.body = []
        self.items = []
        self.prompts = self.messages = self.skipped = 0
        self.folder = self.branch = self.title = ""
        self.whole = whole  # Else no later call can read what a clip leaves out.

    def clip(self, text, limit):
        """Keep the head and the tail: what ran, and how it ended."""
        if len(text) <= limit:
            return text
        self.items.append(text)
        half = limit // 2
        gone = len(text) - 2 * half
        more = f", whole text: --item {len(self.items)}" if self.whole else ""
        return f"{text[:half]}\n[... {gone} characters clipped{more} ...]\n{text[-half:]}"

    def mark(self, text):
        self.body.append(text)

    def add(self, label, text, limit=0):
        """Add one turn."""
        text = SECRET.sub(MASKED, text)
        limit = limit or (0 if self.whole else TURN_CLIP)
        if limit:
            text = self.clip(text, limit)
        self.body.append(f"{label}\n{gutter(text)}")

    def add_prompt(self, label, text):
        self.prompts += 1
        text = SECRET.sub(MASKED, text)
        self.add(label, PASTED.sub(lambda m: m[1] + self.clip(m[2], LONG_CLIP) + m[3], text))

    def add_path(self, name, path, args):
        """Add an edit with its path only."""
        self.items.append(SECRET.sub(MASKED, args))
        more = f", whole text: --item {len(self.items)}" if self.whole else ""
        self.add(f"TOOL {one_line(name)}:", f"{path}\n[body not shown{more}]")


def read_claude(path, turns):
    """Add the turns of a Claude transcript, in file order."""
    records = list(load(path, READ_MARKS))
    if not turns.whole:
        # The user discarded these, and a cut could lose the marks around them.
        gone = {at for start, end in rewinds(records, cancelled=True).items() for at in range(start, end)}
        records = [record for at, record in enumerate(records) if at not in gone]
    typed = [
        (index, user_text(record))
        for index, record in enumerate(records)
        if is_conversation(record)
    ]
    rewound = rewinds(records)
    ends = set(rewound.values())
    names, titles = {}, {}
    add, add_prompt = turns.add, turns.add_prompt

    def add_call(block):
        name, args = block.get("name") or "?", block.get("input") or {}
        names[block.get("id")] = name
        whole = as_json(args)
        if name in PATH_ONLY and "file_path" in args:
            if name == "Read":
                add("TOOL Read:", args["file_path"])
            else:
                turns.add_path(name, args["file_path"], whole)
        elif name == "Bash" and "command" in args:
            add("TOOL Bash:", args["command"], TOOL_CLIP)
        else:
            limit = LONG_CLIP if name in LONG_TOOLS else TOOL_CLIP
            add(f"TOOL {one_line(name)}:", whole, limit)

    def add_result(block):
        failed = block.get("is_error")
        long_output = failed or names.get(block.get("tool_use_id")) in LONG_TOOLS
        add(
            "ERROR:" if failed else "RESULT:",
            text_of(block.get("content")),
            LONG_CLIP if long_output else TOOL_CLIP,
        )

    def handle(record, index):
        note_title(record, titles)
        kind = record.get("type")
        if kind == "system" and record.get("subtype") == "compact_boundary":
            turns.mark("[context compacted here]")
        elif kind == "attachment":
            arrived = queued(record)
            later = (text for at, text in typed if at > index)
            if arrived and arrived[1] and not repeats(arrived[1], later):
                if arrived[0] == USER_QUEUED:
                    add_prompt(USER_QUEUED, arrived[1])
                else:
                    add(NOTICE, arrived[1], LONG_CLIP)
        elif is_conversation(record):
            turns.messages += 1
            turns.folder = record.get("cwd") or turns.folder
            turns.branch = record.get("gitBranch") or turns.branch
            for block in blocks(record):
                if block.get("type") == "text":
                    text = block.get("text") or ""
                    if text.lstrip().startswith(NOTICE_TEXT):
                        add(NOTICE, text, LONG_CLIP)
                    elif text:
                        add_prompt("USER:", text)
                elif block.get("type") == "image":
                    add("USER:", "[image]")
                elif block.get("type") == "tool_result":
                    add_result(block)
        elif kind == "assistant":
            turns.messages += 1
            for block in blocks(record):
                if block.get("type") == "text" and block.get("text"):
                    add("ASSISTANT:", block["text"])
                elif block.get("type") == "tool_use":
                    add_call(block)

    for index, record in enumerate(records):
        if index in ends:
            turns.mark("[end of the rewound branch]")
        if index in rewound:
            turns.mark(
                "[rewound branch: the user went back and discarded everything"
                " from here to the end mark]"
            )
        try:
            handle(record, index)
        except BAD_SHAPE:
            turns.skipped += 1
    turns.title = title_from(titles)


def rollouts(home, session):
    """[(path, bytes to read)] of a Codex thread as it is now, oldest file first.

    The first record of the file after a rewind names the file and the byte
    where it left, so what the user went back from is not in the list.
    """
    files, current = {}, None
    for folder in ("sessions", "archived_sessions"):
        for path in STATS["transcripts"](home, folder):
            name = ROLLOUT.fullmatch(path.name)
            if not name:
                continue
            try:
                changed = path.lstat().st_mtime
            except OSError:
                continue  # Deleted during the scan.
            key = name[2] or name[1]
            if key not in files or changed > files[key][0]:
                files[key] = (changed, path)
            if name[1] == session and (current is None or changed > files[current][0]):
                current = key
    chain, end, seen = [], None, set()
    while current in files and current not in seen:
        seen.add(current)
        path = files[current][1]
        chain.append((path, end))
        with STATS["rollout_lines"](str(path)) as lines:
            first = next(iter(lines), b"")
            for _ in lines:  # zstd reports an error if nobody reads to the end.
                if path.suffix != ".zst":
                    break
        try:
            base = json.loads(first)["payload"].get("history_base") or {}
            current, end = base.get("thread_id"), base.get("end_byte_offset")
        except (ValueError, *BAD_SHAPE):
            break
        if current and not isinstance(end, int):
            break  # Without the byte, the discarded turns could come back.
    return chain[::-1]


def codex_records(files, only=()):
    """Yield the records of the turns in the files of one thread, or only those whose line holds a word."""
    for path, end in files:
        at = 0
        with STATS["rollout_lines"](str(path)) as lines:
            for line in lines:
                at += len(line)
                head = line[:CODEX_HEAD]
                if end is not None and at > end:
                    continue
                if b'"type":"compacted"' in head:
                    yield {"type": "compacted"}  # It holds a copy of the context.
                elif any(mark in head for mark in CODEX_MARKS) and (not only or any(word in line for word in only)):
                    try:
                        record = json.loads(line.decode("utf-8", "replace"))
                    except ValueError:
                        continue  # A line that is still being written.
                    if isinstance(record, dict) and isinstance(record.get("payload"), dict):
                        yield record


def codex_message(record):
    """(role, text) of a message, else None. Injected context has no text."""
    payload = record["payload"]
    kind, source = record.get("type"), payload
    if kind == "event_msg" and payload.get("type") == "item_completed":
        source = payload["item"]
        role = {"UserMessage": "user", "AgentMessage": "assistant"}.get(source.get("type"))
        content = source.get("content")
    elif kind == "event_msg":
        role = {"user_message": "user", "agent_message": "assistant"}.get(payload.get("type"))
        content = payload.get("message")
    elif kind == "response_item" and payload.get("type") == "message":
        role, content = payload.get("role"), payload.get("content")
    else:
        return None
    if role == "user":
        return role, STATS["message_text"](content, STATS["CODEX_CONTEXT"]) or ""
    if role == "assistant":
        return role, text_of(content)
    return None


def read_codex(files, turns):
    """Add the turns of a Codex thread."""
    last, formats = None, set()

    def message(record, found):
        """Codex can write one message in up to three formats, one after the other."""
        nonlocal last
        role, text = found
        kind = record["type"], record["payload"].get("type")
        key = role, text.strip()
        if not key[1]:
            return
        if key == last and kind not in formats:
            formats.add(kind)
            return
        last = key
        formats.clear()
        formats.add(kind)
        turns.messages += 1
        if role == "user":
            turns.add_prompt("USER:", text)
        else:
            turns.add("ASSISTANT:", text)

    def call(item):
        kind, failed = item.get("type"), item.get("status") == "failed"
        label, limit = "ERROR:" if failed else "RESULT:", LONG_CLIP if failed else TOOL_CLIP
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
            args = as_json(item.get("arguments"))
            turns.add(f"TOOL {one_line(item.get('server'))}.{one_line(item.get('tool'))}:", args, TOOL_CLIP)
            turns.add(label, text_of((item.get("result") or {}).get("content")), limit)
        elif kind not in CODEX_QUIET:
            kept = {key: value for key, value in item.items() if key not in ("type", "id", "results")}
            limit = LONG_CLIP if kind == "CollabAgentToolCall" else TOOL_CLIP
            turns.add(f"TOOL {one_line(kind)}:", as_json(kept), limit)

    for record in codex_records(files):
        try:
            if record["type"] == "compacted":
                turns.mark("[context compacted here]")
                continue
            payload = record["payload"]
            found = codex_message(record)
            if found:
                message(record, found)
            elif record["type"] == "session_meta":
                turns.folder = payload.get("cwd") or turns.folder
                turns.branch = (payload.get("git") or {}).get("branch") or turns.branch
            elif payload.get("type") == "item_completed":
                call(payload["item"])
            elif payload.get("type") == "turn_aborted":
                turns.mark("[the turn was interrupted here]")
            elif payload.get("type") == "thread_name_updated":
                turns.title = payload.get("thread_name") or turns.title
        except BAD_SHAPE:
            turns.skipped += 1


def render(session, copies):
    """(the whole session in file order as text, the full text of each clip)."""
    path = copies[0][2]
    turns = Turns()
    try:
        read_claude(path, turns)
    except OSError as error:
        sys.exit(f"cannot read {path}: {error}")
    if not turns.messages and not turns.prompts:
        sys.exit(f"no message found in {path}: the transcript format may have changed")

    head = [
        f"Session: {session}",
        f"File: {display(path)}",
        *(
            f"Other copy, not read: {display(other)} ({size / 1048576:.1f} MB, {stamp(mtime)})"
            for size, mtime, other in copies[1:]
            if size != copies[0][0]
        ),
        *about(turns),
        "Not shown: thinking, injected context, the steps inside subagents.",
        (
            f"Clipped: tool output to {TOOL_CLIP} characters; reports, errors and"
            f" pasted text to {LONG_CLIP}; Edit and Write show only the path."
            " Each clipped piece names its --item number."
            " Common secret shapes are masked, and a mask can hit an ordinary name."
        ),
    ]
    if not turns.messages:
        head.append(
            "Warning: only queued prompts were parsed. If the session held more,"
            " the transcript format may have changed."
        )
    if turns.skipped:
        head.append(f"Records skipped because their shape is unknown: {turns.skipped}")
    return "\n".join(head) + "\n\n" + "\n\n".join(turns.body) + "\n", turns.items


def about(turns):
    """The header lines that `read` and `context` share."""
    return [
        f"Folder: {one_line(display(turns.folder))}",
        f"Branch: {one_line(turns.branch)}",
        f"Title: {one_line(turns.title)}",
        f"Prompts: {turns.prompts}",
        (
            "Format: a label starts a line, and each content line starts with '| ',"
            " so text inside content that looks like a label is only content."
        ),
    ]


LEFT_OUT = re.compile(r"\[(\d+) older turns are left out here")


def shortened(turn, room):
    """The head and the tail of a turn that has a mark on each content line."""
    half = max(0, room // 2 - 30)
    head, tail = turn[:half], turn[len(turn) - half:]
    return f"{head}\n| [... {len(turn) - 2 * half} characters clipped ...]\n" + (tail.partition("\n")[2] or f"| {tail}")


def newest(body, most=CONTEXT_CHARS):
    """The newest turns that fit in `most` characters, after the older prompts of the user that fit."""
    # Each turn also takes the empty line after it.
    if sum(len(turn) + 2 for turn in body) <= most:
        return body
    older_room = most * OLDER_CHARS // CONTEXT_CHARS
    start, room = len(body), most - older_room
    while start and len(body[start - 1]) + 2 <= room:
        start -= 1
        room -= len(body[start]) + 2
    # In a small room, one long turn could keep out all the others, and with them the end of the session.
    if start and room > most // 4:
        start -= 1
        body = [*body[:start], shortened(body[start], room), *body[start + 1:]]
    older, room = [], older_room
    for turn in reversed(body[:start]):
        if turn.startswith(("USER", "[context compacted")) and len(turn) + 2 <= room:
            older.append(turn)
            room -= len(turn) + 2
    # What an earlier cut left out counts too.
    gone = sum(int(cut[1]) if (cut := LEFT_OUT.match(turn)) else 1 for turn in body[:start]) - len(older)
    note = (
        f"[{gone} older turns are left out here. Above this line are only"
        " prompts of the user, and the newest turns are below it]"
    )
    return [*older[::-1], note, *body[start:]]


def claude_file(home, session, folder):
    """The transcript of a session in one account, else None.

    A worktree move can leave an older copy. Claude Code resumes the one of the
    current folder, whose name has only letters and digits.
    """
    if (home / "projects").is_symlink():
        return None
    found = [path for path in home.glob(f"projects/*/{session}.jsonl") if not path.parent.is_symlink()]
    here = re.sub(r"[^A-Za-z0-9]", "-", folder)
    return max(found, key=lambda path: (path.parent.name == here, path.lstat().st_mtime), default=None)


def context(account, session, check, folder):
    tool = account.partition("-")[0]
    try:
        homes = STATS["managed_homes"]().get(tool, {})
    except (OSError, subprocess.SubprocessError):
        sys.exit("Could not list Workbench accounts.")
    home = next((path for path, name in homes.items() if name == account), None)
    if home is None or not re.fullmatch(UUID, session):
        sys.exit("This session is not in a connected Claude Code or Codex account.")
    turns = Turns(whole=False)
    try:
        path = claude_file(home, session, folder) if tool == "claude" else None
        files = rollouts(home, session) if tool == "codex" else []
        replied, last = claude_state(path) if path else codex_state(files)
        if not replied:
            return NO_REPLY  # There is nothing to continue.
        if check:
            # Half of a character pair cannot be encoded by the caller.
            last = clipped(one_line(last), LAST_CHARS).encode("utf-8", "replace").decode()
            print(json.dumps({"last": last}))
            return 0
        if path:
            read_claude(path, turns)
        else:
            read_codex(files, turns)
    except (OSError, subprocess.SubprocessError):
        sys.exit("The transcript of this session cannot be read.")
    head = [
        f"Session: {session} in {'Claude Code' if tool == 'claude' else 'Codex'}",
        *about(turns),
        "Not shown: thinking, injected context, the steps inside subagents and what the user went back from."
        " If the user went back and wrote nothing since, a Claude Code transcript does not say so.",
        "Long output, reports and pasted text are clipped, and edits show only the path. Common secret shapes are masked.",
    ]
    if turns.skipped:
        head.append(f"Records skipped because their shape is unknown: {turns.skipped}")
    print("\n".join(head) + "\n\n" + "\n\n".join(newest(turns.body)))
    return 0


def clipped(line, most):
    return line if len(line) <= most else line[:most].rstrip() + "…"


def words(text):
    """What the user wrote, with no markup, or nothing for a command that is not a prompt."""
    text = text.lstrip()
    if text.startswith(LOCAL_COMMAND):
        return ""
    if text.startswith("<command-message>") and (command := COMMAND.search(text)):
        return f"{command[1]} {command[2] or ''}".strip()
    return PROMPT_TAG.sub(" ", text).strip()


def claude_state(path):
    """(if there is a reply, the last prompt of the user)"""
    replied, last = False, ""
    for record in load(path, READ_MARKS, skip_tool_results=True):
        try:
            replied = replied or record.get("type") == "assistant"
            arrived = queued(record)
            if arrived and arrived[0] == USER_QUEUED:
                last = words(arrived[1]) or last
            elif is_typed(record):
                last = words(user_text(record)) or last
        except BAD_SHAPE:
            continue
    return replied, last


def codex_state(files):
    """As claude_state(). Only the messages are parsed, so a large thread stays fast."""
    replied, last = False, ""
    for record in codex_records(files, CODEX_MESSAGES):
        try:
            role, text = (record["type"] != "compacted" and codex_message(record)) or ("", "")
        except BAD_SHAPE:
            continue
        replied = replied or role == "assistant"
        if role == "user":
            last = words(text) or last
    return replied, last


def split_parts(text):
    """Cut at line ends, so a part starts with a whole line.

    A line longer than a part is cut, and the rest keeps the gutter.
    """
    pieces = []
    for line in text.split("\n"):
        while len(line) > PART_CHARS:
            pieces.append(line[:PART_CHARS])
            line = "| " + line[PART_CHARS:]
        pieces.append(line)
    parts, current, size = [], [], 0
    for piece in pieces:
        if current and size + len(piece) + 1 > PART_CHARS:
            parts.append("\n".join(current))
            current, size = [], 0
        current.append(piece)
        size += len(piece) + 1
    parts.append("\n".join(current))
    return parts


def page(text, part, what):
    parts = split_parts(text)
    total = len(parts)
    if not 1 <= part <= total:
        sys.exit(f"part {part} does not exist: {what} has {total} parts")
    print(f"[part {part} of {total}]")
    print(parts[part - 1])
    print(f"[next: --part {part + 1}]" if part < total else "[last part]")
    return 0


def read(prefix, part, item):
    session, copies = locate(prefix)
    text, items = render(session, copies)
    if item is None:
        return page(text, part, "this session")
    if not 1 <= item <= len(items):
        sys.exit(f"item {item} does not exist: this session has {len(items)} items")
    return page(gutter(items[item - 1]), part, "this item")


def main():
    # A transcript can hold a lone surrogate, which cannot be encoded.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    find_cmd = commands.add_parser("find")
    find_cmd.add_argument("--skip", default=CURRENT, help="an ID to leave out in place of the current one")
    find_cmd.add_argument("words", nargs="*")
    read_cmd = commands.add_parser("read")
    read_cmd.add_argument("id")
    read_cmd.add_argument("--part", type=int, default=1)
    read_cmd.add_argument("--item", type=int, help="print one clipped piece, whole")
    context_cmd = commands.add_parser("context")
    context_cmd.add_argument("account")
    context_cmd.add_argument("id")
    context_cmd.add_argument("--check", action="store_true", help="only print the last prompt, or exit 4 if there is no reply to read")
    context_cmd.add_argument("--folder", default="", help="the folder whose copy of the session to prefer")
    args = parser.parse_args()
    if args.command == "context":
        return context(args.account, args.id, args.check, args.folder)
    if args.command == "find":
        return find(args.words, args.skip)
    if args.id == "current" and not CURRENT:
        sys.exit("the current session has no ID here: give the ID")
    return read(CURRENT if args.id == "current" else args.id, args.part, args.item)


if __name__ == "__main__":
    try:
        reader = ROOT / "bin/agent-stats.py"
        if os.path.realpath(reader) != str(reader) or not reader.is_file() or reader.stat().st_nlink != 1:
            sys.exit("Use the sharpen-prompt skill installed with Workbench.")
        STATS = runpy.run_path(str(reader))
    except OSError:
        sys.exit("Use the sharpen-prompt skill installed with Workbench.")
    sys.exit(main())
