"""Read one session, a page at a time.

A cursor names the first message of a page, or its last one with `reverse`, and a byte in a message that is larger
than a page. Byte 0 is the edge where the page begins.

A request with a revision is of Insights. It gets an answer only if the session and the message are still the same, and
its cursors work only in the same request.
"""

import json
import zlib

from .fields import field, number
from .origins import origin, turn_name
from .query import limit

PAGE_BYTES = 64 * 1024
# JSON can spell a byte with six, and Herdr gives a mod up to 8 MiB.
COPY_BYTES = 1024 * 1024
COPY_LIMIT = 8 * 1024 * 1024
MOVED = {"error": "The matching message changed. Search again."}
BEFORE = 128  # bytes of a long message before the match


def read(db, request):
    key = field(request, "key")
    cursor = request.get("cursor")
    cursor = cursor if isinstance(cursor, dict) else {}
    if ("sessionRevision" in request or request.get("turn") is not None or request.get("single") or request.get("copy")
            or "binding" in cursor):
        return _checked(db, request, key, cursor)
    if key.startswith("live:"):
        return {"messages": [], "more": False, "offset": 0}
    if not db.execute("SELECT 1 FROM sessions WHERE key=?", (key,)).fetchone():
        raise ValueError("No such session")
    at = number(request.get("at"), 0)
    anchor = request.get("anchor")
    if isinstance(anchor, str):
        if db.execute("SELECT anchor FROM messages WHERE key=? AND at=?", (key, at)).fetchone() != (anchor,):
            return MOVED
    return _page(db, request, key, at, cursor)


def _checked(db, request, key, cursor):
    revision = field(request, "sessionRevision")
    if not revision or key.startswith("live:"):
        return {"error": "Refresh saved sessions before opening Prompt Insights."}
    session = db.execute("SELECT messages, prompts, stale, ordered FROM sessions WHERE key=? AND revision=?",
                         (key, revision)).fetchone()
    if not session:
        return {"error": "The saved session changed. Open it again."}
    messages, prompts, stale, ordered = session
    if not _is_target(db, request, key, revision):
        return MOVED
    if not _is_position(request, cursor, prompts if request.get("prompts") is True else messages, messages):
        return {"error": "Invalid message position. Open the session again."}
    page = _page(db, request, key, request.get("at") or 0, cursor, revision)
    for edge in filter(None, (page["prev"], page.get("next"))):
        edge["binding"] = _binding(request, edge)
    return {**page, "key": key, "sessionRevision": revision, "messageCount": messages, "promptCount": prompts,
            "stale": bool(stale), "ordered": bool(ordered)}


def _is_position(request, cursor, count, messages):
    at, offset, byte, single = (request.get(name) for name in ("at", "offset", "byte", "single"))
    return ((offset is None or not single and number(offset, count + 1) < max(1, count))
            and (at is None or number(at, messages + 1) < max(1, messages))
            and (byte is None or number(byte) is not None)
            and (not request.get("copy") or single is True and request.get("role") == "user")
            and (not request.get("cursor") or cursor.get("binding") == _binding(request, cursor)))


def _binding(request, cursor):
    names = "key", "sessionRevision", "at", "turn", "role", "anchor", "prompts", "single", "copy", "limit"
    bound = [request.get(name) for name in names], [cursor.get(name) for name in ("offset", "byte", "reverse")]
    return f"{zlib.crc32(json.dumps(bound).encode()):08x}"


def _is_target(db, request, key, revision):
    """A session can open at any message, but a hit must still be the same one, also if its text is there twice."""
    turn, role, anchor, at = (request.get(name) for name in ("turn", "role", "anchor", "at"))
    if role in (None, "", "name"):
        return turn is None and anchor is None and not request.get("single")
    found = db.execute("SELECT role, anchor, turn FROM messages JOIN texts USING(id) WHERE key=? AND at=?",
                       (key, at)).fetchone()
    return (found is not None and found[:2] == (role, anchor) and turn_name(found[2], revision, at) == turn
            and (role == "user" or request.get("prompts") is not True))


