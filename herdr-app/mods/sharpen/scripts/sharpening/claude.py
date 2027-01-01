"""The transcripts of Claude Code. Their format is internal to it, so a record of an unknown shape is skipped and counted."""

import re

from search_index.files import lines

from .transcripts import BAD_SHAPE, record, saved, text_of
from .turns import LONG_CLIP, TOOL_CLIP, as_json, one_line, words

LONG_TOOLS = {"Agent", "Task", "SendMessage", "AskUserQuestion", "ExitPlanMode"}
PATH_ONLY = {"Read", "Edit", "Write"}
USER_QUEUED = "USER (queued):"
NOTICE = "NOTICE:"
NOTICE_TEXT = ("<task-notification", "<local-command-", "<bash-stdout", "<bash-stderr", "[Request interrupted by user")
# Queued text shorter than this can match a user record by chance.
MIN_REPEAT = 20
# Checked on the raw line, so the large records are never parsed.
FIND_MARKS = (b'"type":"user"', b'"queued_command"', b'"type":"ai-title"', b'"type":"custom-title"')
READ_MARKS = (*FIND_MARKS, b'"type":"assistant"', b'"compact_boundary"')
TOOL_RESULT_MARK = b'"tool_use_id":'


def files(home, session, folder):
    """The transcript of a session in one account, or none.

    A worktree move can leave an older copy. Claude Code resumes the one of the
    current folder, whose name has only letters and digits.
    """
    here = re.sub(r"[^A-Za-z0-9]", "-", folder)
    found = [(path.parent.name == here, info.st_mtime, path) for path, info in saved(home, 1, "projects") if path.name == f"{session}.jsonl"]
    return [max(found)[2]] if found else []


def load(path, marks, skip_tool_results=False):
    """Yield each parsed record whose raw line holds one of the marks."""
    with lines(str(path)) as raw:
        for line in raw:
            if any(mark in line for mark in marks) and not (skip_tool_results and TOOL_RESULT_MARK in line):
                row = record(line.decode("utf-8", "replace"))
                if row is not None and not row.get("isSidechain"):
                    yield row


def state(paths):
    """If there is a reply, and the last prompt of the user."""
    replied, last = False, ""
    for path in paths:
        for row in load(path, READ_MARKS, skip_tool_results=True):
            replied = replied or row.get("type") == "assistant"
            last = words(prompt(row)) or last
    return replied, last


def blocks(row):
    message = row.get("message")
    content = message.get("content") if isinstance(message, dict) else None
    if isinstance(content, str):
        return [{"type": "text", "text": content}]
    return [block for block in content if isinstance(block, dict)] if isinstance(content, list) else []


def user_text(row):
    return text_of([block for block in blocks(row) if block.get("type") == "text"])


def is_conversation(row):
    """Whether a user record holds a message, not injected context."""
    return row.get("type") == "user" and not row.get("isMeta") and not row.get("isCompactSummary")


def is_typed(row):
    """Whether a user record holds a prompt that a person wrote."""
    text = user_text(row).lstrip() if is_conversation(row) else ""
    return bool(text) and not text.startswith(NOTICE_TEXT)


def queued(row):
    """The label and the text of a message that arrived while the agent was busy, else two empty texts.

    A prompt or an agent's final report may exist only in this record.
    """
    attachment = row.get("attachment")
    if row.get("type") != "attachment" or not isinstance(attachment, dict) or attachment.get("type") != "queued_command":
        return "", ""
    from_user = attachment.get("commandMode") == "prompt" and not attachment.get("isMeta")
    return USER_QUEUED if from_user else NOTICE, text_of(attachment.get("prompt"))


def prompt(row):
    """What the user typed in this record, or nothing."""
    if is_typed(row):
        return user_text(row)
    label, text = queued(row)
    return text if label == USER_QUEUED else ""


def repeats(text, later):
    """Whether a later user record holds this queued text.

    A queued prompt reaches its user record after the queue, so an earlier
    match is a new prompt with the same words.
    """
    text = text.strip()
    return len(text) >= MIN_REPEAT and any(text[:200] in other for other in later)


