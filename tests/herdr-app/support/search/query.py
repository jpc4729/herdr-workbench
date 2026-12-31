"""Search a single consistent snapshot of the saved sessions and any live panes."""

import os
import re
import sqlite3
import stat
import time

import tokens

EXCERPT = 220
LOWER_ASCII = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")


def field(row, key):
    value = row.get(key) if isinstance(row, dict) else None
    return value if isinstance(value, str) else ""


def unsigned(value, default=None):
    return value if type(value) is int and 0 <= value < 1 << 64 else default


def signed(value, default=None):
    return value if type(value) is int and -(1 << 63) <= value < 1 << 63 else default


def limit(request):
    return min(100, max(1, unsigned(request.get("limit"), 30)))


def offset(request):
    value = unsigned(request.get("offset"))
    return value if value is not None and value <= 1 << 63 else None


def removed(root, profile):
    folder = root + "/accounts/" + profile
    for path in (root + "/accounts", folder):
        try:
            info = os.lstat(path)
            if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o077:
                raise PermissionError
        except FileNotFoundError:
            return False
    for suffix in ("/.removed", "/.removing"):
        try:
            os.lstat(folder + suffix)
            return True
        except FileNotFoundError:
            pass
    return False


def current_insights(db):
    if not _table(db, "insight_state"):
        return False
    row = db.execute(
        "SELECT generation FROM insight_state WHERE version=3 AND NOT EXISTS "
        "(SELECT 1 FROM insight_changes)"
    ).fetchone()
    return row is not None and isinstance(row[0], str)


def search(db, request, live, cache):
    terms = Filter(field(request, "q"))
    closed = request.get("closed")
    recent = isinstance(closed, dict)
    state = field(request, "state")
    counts = {"all": 0, "blocked": 0, "running": 0, "completed": 0, "idle": 0}
    hits = _matches(db, terms)
    sessions = _sessions(db, terms, live)
    rows = []
    for key, row in sessions.items():
        if recent and signed(closed.get(key)) is not None:
            row["closed"] = closed[key]
        if not terms.accepts(row):
            continue
        row["nameMatch"] = terms.matches_name(row["name"])
        if key in hits:
            row["count"], row["role"], row["at"], _ = hits[key]
        elif row["nameMatch"]:
            row.update(count=int(bool(terms.fts)), role="name", at=0)
        else:
            continue
        counts["all"] += 1
        status = row.get("state", "")
        if status in ("blocked", "running", "completed", "idle"):
            counts[status] += 1
        if state in ("", "all", status):
            rows.append(row)

    order = field(request, "sort")
    rows.sort(key=lambda row: (_rank(row, order), -row["time"], row["key"]))
    summaries = not (terms.fts or terms.role or terms.tool or terms.repo or live)
    revision = tokens.revision(rows, summaries, cache)
    start = offset(request) or 0
    end = start + limit(request)
    page = rows[start:end]
    for row in page:
        if recent and not os.path.isdir(row["cwd"]):
            row["gone"] = True
        if row["role"] == "name":
            row["excerpt"] = row["name"]
        else:
            _excerpt(db, row, hits[row["key"]][3], terms.fts, cache)
    result = {"rows": page, "more": end < len(rows), "counts": counts, "revision": revision}
    try:
        if page and current_insights(db):
            _attach_turns(db, page)
    except sqlite3.Error:
        result["warnings"] = ["Prompt Insights is unavailable. Refresh the session index."]
    return result


def _table(db, name):
    return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone()


def _terms(text):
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


class Filter:
    def __init__(self, text):
        self.role = self.tool = self.repo = self.status = ""
        self.since = 0
        self.names = set()
        expressions = []
        for term in _terms(text):
            prefix, separator, tail = term.partition(":")
            if separator:
                value = tail.strip('"')
                if prefix == "tool":
                    self.tool = value
                    continue
                if prefix == "repo":
                    self.repo = value
                    continue
                if prefix == "is" and value in ("running", "saved"):
                    self.status = value
                    continue
                if prefix == "after" and re.fullmatch(r"\+?[0-9]{1,10}d", value):
                    days = int(value[:-1])
                    if days < 1 << 32:
                        self.since = time.time_ns() // 1_000_000 - days * 86_400_000
                        continue
                if prefix in ("you", "ai"):
                    self.role = "user" if prefix == "you" else "assistant"
                    term = tail
            words = re.findall(r"[^\W_]+", term)
            if words:
                suffix = "" if term.startswith('"') else "*"
                expressions.append('"' + " ".join(words) + '"' + suffix)
        self.fts = " AND ".join(expressions)

    def accepts(self, row):
        return (
            (not self.tool or self.tool == row["tool"])
            and _last_open(row) >= self.since
            and (self.status != "running" or row.get("state") == "running")
            and (self.status != "saved" or "terminal" not in row)
            and (not self.repo or self.repo in row["cwd"].lower() + "/")
        )

    def matches_name(self, name):
        return not self.role and (not self.fts or name in self.names)


