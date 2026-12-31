"""Refresh the independent test index from a verified account manifest."""

import json
import os
import re
import sqlite3

import sources
from query import removed

VERSION = 2
REBUILD_ON_DELETE = sqlite3.sqlite_version_info == (3, 45, 1)
SCHEMA = (
    "CREATE TABLE profiles(profile TEXT PRIMARY KEY, root TEXT, hidden INTEGER)",
    # Compare only metadata on a warm scan. Large transcripts never share these pages.
    """CREATE TABLE inputs(profile TEXT, path TEXT, dev INTEGER, ino INTEGER, mtime INTEGER,
       ctime INTEGER, size INTEGER, PRIMARY KEY(profile,path)) WITHOUT ROWID""",
    """CREATE TABLE parts(profile TEXT, source TEXT, key TEXT, time INTEGER, pos INTEGER,
       digest BLOB, data BLOB, PRIMARY KEY(profile,source))""",
    "CREATE INDEX split ON parts(key)",
    """CREATE TABLE sessions(key TEXT PRIMARY KEY, tool TEXT, profile TEXT, id TEXT, cwd TEXT,
       name TEXT, time INTEGER, path TEXT)""",
    "CREATE TABLE messages(key TEXT, at INTEGER, role TEXT, text TEXT, UNIQUE(key,at))",
    "CREATE VIRTUAL TABLE docs USING fts5(text,content=messages,prefix='2 3')",
    "CREATE VIRTUAL TABLE titles USING fts5(name,content=sessions,prefix='2 3',columnsize=0)",
    "INSERT INTO docs(docs,rank) VALUES('secure-delete',1)",
    "INSERT INTO titles(titles,rank) VALUES('secure-delete',1)",
)


def refresh(db, accounts, root):
    """Publish a complete scan atomically. Readers keep their previous WAL snapshot."""
    prepare(db)
    warnings = set()
    with db:
        db.execute("BEGIN IMMEDIATE")
        before = db.total_changes
        profiles = {p: (config, hidden) for p, config, hidden in db.execute("SELECT * FROM profiles")}
        for profile in profiles.keys() | accounts.keys():
            if not re.fullmatch(r"(claude|codex|agy|grok)-[a-z0-9_-]+", profile):
                raise ValueError("Invalid profile")
            prior, hidden = profiles.get(profile, (None, False))
            config = os.fspath(accounts[profile]) if profile in accounts else None
            if removed(root, profile):
                if prior and not hidden:
                    hide(db, profile)
                    if profile.startswith("grok-"):
                        db.execute("UPDATE parts SET digest=randomblob(16) WHERE profile=?", (profile,))
                    db.execute("UPDATE profiles SET hidden=1 WHERE profile=?", (profile,))
                continue
            if prior and prior != config:
                hide(db, profile)
                for table in ("parts", "inputs", "profiles"):
                    db.execute(f"DELETE FROM {table} WHERE profile=?", (profile,))
                prior, hidden = None, False
            if not config:
                continue
            tool = profile.partition("-")[0]
            saved = db.total_changes
            db.execute("SAVEPOINT account")
            try:
                scan(db, profile, tool, config, prior, hidden, warnings)
            except OSError:
                # A transient error is not proof of deletion. Retry from the last good scan.
                db.execute("ROLLBACK TO account")
                before += db.total_changes - saved
                warnings.add(f"Could not read all {profile} sessions.")
            db.execute("RELEASE account")
        changed = db.total_changes != before
        if changed:
            finish(db)
    return {"changed": changed, "more": False, "warnings": sorted(warnings)}


def finish(db):
    # On SQLite 3.45.1 a secure FTS5 deletion can leave invalid postings
    # even when row IDs are never reused. Rebuild only affected tables,
    # once per transaction. New rows and plain appends need no repair.
    if REBUILD_ON_DELETE:
        erased = {row[0] for row in db.execute("SELECT name FROM erased")}
        for table in ("docs", "titles"):
            if table in erased:
                db.execute(f"INSERT INTO {table}({table}) VALUES('rebuild')")
        db.execute("DELETE FROM erased")


