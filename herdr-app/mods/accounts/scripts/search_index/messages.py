"""Which text of a session is a message.

A part is what one source says about a session. `parent` is the ID of the session that it was copied from, empty for
none and None if that is not known. Each turn has a role, the text, an ID, whether a better copy can stand beside it,
and whether the user queued it while the tool worked.
"""

import re

from .fields import field, is_text, mapping

UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
TEXT = ("text", "Text", "input_text", "output_text")
# What the tools and Workbench write as if the user had typed it.
INJECTED = (
    "# AGENTS.md instructions", "<environment_context", "<user_instructions>", "<system-reminder",
    "<system_instruction", "<codex_internal_context", "<task-notification", "<subagent_notification",
    "<local-command-", "<bash-stdout", "<bash-stderr", "<command-name>", "<user_shell_command",
    "<turn_aborted", "<skill>", "<hc ", "<hc>", "[Request interrupted by user",
    "This session is being continued from a previous conversation", "A previous model generated a summary",
    "Another language model started to solve this problem",
)
# The same in a response item of Codex, without the messages of hc, which have a sender.
CODEX_INJECTED = (*(start for start in INJECTED if not start.startswith("<hc")), "<image>", "<image name=", "</image>")


def new_part(sid="", cwd="", name=""):
    return {"id": sid, "cwd": cwd, "name": name, "fallback": "", "skip": False, "parent": "", "turns": [],
            "names": {}}


def is_worker(text):
    """Whether this starts the session of a worker of herd.py, also an old one. After a handoff the session is the user's.

    token_counts/prompts.py asks something else: whether herd.py wrote this one message.
    """
    return "Brief: " in text and any(
        line.startswith("Brief: ") and ". Report: " in line and ". Coordinator: t" in line
        and (". Mode: " in line or "<coordinator>" in text) for line in text.splitlines())


def is_injected(text):
    return text.lstrip().startswith(INJECTED)


def content(value, role):
    """The text of a message, without images, tool results and what the user did not type."""
    if isinstance(value, str):
        return _typed(value) if role == "user" else value
    texts = []
    for block in value if isinstance(value, list) else ():
        if mapping(block).get("type") not in TEXT or not isinstance(block.get("text"), str):
            continue
        text = field(block, "text")
        if role == "user":
            text = _typed(text)
            if is_injected(text) or _image_tag(text.strip()):
                continue
        texts.append(text)
    return "\n".join(texts)


def _typed(text):
    # Claude Code saves a slash command as tags. One without arguments, such as /clear, says nothing.
    if not text.lstrip().startswith(("<command-name>", "<command-message>")):
        return text
    name = re.search(r"<command-name>(.*?)</command-name>", text, re.DOTALL)
    arguments = re.search(r"<command-args>(.*?)</command-args>", text, re.DOTALL)
    if not name or not arguments or not arguments[1].strip():
        return ""
    return f"{name[1].strip()} {arguments[1].strip()}"


def _image_tag(text):
    return text in ("<image>", "</image>") or text.startswith("<image name=") and text.endswith(">")


def without_frame(text):
    """Without the one line end that a block has on each side of its text."""
    return re.sub(r"\A\r?\n|\r?\n\Z", "", text) if text.startswith(("\n", "\r\n")) else text


def push(part, role, text, turn_id="", *, mirror=False, queued=False):
    body = text.strip()
    if part["skip"] or not body or role == "user" and is_injected(body) or not is_text(text):
        return
    turns = part["turns"]
    if role == "user" and is_worker(body) and not any(turn[0] == "user" for turn in turns):
        part["skip"] = True
        turns.clear()
    else:
        turns.append([role, text, turn_id, mirror, queued])


def merged(parts):
    """The role, text and ID of each turn of the parts, once, and whether the parts agree on them and their order."""
    places = {}
    turns = []
    agree = True
    for part in parts:
        own = part["turns"]
        last = -1
        for i, (role, text, turn_id, mirror, _) in enumerate(own):
            # Codex writes a message as an event too, just before or after it. Their IDs can differ.
            if mirror and any(not other[3] and other[0] == role and other[1].strip() == text.strip()
                              for other in own[max(i - 1, 0):i + 2]):
                continue
            at = places.setdefault(turn_id, len(turns)) if turn_id else len(turns)
            if at == len(turns):
                turns.append((role, text, turn_id))
            agree = agree and last <= at and turns[at][:2] == (role, text)
            last = at
    return turns, agree
