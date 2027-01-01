"""The turns of a session as text for a model: masked, clipped, and with a mark on each content line."""

import json
import re

from .transcripts import display

TOOL_CLIP = 400
# What the user and the agents said, and why a call failed, is worth more than
# tool output.
LONG_CLIP = 4_000
TURN_CLIP = 20_000
# About 50,000 tokens, of which a part is for older prompts.
CONTEXT_CHARS = 200_000
OLDER_CHARS = 50_000
PASTED = re.compile(r"(<pasted_content[^>]*>)(.*?)(</pasted_content>)", re.DOTALL)
PROMPT_TAG = re.compile(r"</?(?:pasted_content|hc)\b[^>]*>")
# A command that only Claude Code handles, such as /copy, starts with its name. A skill starts with its message.
LOCAL_COMMAND = "<command-name>"
COMMAND = re.compile(r"<command-name>(.*?)</command-name>(?:.*?<command-args>(.*?)</command-args>)?", re.DOTALL)
LEFT_OUT = re.compile(r"\[(\d+) older turns are left out here")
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


def masked(text):
    """The text without the common shapes of a password or a key."""
    return SECRET.sub(MASKED, text)


def gutter(text):
    """Mark each content line, so text cannot forge a label."""
    return "\n".join(f"| {line}" for line in text.splitlines() or [""])


def one_line(text):
    """A value for a header or a label: masked, and with no line break."""
    return " ".join(masked(str(text)).split())


def as_json(value):
    """JSON with each string masked first: an escape such as \\n before a key would hide its shape."""

    def inner(part):
        if isinstance(part, str):
            return masked(part)
        if isinstance(part, dict):
            return {key: inner(value) for key, value in part.items()}
        return [inner(value) for value in part] if isinstance(part, list) else part

    return json.dumps(inner(value), ensure_ascii=False)


def words(text):
    """What the user wrote, with no markup, or nothing for a command that is not a prompt."""
    text = text.lstrip()
    if text.startswith(LOCAL_COMMAND):
        return ""
    if text.startswith("<command-message>") and (command := COMMAND.search(text)):
        return f"{command[1]} {command[2] or ''}".strip()
    return PROMPT_TAG.sub(" ", text).strip()


class Turns:
    def __init__(self, whole=True):
        self.body = []
        self.items = []
        self.prompts = self.messages = self.skipped = 0
        self.folder = self.branch = self.title = ""
        self.whole = whole  # Else no later call can read what a clip leaves out.

    def keep_item(self, text):
        """Only read --item of the skill can retrieve clipped text."""
        if not self.whole:
            return ""
        self.items.append(text)
        return f", whole text: --item {len(self.items)}"

    def clip(self, text, limit):
        """Keep the head and the tail: what ran, and how it ended."""
        if len(text) <= limit:
            return text
        half = limit // 2
        gone = len(text) - 2 * half
        return f"{text[:half]}\n[... {gone} characters clipped{self.keep_item(text)} ...]\n{text[-half:]}"

    def mark(self, text):
        self.body.append(text)

    def add(self, label, text, limit=0):
        limit = limit or (0 if self.whole else TURN_CLIP)
        text = masked(text)
        self.body.append(f"{label}\n{gutter(self.clip(text, limit) if limit else text)}")

    def add_prompt(self, label, text):
        self.prompts += 1
        self.add(label, PASTED.sub(lambda m: m[1] + self.clip(m[2], LONG_CLIP) + m[3], masked(text)))

    def add_path(self, name, path, args):
        """Add an edit with its path only."""
        self.add(f"TOOL {one_line(name)}:", f"{path}\n[body not shown{self.keep_item(masked(args))}]")

    def about(self):
        """The lines at the top."""
        return [f"Folder: {one_line(display(self.folder))}", f"Branch: {one_line(self.branch)}", f"Title: {one_line(self.title)}", f"Prompts: {self.prompts}",
                "Format: a label starts a line, and each content line starts with '| ', so text inside content that looks like a label is only content."]

    def doubts(self):
        return [f"Records skipped because their shape is unknown: {self.skipped}"] if self.skipped else []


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
    note = f"[{gone} older turns are left out here. Above this line are only prompts of the user, and the newest turns are below it]"
    return [*older[::-1], note, *body[start:]]
