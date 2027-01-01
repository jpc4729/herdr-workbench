"""Find sessions by what they say, their title and filters, together with the terminals that are open."""

import os
import re
import time
import zlib

from .fields import field, number
from .origins import turn_name

EXCERPT = 220  # characters
BEFORE = 8  # characters of an excerpt before the match
STATES = ("blocked", "running", "completed", "idle")
ASCII_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")


def limit(request):
    return min(100, max(1, number(request.get("limit"), 30)))


def search(db, request, live):
    terms = Filter(field(request, "q"))
    closed = request.get("closed")
    recent = isinstance(closed, dict)
    state = field(request, "state")
    counts = dict.fromkeys(("all", *STATES), 0)
    hits = _message_hits(db, terms)
    rows = []
    for key, row in _sessions(db, terms, live).items():
        if recent and number(closed.get(key), least=-1 << 63) is not None:
            row["closed"] = closed[key]
        if not terms.accepts(row):
            continue
        row["nameMatch"] = terms.matches_name(row["name"])
        if key in hits:
            row["count"], row["role"], row["at"], _ = hits[key]
        elif row["nameMatch"]:
            row.update(count=int(bool(terms.words)), role="name", at=0)
        else:
            continue
        counts["all"] += 1
        if row.get("state") in STATES:
            counts[row["state"]] += 1
        if state in ("", "all", row.get("state", "")):
            rows.append(row)

    order = field(request, "sort")
    rows.sort(key=lambda row: (_rank(row, order), -row["time"], row["key"]))
    # Another window can refresh the index between two pages, which moves the rows.
    revision = f"{zlib.crc32(repr(rows).encode()):08x}"
    start = number(request.get("offset"), 0)
    end = start + limit(request)
    page = rows[start:end]
    for row in page:
        if recent and not os.path.isdir(row["cwd"]):
            row["gone"] = True
        saved = db.execute("SELECT revision FROM sessions WHERE key=?", (row["key"],)).fetchone()
        if saved:
            row["sessionRevision"] = saved[0]
        if row["role"] == "name":
            row["excerpt"] = row["name"]
        else:
            _add_excerpt(db, row, hits[row["key"]][3], terms.words)
    return {"rows": page, "more": end < len(rows), "counts": counts, "revision": revision}


class Filter:
    """What the user typed. `words` is an expression of the word index of SQLite."""

    def __init__(self, text):
        self.role = self.tool = self.folder = self.status = ""
        self.since = 0
        self.names = set()  # The titles that match, once _sessions asked for them.
        self.words = expression([self._take_option(term) for term in split_terms(text)])

    def _take_option(self, term):
        """Set the option that a term is, and return what is left to search for."""
        name, colon, rest = term.partition(":")
        value = rest.strip('"')
        if not colon:
            return term
        if name == "tool":
            self.tool = value
        elif name == "repo":
            self.folder = value
        elif name == "is" and value in ("running", "saved"):
            self.status = value
        elif name == "after" and re.fullmatch(r"\+?[0-9]{1,10}d", value) and int(value[:-1]) < 1 << 32:
            self.since = time.time_ns() // 1_000_000 - int(value[:-1]) * 86_400_000
        elif name in ("you", "ai"):
            self.role = "user" if name == "you" else "assistant"
            return rest
        else:
            return term
        return ""

    def accepts(self, row):
        return ((not self.tool or self.tool == row["tool"])
                and _last_open(row) >= self.since
                and (self.status != "running" or row.get("state") == "running")
                and (self.status != "saved" or "terminal" not in row)
                and (not self.folder or self.folder in row["cwd"].lower() + "/"))

    def matches_name(self, name):
        return not self.role and (not self.words or name in self.names)


def expression(found):
    """The terms for the word index of SQLite, or an empty text if none has a letter or a digit."""
    expressions = []
    for term in found:
        # A letter can have its accents as characters of their own, such as in a file name of macOS.
        words = re.findall("(?:[^\\W_][\u0300-\u036f]*)+", term)
        if words:
            expressions.append(f'"{" ".join(words)}"' + ("" if term.startswith('"') else "*"))
    return " AND ".join(expressions)


def split_terms(text):
    """The terms in lower case. A quote keeps spaces in one term."""
    start = 0
    quoted = False
    for i, char in enumerate(text):
        if char == '"':
            quoted = not quoted
        if char.isspace() and not quoted:
            if start < i:
                yield text[start:i].lower()
            start = i + 1
    if start < len(text):
        yield text[start:].lower()


