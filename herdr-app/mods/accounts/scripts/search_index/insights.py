"""The prompts of the user and the sessions with them, newest first, with their totals and filters."""

import json
import zlib
from itertools import islice

from .database import is_empty
from .fields import field, number
from .origins import origin, turn_name
from .pages import PAGE_BYTES
from .query import excerpt, expression, match, split_terms

VIEWS = ("prompts", "sessions")
ROWS = 30
BEFORE = 80  # characters of an excerpt before the match
CURSOR_BYTES = 256
UPGRADE = {"code": "upgrade", "error": "Refresh the saved history to use Prompt Insights."}
INVALID = {"code": "invalid", "error": "Invalid Prompt Insights request."}
CHANGED = {"code": "changed", "error": "Saved history changed. Reload the list."}
OVERSIZED = {"code": "oversized", "error": "This item is too large to display."}


def insights(db, request):
    if is_empty(db):
        return UPGRADE
    scope = {name: request.get(name) for name in ("view", "q", "tool", "projects", "from", "to", "limit")}
    cursor = request.get("cursor")
    if not _is_valid(scope) or cursor is not None and cursor != _cursor(scope, cursor):
        return INVALID
    words = expression(split_terms(field(scope, "q")))
    matches = _matches(db, words) if words else {}
    rows = [] if field(scope, "q").strip() and not words else _sessions(db, scope, matches if words else None)
    # Only what is in the list can change it.
    revision = f"{zlib.crc32(repr(rows).encode()):08x}"
    if any(known not in (None, revision) for known in (request.get("revision"), cursor and cursor["revision"])):
        return CHANGED
    offset = cursor["offset"] if cursor else 0

    reply = _totals(rows)
    prompts = scope["view"] == "prompts"
    total = reply["counts"]["prompts" if prompts else "sessions"]
    reply.update(revision=revision, rows=[], next=None)
    room = PAGE_BYTES - CURSOR_BYTES - _size(reply)
    for row, index in islice(_places(rows, prompts, offset), min(ROWS, max(1, number(scope["limit"], ROWS)))):
        if prompts or words:
            _add_prompt(db, row, index, words, matches)
        room -= _size(row) + 1
        if room < 0:
            break
        reply["rows"].append(row)
    end = offset + len(reply["rows"])
    if end < total:
        if end == offset:
            return OVERSIZED
        reply["next"] = _cursor(scope, {"revision": revision, "offset": end})
    return reply


def _is_valid(scope):
    folders, start, end = scope["projects"], scope["from"], scope["to"]
    return (scope["view"] in VIEWS
            and all(isinstance(scope[name], (str, type(None))) for name in ("q", "tool"))
            and (folders is None or isinstance(folders, list) and all(isinstance(path, str) for path in folders))
            and all(value is None or type(value) is int for value in (start, end, scope["limit"]))
            and (start is None or end is None or start < end))


def _cursor(scope, cursor):
    """The cursor with the mark of the request that it is for, or None if it cannot be one."""
    revision, offset = field(cursor, "revision"), number(cursor.get("offset"), 0) if isinstance(cursor, dict) else 0
    if not revision or not offset:
        return None
    mark = zlib.crc32(json.dumps([scope, revision, offset]).encode())
    return {"revision": revision, "offset": offset, "scope": f"{mark:08x}"}


def _matches(db, words):
    """The row IDs of the prompts that match, by session and in their order."""
    found = {}
    for key, _, rowid in sorted(db.execute(
        "SELECT key, at, id FROM docs JOIN messages ON id=docs.rowid WHERE docs MATCH ? AND role='user'", (words,)
    )):
        found.setdefault(key, []).append(rowid)
    return found


def _sessions(db, scope, matches):
    """The sessions that the filters let through. `matches` is None without a search."""
    tool, start, end = scope["tool"], scope["from"], scope["to"]
    folders = scope["projects"] or None
    names = ("key", "tool", "cwd", "profile", "id", "name", "time", "sessionRevision", "prompts", "messages", "stale",
             "ordered")
    rows = []
    for values in db.execute("SELECT key, tool, cwd, profile, id, name, time, revision, prompts, messages, stale, "
                             "ordered FROM sessions ORDER BY time=0, time DESC, key"):
        row = dict(zip(names, values))
        time = row["time"]
        if (tool and row["tool"] != tool or folders and row["cwd"] not in folders
                or matches is not None and row["key"] not in matches
                or (start is not None or end is not None) and not time
                or start is not None and time < start or end is not None and time >= end):
            continue
        row["matched"] = row["prompts"] if matches is None else len(matches[row["key"]])
        row["stale"], row["ordered"] = bool(row["stale"]), bool(row["ordered"])
        rows.append(row)
    return rows


def _totals(rows):
    tools = {}
    for row in rows:
        counts = tools.setdefault(row["tool"], {"prompts": 0, "sessions": 0})
        counts["prompts"] += row["matched"]
        counts["sessions"] += 1
    coverage = {
        "stale": sum(row["stale"] for row in rows),
        "unordered": sum(not row["ordered"] for row in rows),
        "withoutReplies": sum(0 < row["prompts"] == row["messages"] for row in rows),
        "titleOnly": sum(not row["messages"] for row in rows),
    }
    return {
        "counts": {"prompts": sum(row["matched"] for row in rows), "sessions": len(rows),
                   "projects": len({row["cwd"] for row in rows} - {""})},
        "tools": tools, "coverage": coverage, "warnings": [name for name, count in coverage.items() if count],
    }


def _places(rows, prompts, offset):
    """From this place in the list on: each session, or each of its prompts, with the number of the prompt in it."""
    for row in rows:
        size = row["matched"] if prompts else 1
        for index in range(offset, size):
            yield dict(row), index
        offset = max(0, offset - size)


def _add_prompt(db, row, index, words, ids):
    """The prompt with this number in the session. `ids` keeps the row IDs of the session for the next one."""
    key = row["key"]
    if key not in ids:
        ids[key] = [rowid for rowid, in db.execute(
            "SELECT id FROM messages WHERE key=? AND role='user' ORDER BY at", (key,))]
    rowid = ids[key][index]
    at, anchor, turn, text = db.execute(
        "SELECT at, anchor, turn, text FROM messages JOIN texts USING(id) WHERE id=?", (rowid,)).fetchone()
    byte = match(db, rowid, words, text, anchor) if words else 0
    shown, place = excerpt(text, byte, BEFORE)
    row.update(role="user", turn=turn_name(turn, row["sessionRevision"], at), origin=origin(db, key, turn, anchor),
               at=at, anchor=anchor, byte=byte, excerpt=shown, excerptAt=place)


def _size(value):
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode())
