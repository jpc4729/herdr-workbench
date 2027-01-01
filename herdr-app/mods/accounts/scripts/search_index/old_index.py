"""Bring the replies of Grok from the index of an earlier version. After Grok is gone, only that index still has them.

The window of that version can still use it. So nothing here opens it as a database, because SQLite writes in the files beside
one also to read it. This reads a private copy of the files.
"""

import json
import os
import shutil
import sqlite3
from contextlib import closing

from workbench.account import tool_of
from workbench.cache import check

from . import files
from .fields import is_path
from .messages import new_part

NAME = "index.sqlite3"
VERSION = 1
WARNING = "Older history is not imported yet. It stays in the old index."
# The old index knows that a session is of a worker, but not its text. This is what messages.is_worker finds.
WORKER = [["user", "Brief: unknown. Report: unknown. Coordinator: t. Mode: unknown"]]


def bring(db, cache, warnings):
    """Import once. After an error the next refresh tries it again."""
    refused = db.execute("SELECT refused FROM old_index").fetchone()
    if refused == (None,):
        return
    db.execute("SAVEPOINT import")
    try:
        marks = _marks(cache)
        state = json.dumps(marks)
        if refused != (state,):
            _import(db, cache, marks)
            state = None
    except (OSError, sqlite3.OperationalError):
        # That version writes now, or the disk is full.
        db.execute("ROLLBACK TO import")
        warnings.add(WARNING)
        return
    except (sqlite3.DatabaseError, ValueError, LookupError, TypeError, AttributeError):
        # The old index is damaged. Copy it again only when its files change.
        db.execute("ROLLBACK TO import")
    if state:
        warnings.add(WARNING)
    db.execute("DELETE FROM old_index")
    db.execute("INSERT INTO old_index VALUES(?)", (state,))


def _marks(cache):
    marks = {}
    for name in (NAME, NAME + "-wal", NAME + "-journal"):
        try:
            check(os.lstat(f"{cache}/{name}"))
            marks[name] = files.mark(f"{cache}/{name}")
        except FileNotFoundError:
            pass
    return marks


def _import(db, cache, marks):
    if NAME not in marks:
        return
    folder = cache + "/old-index"
    if os.path.lexists(folder):
        shutil.rmtree(folder)  # From a refresh that was stopped.
    os.mkdir(folder, 0o700)
    try:
        for name in marks:
            with files.open_file(f"{cache}/{name}") as source, open(f"{folder}/{name}", "xb") as target:
                shutil.copyfileobj(source, target, 1024 * 1024)
        # The files belong together only if none of them changed while this copied them.
        if _marks(cache) != marks:
            raise OSError("The old index changed")
        with closing(sqlite3.connect(f"{folder}/{NAME}")) as old:
            old.execute("PRAGMA trusted_schema=OFF")
            if old.execute("SELECT 1 FROM sqlite_master").fetchone():
                _copy_replies(db, old)
    finally:
        shutil.rmtree(folder)


def _copy_replies(db, old):
    if (old.execute("PRAGMA user_version").fetchone() != (VERSION,)
            or old.execute("PRAGMA quick_check(parts)").fetchall() != [("ok",)]):
        raise ValueError("Not an index of an earlier version that this can read")
    for key, mark, time, data in old.execute("SELECT key, mark, time, data FROM parts WHERE key LIKE 'grok-%'"):
        profile = key.partition(":")[0]
        try:
            tool_of(profile)
        except ValueError:
            continue  # An account from before each had a tool in its name.
        part = json.loads(data)
        exported = _exported(part, mark)
        if not exported and not part["skip"]:
            continue
        turns = WORKER if part["skip"] else [[turn["role"], turn["text"]] for turn in part["turns"][:exported]]
        # Newer replies can already be here if an earlier refresh could not import.
        db.execute("INSERT INTO exports(key, turns) VALUES(?,?) ON CONFLICT(key) DO UPDATE "
                   "SET turns=excluded.turns WHERE turns IS NULL",
                   (key, json.dumps(turns, ensure_ascii=False).encode()))
        # Without a part or a mark, a deletion of the session would not find its replies.
        db.execute("INSERT OR IGNORE INTO parts(profile, source, key, time, data) VALUES(?,?,?,?,?)",
                   (profile, key, key, time, json.dumps(new_part(part["id"], part["cwd"], part["name"])).encode()))
        # Only the mark says which file the session is from.
        path = mark[mark.rfind(":") + 1:]
        if is_path(path) and os.path.lexists(path):
            db.execute("INSERT OR IGNORE INTO marks VALUES(?,?,'')", (profile, path))
        # The next scan reads an account without a known folder whole.
        db.execute("INSERT OR REPLACE INTO profiles VALUES(?,'')", (profile,))


def _exported(part, mark):
    """How many of the turns are from `grok export`. After them come the prompts that only the log has."""
    if "exported_turns" in part:
        return part["exported_turns"]
    # An early version did not count them. Then a session has all turns from one of the two.
    return 0 if mark.endswith("/prompt_history.jsonl") else len(part["turns"])