def _matches(db, terms):
    if not terms.fts:
        if not terms.role:
            return {}
        return {
            key: (count, terms.role, at, rowid)
            for key, count, at, rowid in db.execute(
                "SELECT key,count(*),min(at),rowid FROM messages WHERE role=? GROUP BY key", (terms.role,)
            )
        }

    # SQLite takes the other columns from the row with the single minimum.
    # Map user ordinals to the negative half of the signed 64-bit range.
    # That selects the first prompt, or the first reply if no prompt matched.
    rows = db.execute("""
        SELECT key,count(*),role,at,m.rowid,
               min(CASE WHEN role='user' THEN :first + at ELSE at END)
        FROM docs JOIN messages m ON m.rowid=docs.rowid
        WHERE docs MATCH :fts AND (:role='' OR m.role=:role) GROUP BY key
    """, {"fts": terms.fts, "role": terms.role, "first": -(1 << 63)})
    return {key: (count, role, at, rowid) for key, count, role, at, rowid, _ in rows}


def _sessions(db, terms, live):
    # SQLite must apply the same FTS tokenizer to titles and bodies, including
    # the titles of live panes and old session indexes that lack a title index.
    if terms.fts and not terms.role:
        if not _table(db, "titles"):
            db.execute("CREATE VIRTUAL TABLE temp.titles USING fts5(name,columnsize=0)")
            db.execute("INSERT INTO titles(rowid,name) SELECT rowid,name FROM sessions")
        terms.names.update(name for name, in db.execute(
            "SELECT name FROM titles WHERE titles MATCH ?", (terms.fts,)
        ))
        if live:
            db.execute("CREATE VIRTUAL TABLE temp.names USING fts5(name,columnsize=0)")
            db.executemany("INSERT INTO names VALUES(?)", [(field(pane, "name"),) for pane in live])
            terms.names.update(name for name, in db.execute(
                "SELECT name FROM names WHERE names MATCH ?", (terms.fts,)
            ))

    saved = {}
    for key, tool, profile, sid, cwd, name, stamp in db.execute(
        "SELECT key,tool,profile,id,cwd,name,time FROM sessions"
    ):
        saved[key] = {"key": key, "tool": tool, "profile": profile, "id": sid, "cwd": cwd, "name": name, "time": stamp}
    for pane in live:
        terminal = field(pane, "terminal")
        if not terminal:
            continue
        profile, sid = field(pane, "profile"), field(pane, "id")
        cwd, name = field(pane, "cwd"), field(pane, "name")
        row = saved.get(profile + ":" + sid) if profile else None
        if row is None or row["cwd"] != cwd or "terminal" in row:
            key = "live:" + terminal
            row = saved.setdefault(key, {
                "key": key, "tool": field(pane, "tool"), "profile": profile, "id": sid, "cwd": cwd, "name": name, "time": 0
            })
        else:
            row["savedTime"] = row["time"]
        row["terminal"] = terminal
        if field(pane, "state"):
            row["state"] = pane["state"]
        row["time"] = max(row["time"], signed(pane.get("time"), 0))
        if name and (terms.matches_name(name) or not terms.matches_name(row["name"])):
            row["name"] = name
    return saved


def _last_open(row):
    return max(row["time"], row.get("closed", row["time"]))


def _rank(row, order):
    if order == "name":
        return row["name"].translate(LOWER_ASCII)
    if order == "oldest":
        return row["time"]
    if order == "closed":
        return -_last_open(row)
    if order == "recent" or row["nameMatch"]:
        return 0
    return 1 if row["role"] == "user" else 2


def _excerpt(db, row, rowid, fts, cache):
    role, text = db.execute("SELECT role,text FROM messages WHERE rowid=?", (rowid,)).fetchone()
    row["anchor"] = tokens.anchor(role, text, cache)
    raw = text.encode()
    if not fts:
        snippet = text[:EXCERPT]
    elif len(raw) <= EXCERPT and "\n" not in text and "\r" not in text:
        snippet = text
    else:
        # Anchor on the first term. FTS finds the UTF-8 byte offset even when
        # matching text differs in case, accents or punctuation.
        marker = "\x01" + row["anchor"] + "\x02"
        while marker in text:
            marker += "\x02"
        byte, = db.execute(
            "SELECT instr(CAST(highlight(docs,0,:marker,'') AS BLOB),CAST(:marker AS BLOB))-1 "
            "FROM docs WHERE docs MATCH :fts AND rowid=:rid",
            {"fts": fts.partition(" AND ")[0], "rid": rowid, "marker": marker}
        ).fetchone()
        if byte < 0:
            raise ValueError("missing search hit")
        row["byte"] = byte
        start = max(0, len(raw[:byte].decode()) - 8)
        snippet = ("…" if start else "") + text[start:start + EXCERPT + 1]
        if len(snippet) > EXCERPT:
            snippet = snippet[:EXCERPT - 1] + "…"
    row["excerpt"] = " ".join(snippet.split())


def _attach_turns(db, rows):
    for row in rows:
        at = row["at"] if row["role"] != "name" else None
        pair = db.execute(
            "SELECT revision,turn FROM insight_sessions s LEFT JOIN insight_turns t "
            "ON t.key=s.key AND t.at=? WHERE s.key=?", (at, row["key"])
        ).fetchone()
        if pair and (at is None or pair[1] is not None):
            row["sessionRevision"] = pair[0]
            if pair[1] is not None:
                row["turn"] = pair[1]