def prepare(db):
    version = db.execute("PRAGMA user_version").fetchone()[0]
    if version != VERSION and (version or db.execute("SELECT 1 FROM sqlite_master").fetchone()):
        raise ValueError("Incompatible search index")
    db.execute("PRAGMA journal_mode=WAL")
    db.execute("PRAGMA synchronous=NORMAL")
    db.execute("PRAGMA secure_delete=ON")
    db.execute("PRAGMA trusted_schema=OFF")
    db.execute("PRAGMA temp_store=MEMORY")
    if REBUILD_ON_DELETE:
        db.execute("CREATE TEMP TABLE IF NOT EXISTS erased(name TEXT PRIMARY KEY)")
    if not version:
        # Publish an empty schema before starting a potentially long first scan.
        with db:
            db.execute("BEGIN IMMEDIATE")
            if not db.execute("PRAGMA user_version").fetchone()[0]:
                for statement in SCHEMA:
                    db.execute(statement)
                db.execute(f"PRAGMA user_version={VERSION}")


def input_marks(db, profile):
    return {path: mark for path, *mark in db.execute(
        "SELECT path,dev,ino,mtime,ctime,size FROM inputs WHERE profile=?", (profile,))}


def scan(db, profile, tool, root, prior, hidden, warnings):
    current, unread = sources.inventory(root, tool)
    if tool == "grok" and any(path.endswith("/meta.json") for path in current):
        warnings.add("Grok export is unavailable. Showing cached history, prompts and names.")
    previous = input_marks(db, profile)
    if unread:
        if hidden:
            raise OSError("Incomplete reconnect")
        warnings.add(f"Could not read all {profile} sessions.")
        missing = set(unread)
        folders = tuple(path for path in unread if path.endswith("/"))
        for path, mark in previous.items():
            if path in missing or path.startswith(folders):
                current.setdefault(path, mark)
    if prior and not hidden and current == previous:
        return
    gone = previous.keys() - current.keys()
    changed = [path for path, mark in current.items() if previous.get(path) != mark]
    dirty = set()
    if tool in ("claude", "codex"):
        for path in gone:
            remove(db, profile, path, dirty)
        parsed = []
        for path in changed:
            names = path == root + "/session_index.jsonl"
            try:
                part, pos, digest = parse(db, profile, path, tool, current[path], names)
            except OSError:
                if hidden:
                    raise
                warnings.add(f"A {profile} transcript could not be read.")
                continue
            parsed.append(path)
            key = profile if names else ""
            if not names and sources.uid(part["id"]):
                key = profile + ":" + part["id"]
            store(db, profile, path, key, current[path][2] // 1_000_000, part, dirty, pos, digest)
        changed = parsed
    elif changed or gone:
        # These providers join a shared project log or summary with per-session files.
        old = {row[0] for row in db.execute("SELECT source FROM parts WHERE profile=?", (profile,))}
        for part, timestamp in sources.sessions(tool, root, current):
            key = profile + ":" + part["id"]
            if (tool == "grok" and key in old
                    and f"{root}/agent-host/sessions/{part['id']}/meta.json" in current):
                from exports import restore

                restore(db, key, part)
            old.discard(key)
            store(db, profile, key, key, timestamp, part, dirty)
        for key in old:
            remove(db, profile, key, dirty)
    db.executemany("DELETE FROM inputs WHERE profile=? AND path=?", ((profile, p) for p in gone))
    db.executemany("INSERT OR REPLACE INTO inputs VALUES(?,?,?,?,?,?,?)",
                   ((profile, path, *current[path]) for path in changed))
    if not prior or hidden:
        db.execute("INSERT OR REPLACE INTO profiles VALUES(?,?,0)", (profile, root))
    if hidden or profile in dirty:
        dirty.update(key for key, in db.execute("SELECT key FROM parts WHERE profile=?", (profile,)))
    if dirty:
        row = db.execute("SELECT data FROM parts WHERE key=?", (profile,)).fetchone()
        names = json.loads(row[0])["names"] if row else {}
        for key in dirty:
            if ":" in key:
                rebuild(db, key, names)


def parse(db, profile, path, tool, mark, names):
    import hashlib

    part = sources.blank(os.path.basename(path)[:-6] if tool == "claude" else "")
    size = mark[-1]
    digest = hashlib.sha256()
    with sources.open_file(path, mark) as log:
        prior = db.execute("SELECT pos,digest FROM parts WHERE profile=? AND source=?",
                           (profile, path)).fetchone()
        if prior and 0 < prior[0] < size:
            # A middle edit followed by an append can leave both ends unchanged.
            # Validate every byte of the old prefix before reusing its parsed turns.
            remaining = prior[0]
            buffer = memoryview(bytearray(min(remaining, 1024 * 1024)))
            while remaining:
                count = log.readinto(buffer[:remaining])
                if not count:
                    raise OSError("Log changed during refresh")
                digest.update(buffer[:count])
                remaining -= count
            if digest.digest() == prior[1]:
                row = db.execute("SELECT data FROM parts WHERE profile=? AND source=?",
                                 (profile, path)).fetchone()
                part = json.loads(row[0])
            else:
                log.seek(0)
                digest = hashlib.sha256()
        pos = log.tell()
        while not part["skip"] and pos < size:
            line = log.readline(size - pos)
            if not line:
                raise OSError("Log changed during refresh")
            digest.update(line)
            sources.record(part, line, tool, names)
            # The next write can change an unterminated record.
            if not line.endswith(b"\n"):
                pos = 0
                break
            pos += len(line)
    if part["skip"]:
        part = dict(sources.blank(part["id"]), skip=True)
        pos = 0
    return part, pos, digest.digest()


def store(db, profile, source, key, timestamp, part, dirty, pos=0, digest=b""):
    row = db.execute("SELECT key FROM parts WHERE profile=? AND source=?", (profile, source)).fetchone()
    if row:
        dirty.add(row[0])
    dirty.add(key)
    # Grok has no append digest. A write revision prevents a late export replacing a newer one.
    if profile.startswith("grok-"):
        digest = os.urandom(16)
    data = json.dumps(part, ensure_ascii=False, separators=(",", ":")).encode()
    db.execute("INSERT OR REPLACE INTO parts VALUES(?,?,?,?,?,?,?)",
               (profile, source, key, timestamp, pos, digest, data))


def remove(db, profile, source, dirty):
    dirty.update(key for key, in db.execute("SELECT key FROM parts WHERE profile=? AND source=?",
                                          (profile, source)))
    db.execute("DELETE FROM parts WHERE profile=? AND source=?", (profile, source))


def hide(db, profile):
    for key, in db.execute("SELECT key FROM sessions WHERE profile=?", (profile,)).fetchall():
        replace(db, key, None, [])


def rebuild(db, key, names):
    profile, _, sid = key.partition(":")
    tool = profile.partition("-")[0]
    parts = [(path, time, json.loads(data)) for path, time, data in db.execute(
        "SELECT source,time,data FROM parts WHERE key=? ORDER BY source", (key,))]
    turns = list(sources.merged(parts))
    first = next((text for role, text in turns if role == "user"), "")
    if (not parts or any(p["skip"] for _, _, p in parts)
            or not first and tool in ("claude", "codex")):
        replace(db, key, None, [])
        return
    path, timestamp, part = max(parts, key=lambda item: (item[1], item[0]))
    titles = [names.get(sid, "")] + [p["name"] for _, _, p in reversed(parts)]
    title = next((v for v in titles if v.strip()), part["fallback"] or first or tool)
    title = " ".join(title.strip()[:160].split())
    replace(db, key, (key, tool, profile, sid, part["cwd"], title, timestamp, path), turns)


def replace(db, key, session, turns):
    # Preserve row IDs and FTS postings for the unchanged prefix and title.
    old = db.execute("SELECT rowid,name FROM sessions WHERE key=?", (key,)).fetchone()
    if old and (not session or old[1] != session[5]):
        db.execute("INSERT INTO titles(titles,rowid,name) VALUES('delete',?,?)", old)
        if REBUILD_ON_DELETE:
            db.execute("INSERT OR IGNORE INTO erased VALUES('titles')")
    if session:
        if old:
            db.execute("UPDATE sessions SET cwd=?,name=?,time=?,path=? WHERE key=?", (*session[4:], key))
            rid = old[0]
        else:
            rid = db.execute("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?)", session).lastrowid
        if not old or old[1] != session[5]:
            db.execute("INSERT INTO titles(rowid,name) VALUES(?,?)", (rid, session[5]))
    elif old:
        db.execute("DELETE FROM sessions WHERE key=?", (key,))
    same = 0
    if old:
        rows = db.execute("SELECT role,text FROM messages WHERE key=? ORDER BY at", (key,))
        for prior, turn in zip(rows, turns):
            if prior != turn:
                break
            same += 1
        rows.close()
        db.execute("""INSERT INTO docs(docs,rowid,text)
                      SELECT 'delete',rowid,text FROM messages WHERE key=? AND at>=?""", (key, same))
        deleted = db.execute("DELETE FROM messages WHERE key=? AND at>=?", (key, same))
        if REBUILD_ON_DELETE and deleted.rowcount:
            db.execute("INSERT OR IGNORE INTO erased VALUES('docs')")
    for at, (role, text) in enumerate(turns[same:], same):
        rid = db.execute("INSERT INTO messages VALUES(?,?,?,?)", (key, at, role, text)).lastrowid
        db.execute("INSERT INTO docs(rowid,text) VALUES(?,?)", (rid, text))