def rewinds(rows, cancelled=False):
    """{start index: end index} of each branch that the user went back from.

    With `cancelled`, also of each prompt that the user took back before a reply.

    Two typed prompts with one parent, with a reply between them, are a rewind.
    Tool results also share parents, so only typed prompts count. The first
    prompt has a null parent, and so has its replacement after a rewind to it.
    """
    latest, spans = {}, {}
    replies = 0
    for index, row in enumerate(rows):
        if row.get("type") == "assistant":
            replies += 1
        elif is_typed(row) and isinstance(row.get("parentUuid", 0), (str, type(None))):
            parent = row["parentUuid"]
            if parent in latest and (cancelled or latest[parent][1] < replies):
                spans[latest[parent][0]] = index
            latest[parent] = index, replies
    return spans


def note_title(row, titles):
    for kind, field in (("custom-title", "customTitle"), ("ai-title", "aiTitle")):
        if row.get("type") == kind and isinstance(row.get(field), str):
            titles[kind] = row[field]


def title_from(titles):
    return titles.get("custom-title") or titles.get("ai-title") or ""


def read(paths, turns):
    """Add the turns in the order of the file."""
    rows = [row for path in paths for row in load(path, READ_MARKS)]
    if not turns.whole:
        # The user discarded these, and a cut could lose the marks around them.
        gone = {at for start, end in rewinds(rows, cancelled=True).items() for at in range(start, end)}
        rows = [row for at, row in enumerate(rows) if at not in gone]
    typed = [(at, user_text(row)) for at, row in enumerate(rows) if is_conversation(row)]
    rewound = rewinds(rows)
    ends = set(rewound.values())
    names, titles = {}, {}
    for at, row in enumerate(rows):
        if at in ends:
            turns.mark("[end of the rewound branch]")
        if at in rewound:
            turns.mark("[rewound branch: the user went back and discarded everything from here to the end mark]")
        try:
            note_title(row, titles)
            kind = row.get("type")
            if kind == "system" and row.get("subtype") == "compact_boundary":
                turns.mark("[context compacted here]")
            elif kind == "attachment":
                label, text = queued(row)
                if text and not repeats(text, (other for place, other in typed if place > at)):
                    if label == USER_QUEUED:
                        turns.add_prompt(label, text)
                    else:
                        turns.add(label, text, LONG_CLIP)
            elif is_conversation(row):
                add_message(turns, row, names)
            elif kind == "assistant":
                add_reply(turns, row, names)
        except BAD_SHAPE:
            turns.skipped += 1
    turns.title = title_from(titles)


def add_message(turns, row, names):
    """A message of the user, or the results of the calls before it. `names` has the tool of each call."""
    turns.messages += 1
    turns.folder = row.get("cwd") or turns.folder
    turns.branch = row.get("gitBranch") or turns.branch
    for block in blocks(row):
        kind, text = block.get("type"), block.get("text") or ""
        if kind == "text" and text.lstrip().startswith(NOTICE_TEXT):
            turns.add(NOTICE, text, LONG_CLIP)
        elif kind == "text" and text:
            turns.add_prompt("USER:", text)
        elif kind == "image":
            turns.add("USER:", "[image]")
        elif kind == "tool_result":
            failed = block.get("is_error")
            long = failed or names.get(block.get("tool_use_id")) in LONG_TOOLS
            turns.add("ERROR:" if failed else "RESULT:", text_of(block.get("content")), LONG_CLIP if long else TOOL_CLIP)


def add_reply(turns, row, names):
    turns.messages += 1
    for block in blocks(row):
        if block.get("type") == "text" and block.get("text"):
            turns.add("ASSISTANT:", block["text"])
        elif block.get("type") == "tool_use":
            name, args = block.get("name") or "?", block.get("input") or {}
            names[block.get("id")] = name
            if name == "Read" and "file_path" in args:
                turns.add("TOOL Read:", args["file_path"])
            elif name in PATH_ONLY and "file_path" in args:
                turns.add_path(name, args["file_path"], as_json(args))
            elif name == "Bash" and "command" in args:
                turns.add("TOOL Bash:", args["command"], TOOL_CLIP)
            else:
                turns.add(f"TOOL {one_line(name)}:", as_json(args), LONG_CLIP if name in LONG_TOOLS else TOOL_CLIP)
