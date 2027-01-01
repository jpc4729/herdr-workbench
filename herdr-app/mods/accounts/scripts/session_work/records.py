"""The records of a transcript, and what each one adds to a log."""

import re
from datetime import datetime

from search_index.fields import field, row

from . import claude, codex

TIME = re.compile(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?Z")
# The type of a record and of its payload, if they come before any other object or list. Most of the bytes of a
# transcript are copies of requests and results, and this is much faster than to parse them.
KIND = re.compile(rb'\{[^{\[]*?"type":"([^"]*)"(?:,"payload":\{[^{\[]*?"type":"([^"]*)")?')
KINDS = {
    "claude": (b"user", b"assistant", b"attachment", b"queue-operation"),
    "codex": (b"session_meta", b"event_msg", b"response_item"),
}
EVENTS = (b"item_completed", b"task_started", b"task_complete", b"turn_aborted",
          b"function_call", b"function_call_output", b"custom_tool_call", b"custom_tool_call_output")


def record_of(tool, line):
    """The record of a line, or {} if it is of a kind that says nothing of the work."""
    kind = KIND.match(line)
    if kind and (kind[1] not in KINDS[tool] or
                 kind[1] in (b"event_msg", b"response_item") and kind[2] and kind[2] not in EVENTS):
        return {}
    return row(line)


def add(log, tool, record, position):
    """Add one record, which starts at this byte of the transcript."""
    at = _time(record) or log["end"] or 0
    if at:
        log["start"] = log["start"] or at
        log["end"] = max(log["end"] or 0, at)
    (claude if tool == "claude" else codex).read(log, record, at, position)


def _time(record):
    found = TIME.fullmatch(field(record, "timestamp"))
    try:
        return found and (int(datetime.fromisoformat(found[1] + "+00:00").timestamp()) * 1000
                          + int(f"{found[2] or 0:0<3}"[:3]))
    except ValueError:
        return None