def _page(db, request, key, at, cursor, revision=None):
    prompts = request.get("prompts") is True
    reverse = cursor.get("reverse") is True
    single = request.get("single") is True
    most = 1 if single else limit(request)
    page_bytes = COPY_BYTES if request.get("copy") else PAGE_BYTES
    asked = number(cursor.get("offset"), number(request.get("offset")))
    if asked is not None:
        target = asked
        start = max(0, asked - most + 1) if reverse else asked
    else:
        # Offsets count the messages that the page can show.
        target = at if not prompts else db.execute(
            "SELECT count(*) FROM messages WHERE key=? AND role='user' AND at<?", (key, at)).fetchone()[0]
        start = max(0, target - most + 1) if reverse else max(0, target - most // 2)

    # Look at the sizes first, and load only the texts that fit.
    sizes = db.execute(
        "SELECT at, length(CAST(text AS BLOB)) FROM messages JOIN texts USING(id) WHERE key=:key AND "
        + ("role='user' ORDER BY at LIMIT :count OFFSET :start" if prompts else "at>=:start ORDER BY at LIMIT :count"),
        {"key": key, "start": start, "count": most + 1}).fetchall()
    if not sizes:
        return {"messages": [], "offset": start, "more": False, "prev": _cursor(start - 1, 0, True) if start else None}
    first, last = _fitting([size for _, size in sizes], min(target - start, len(sizes) - 1), most, reverse, page_bytes)
    if request.get("copy") and sizes[first][1] > COPY_LIMIT:
        raise ValueError("Too large to copy")

    offset = start + first
    previous = _cursor(offset - 1, 0, True) if offset and not single else None
    following = _cursor(start + last + 1, 0, False) if last + 1 < len(sizes) and not single else None
    messages = []
    for index, role, text, anchor, turn in db.execute(
        "SELECT at, role, text, anchor, turn FROM messages JOIN texts USING(id) "
        "WHERE key=? AND at BETWEEN ? AND ? AND (?=0 OR role='user') ORDER BY at",
        (key, sizes[first][0], sizes[last][0], prompts)
    ):
        raw = text.encode()
        left, right = 0, len(raw)
        if len(raw) > page_bytes:
            byte = number(cursor.get("byte"), 0)
            if asked is None and index == at:
                byte = max(0, number(request.get("byte"), 0) - BEFORE)
            left, right = _fragment(raw, byte, reverse, page_bytes)
            if left:
                previous = _cursor(offset, left, True)
            if right < len(raw):
                following = _cursor(offset, right, False)
            text = raw[left:right].decode()
        message = {"at": index, "role": role, "text": text}
        if revision:
            message.update(turn=turn_name(turn, revision, index), origin=origin(db, key, turn, anchor), anchor=anchor,
                           start=left, end=right, total=len(raw))
        messages.append(message)
    return {"messages": messages, "offset": offset, "more": following is not None, "prev": previous, "next": following}


def _cursor(offset, byte, reverse):
    return {"offset": offset, "byte": byte, "reverse": reverse}


def _fitting(sizes, target, most, reverse, page_bytes):
    """The first and last message of the page around the target, earlier messages first."""
    first = last = target
    size = sizes[target]
    while first and size + sizes[first - 1] <= page_bytes:
        first -= 1
        size += sizes[first]
    while not reverse and last + 1 < min(most, len(sizes)) and size + sizes[last + 1] <= page_bytes:
        last += 1
        size += sizes[last]
    return first, last


def _fragment(raw, byte, reverse, page_bytes):
    """A page of one long message that cuts no character."""
    if byte >= len(raw):
        raise ValueError("Invalid place in the message")
    end = byte or len(raw)
    left, right = (max(0, end - page_bytes), end) if reverse else (byte, min(len(raw), byte + page_bytes))
    while left < len(raw) and raw[left] & 0xC0 == 0x80:
        left += 1
    while right < len(raw) and raw[right] & 0xC0 == 0x80:
        right -= 1
    return left, right
