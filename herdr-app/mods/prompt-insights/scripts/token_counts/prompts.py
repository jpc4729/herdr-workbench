"""Which text in a log a person wrote. The scans keep no text of a prompt."""

import hashlib
import os
import re

CORRECTION = re.compile(
    r"\b(wrong|revert|undo|not what i asked|you didn'?t|you didn’t|why did you|that is not)\b",
    re.IGNORECASE,
)
# A longer prompt is a brief, where words such as "wrong" describe the task.
CORRECTION_LENGTH = 600
INTERRUPTED = "[Request interrupted by user"
# Claude can repeat the paste id in the closing tag.
PREFIX = re.compile(
    r"(?:<hc\b[^>]*>.*?</hc>|"
    r"<(?P<tag>pasted_content(?:-[\w-]+)?)(?P<attrs>\s[^>]*)?>.*?</(?P=tag)(?P=attrs)?>)\s*",
    re.DOTALL,
)
# herd.py puts the role first and the task line last, with optional rules and context between.
# Older launches end at Mode. A handoff starts its settings directly after the brief.
WORKER_HEADER = re.compile(r"Workbench (?:worker|reviewer) task: [a-z0-9_-]+\.\n\n")
WORKER_TASK = re.compile(
    rf"(?P<tag><hc\b[^>]*>(?:.*\n)*)?{WORKER_HEADER.pattern}"
    r"(?:.*\n)*Brief: .+\. (?:Report: .+\. Coordinator: t[a-z0-9]+\. Mode: (?:quiet|send)\. ?|(?=Workbench depth: |Model: ))"
    r"(?:Workbench depth: \d+\. ?)?(?:Model: (?:template default|\S+)\. Effort: (?:template default|\S+)\.)?"
    r"(?: Owns: (?P<owns>/.*)\.)?(?(tag)</hc>)\s*"
)


def text_of(content, skipped=()):
    """The text of a user message without the parts that start with one of `skipped`, or None if it holds the result of a tool."""
    if isinstance(content, str):
        text = content.lstrip()
        return None if text.startswith(skipped) else text
    if not isinstance(content, list):
        return None
    # A prompt with an image or a skill counts by its text.
    blocks = [block for block in content if isinstance(block, dict)]
    if any(block.get("type") == "tool_result" for block in blocks):
        return None
    texts = (block.get("text") for block in blocks if block.get("type") in ("text", "input_text"))
    return "\n".join(text for text in texts if isinstance(text, str) and not text.lstrip().startswith(skipped)).lstrip()


def human_text(text):
    """The user's words after notices and pasted context, without Esc markers."""
    if not text:
        return None
    pos = 0
    while prefix := PREFIX.match(text, pos):
        pos = prefix.end()
    tail = text[pos:]
    return tail if tail and not tail.startswith(("<", INTERRUPTED)) else None


def digest(text):
    """Compares repeated records without keeping their text."""
    return hashlib.sha256(text.encode(errors="surrogatepass")).digest()


def is_correction(text):
    return len(text) <= CORRECTION_LENGTH and bool(CORRECTION.search(text))


def is_worker_task(text):
    """A worker gets one launch. A person can quote several in one prompt."""
    task = WORKER_TASK.fullmatch(text)
    if not task or len(WORKER_HEADER.findall(text)) != 1:
        return False
    if not task["owns"] or task["tag"]:
        return True
    # Owned paths are absolute. A comma in the user's sentence does not
    # start a new path. An untagged list has no explicit end marker.
    last = task["owns"].rsplit(", /", 1)[-1]
    head, period, tail = last.rpartition(". ")
    # Prefer the human prompt unless the period is part of a numbered
    # title or the next word completes a filename such as "Dr. Smith.md".
    if not period or os.path.basename(head).isdigit():
        return True
    return len(tail.split()) == 1 and bool(os.path.splitext(tail)[1])