def _message_hits(db, terms):
    """By session: how many messages match, and the role, place and row ID of the one to show."""
    if not terms.words:
        if not terms.role:
            return {}
        return {key: (count, terms.role, at, rowid) for key, count, at, rowid in db.execute(
            "SELECT key, count(*), min(at), id FROM messages WHERE role=? GROUP BY key", (terms.role,))}
    # SQLite takes the other columns from the row with the minimum. It is the first prompt that matches, or the
    # first reply if none does, because prompts count from the smallest number.
    rows = db.execute("""
        SELECT key, count(*), role, at, id, min(CASE WHEN role='user' THEN :smallest + at ELSE at END)
        FROM docs JOIN messages ON id=docs.rowid
        WHERE docs MATCH :words AND (:role='' OR role=:role) GROUP BY key
    """, {"words": terms.words, "role": terms.role, "smallest": -1 << 63})
    return {key: (count, role, at, rowid) for key, count, role, at, rowid, _ in rows}


def _sessions(db, terms, live):
    if terms.words and not terms.role:
        terms.names.update(name for name, in db.execute(
            "SELECT name FROM titles WHERE titles MATCH ?", (terms.words,)))
        if live:
            # Only SQLite can compare a title as it compares the messages, such as without accents.
            db.execute("CREATE VIRTUAL TABLE temp.names USING fts5(name, columnsize=0)")
            db.executemany("INSERT INTO names VALUES(?)", [(field(pane, "name"),) for pane in live])
            terms.names.update(name for name, in db.execute(
                "SELECT name FROM names WHERE names MATCH ?", (terms.words,)))

    names = "key", "tool", "profile", "id", "cwd", "name", "time"
    rows = {row[0]: dict(zip(names, row)) for row in db.execute(f"SELECT {','.join(names)} FROM sessions")}
    for pane in live:
        terminal = field(pane, "terminal")
        if terminal:
            _add_terminal(rows, terms, terminal, pane)
    return rows


def _add_terminal(rows, terms, terminal, pane):
    """Join a terminal to the session that it shows, or give it a row of its own."""
    profile, sid, cwd, name = (field(pane, name) for name in ("profile", "id", "cwd", "name"))
    row = rows.get(f"{profile}:{sid}")
    # A second terminal on the same session keeps its own row too.
    if row and row["cwd"] == cwd and "terminal" not in row:
        row["savedTime"] = row["time"]
    else:
        key = f"live:{terminal}"
        row = rows.setdefault(key, {"key": key, "tool": field(pane, "tool"), "profile": profile, "id": sid,
                                    "cwd": cwd, "name": name, "time": 0})
    row["terminal"] = terminal
    if field(pane, "state"):
        row["state"] = pane["state"]
    row["time"] = max(row["time"], number(pane.get("time"), 0))
    # The name of the terminal must not hide that the saved title matches.
    if name and (terms.matches_name(name) or not terms.matches_name(row["name"])):
        row["name"] = name


def _last_open(row):
    # A session can go on elsewhere after its terminal closed.
    return max(row["time"], row.get("closed", row["time"]))


def _rank(row, order):
    if order == "name":
        return row["name"].translate(ASCII_LOWER)
    if order == "oldest":
        return row["time"]
    if order == "closed":
        return -_last_open(row)
    if order == "recent" or row["nameMatch"]:
        return 0
    return 1 if row["role"] == "user" else 2


def _add_excerpt(db, row, rowid, words):
    text, turn, row["anchor"] = db.execute(
        "SELECT text, turn, anchor FROM messages JOIN texts USING(id) WHERE id=?", (rowid,)).fetchone()
    row["turn"] = turn_name(turn, row["sessionRevision"], row["at"])
    if not words:
        shown = text[:EXCERPT]
    elif len(text.encode()) <= EXCERPT and "\n" not in text and "\r" not in text:
        shown = text
    else:
        row["byte"] = match(db, rowid, words, text, row["anchor"])
        shown, _ = excerpt(text, row["byte"], BEFORE)
    row["excerpt"] = " ".join(shown.split())


def excerpt(text, byte, before):
    """The text around a byte with at most so many characters before it, and the place of the byte in it."""
    place = len(text.encode()[:byte].decode())
    start = max(0, place - before)
    shown = ("…" if start else "") + text[start:start + EXCERPT + 1]
    if len(shown) > EXCERPT:
        shown = shown[:EXCERPT - 1] + "…"
    return shown, place - start + bool(start)


def match(db, rowid, words, text, anchor):
    """The byte where the first term matches. The text can differ from it in case, accents and punctuation."""
    marker = f"\x01{anchor}\x02"
    while marker in text:
        marker += "\x02"
    byte, = db.execute("""
        SELECT instr(CAST(highlight(docs, 0, :marker, '') AS BLOB), CAST(:marker AS BLOB)) - 1
        FROM docs WHERE docs MATCH :words AND rowid=:rowid
    """, {"words": words.partition(" AND ")[0], "rowid": rowid, "marker": marker}).fetchone()
    if byte < 0:
        raise ValueError("The match is gone")
    return byte
