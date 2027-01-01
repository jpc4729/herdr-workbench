"""The report file of a round."""

import re

from .run_files import digest, first_line
from .terminals import REPORT_CLIP

REPORT_TEXT_CLIP = 10_000
# A line of a report starts with a head of the role's report format.
REPORT_HEADS = {
    "worker": re.compile(r"(Done|Partly done|Blocked)\b|(Answer|Waiting):"),
    "reviewer": re.compile(r"(P1|P2|SUSPECT|FLOW|FIXED|OPEN|Blocked)\b|(NONE|VERDICT|Waiting):|[^|]+:[0-9]+\s+\|"),
}
# Markdown that can come before a head.
MARKUP = "#*_`>- "
# A Waiting report is not a result: work still runs.
WAITING = "Waiting:"


def text_lines(path):
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    return [line.strip() for line in text.splitlines() if line.strip()]


def review_excerpt(path):
    """Keep the first finding and the final verdict in the command result for Checks."""
    lines = text_lines(path)
    if not lines or reviewer_head(lines, True)[1] == WAITING:
        return ""
    if len(lines) == 1:
        return lines[0][:REPORT_CLIP]
    return lines[0][:REPORT_CLIP] + "\n" + lines[-1][:REPORT_CLIP]


def reviewer_head(lines, clean_end):
    """(the line to show, its head or None) of a reviewer's report.

    A reviewer often starts with a sentence or marks up its lines, so the first
    line with a head decides. After a clean end, any other text is a report too.
    """
    for line in lines:
        found = REPORT_HEADS["reviewer"].match(line.lstrip(MARKUP))
        if found:
            return line, found[0]
    if not lines:
        return None, None
    return lines[0], lines[0] if clean_end else None


def report_head(path, role, clean_end):
    """(the line to show, its head or None). A worker's head starts the first line."""
    if role == "reviewer":
        return reviewer_head(text_lines(path), clean_end)
    line = first_line(path)
    found = REPORT_HEADS["worker"].match(line or "")
    return line, found[0] if found else None


def report_text(path):
    """The text of a report for a row, and whether it is cut."""
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            text = file.read(REPORT_TEXT_CLIP + 1)
    except OSError:
        return {}
    clipped = len(text) > REPORT_TEXT_CLIP
    return {"report_text": text[:REPORT_TEXT_CLIP], "report_clipped": clipped}


def report_state(path, role, handled, clean_end):
    """What a report says, and what the coordinator owes for it. `clean_end`
    tells whether the worker's turn or terminal ended without an error."""
    line, head = report_head(path, role, clean_end)
    waiting = head == WAITING
    unhandled = head is not None and not waiting and handled.get(path.name) != digest(path)
    owes = None
    if unhandled:
        owes = "answer" if head == "Blocked" else "verify"
    return {
        "report": line[:REPORT_CLIP] if line else line,
        "report_path": str(path),
        "report_exists": path.is_file(),
        "report_ok": head is not None,
        "waiting": waiting,
        "unhandled": unhandled,
        "owes": owes,
    }
