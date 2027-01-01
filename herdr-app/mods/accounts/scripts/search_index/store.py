"""Write one session to the index, and only what is new in it."""

import hashlib
import json

from . import exports
from .messages import merged

TITLE = 160  # characters


def rebuild(db, key, names):
    """Make a session again from its parts. `names` has the user's own titles by session ID."""
    profile, _, sid = key.partition(":")
    tool = profile.partition("-")[0]
    rows = db.execute("SELECT source, time, data FROM parts WHERE key=? ORDER BY source", (key,)).fetchall()
    revision = hashlib.sha256()
    for _, _, data in rows:
        revision.update(data)
    parts = [json.loads(data) for _, _, data in rows]
    if tool == "grok":
        exported = _turns(db, key)
        revision.update(exported)
        parts = [exports.merge(part, json.loads(exported)) for part in parts]
    messages, agree = merged(parts)
    prompts = [text for role, text, _ in messages if role == "user"]
    first = prompts[0] if prompts else ""
    if not parts or any(part["skip"] for part in parts) or not first and tool in ("claude", "codex"):
        remove(db, key)
        return
    latest = max(range(len(rows)), key=lambda i: (rows[i][1], i))
    source, time, _ = rows[latest]
    titles = [names.get(sid, "")] + [part["name"] for part in reversed(parts)]
    title = next(filter(str.strip, titles), "") or parts[latest]["fallback"] or first or tool
    title = " ".join(title.strip()[:TITLE].split())
    revision.update(title.encode())
    origins = {part["parent"] for part in parts}
    parent = origins.pop() if len(origins) == 1 else None
    if parent is not None:
        parent = f"{profile}:{parent or sid}"
    _write_session(db, (key, tool, profile, sid, parts[latest]["cwd"], title, time, source, revision.hexdigest()[:32],
                        parent, len(prompts), len(messages),
                        agree and all(part.get("ordered", True) for part in parts)))
    _write_messages(db, key, messages)


def _turns(db, key):
    """The exported turns of a Grok session, as JSON."""
    row = db.execute("SELECT turns FROM exports WHERE key=?", (key,)).fetchone()
    return row and row[0] or b"[]"


def remove(db, key):
    _remove_messages(db, key, 0)
    db.execute("DELETE FROM sessions WHERE key=?", (key,))


def message_ids(db, last=None):
    """The last ID of a message, and how many messages have one up to that."""
    return db.execute("SELECT max(id), count(*) FROM messages WHERE ? IS NULL OR id<=?", (last, last)).fetchone()


def index_words(db, before):
    """At the end of a transaction: index what is new since `before`, or all again if a message was deleted.

    SQLite can also remove the words of single messages. But that takes 30 times as long for a whole account, some
    versions leave wrong entries, and old ones leave the words in the file.
    """
    last, count = before
    if message_ids(db, last or 0)[1] == count:
        db.execute("INSERT INTO docs(rowid, text) SELECT id, text FROM texts WHERE id>?", (last or 0,))
    else:
        db.execute("INSERT INTO docs(docs) VALUES('rebuild')")
    db.execute("INSERT INTO titles(titles) VALUES('rebuild')")


def _write_session(db, session):
    key = session[0]
    if db.execute("SELECT 1 FROM sessions WHERE key=?", (key,)).fetchone():
        db.execute("UPDATE sessions SET cwd=?, name=?, time=?, path=?, revision=?, parent=?, prompts=?, messages=?, "
                   "ordered=? WHERE key=?", (*session[4:], key))
    else:
        db.execute("INSERT INTO sessions(key, tool, profile, id, cwd, name, time, path, revision, parent, prompts, "
                   "messages, ordered) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", session)


def _write_messages(db, key, messages):
    same, turns = 0, []
    for number, role, text, turn in db.execute("SELECT id, role, text, turn FROM messages JOIN texts USING(id) WHERE key=? "
                                               "ORDER BY at", (key,)):
        if same == len(messages) or messages[same][:2] != (role, text):
            break
        if messages[same][2] != turn:
            turns.append((messages[same][2], number))
        same += 1
    # Such as a queued prompt that the tool takes. A deleted message would cost all words of the index.
    db.executemany("UPDATE texts SET turn=? WHERE id=?", turns)
    _remove_messages(db, key, same)
    for at, (role, text, turn) in enumerate(messages[same:], same):
        number = db.execute("INSERT INTO messages(key, at, role, anchor) VALUES(?,?,?,?)",
                            (key, at, role, _anchor(role, text))).lastrowid
        db.execute("INSERT INTO texts VALUES(?,?,?)", (number, turn, text))


def _anchor(role, text):
    """What proves that a message still has the same text."""
    return hashlib.sha256(f"{role} {text}".encode()).hexdigest()[:16]


def _remove_messages(db, key, first):
    db.execute("DELETE FROM texts WHERE id IN (SELECT id FROM messages WHERE key=? AND at>=?)", (key, first))
    db.execute("DELETE FROM messages WHERE key=? AND at>=?", (key, first))
