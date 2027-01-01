"""The tables of the index, and how to open them. One refresh writes at a time, and readers keep what they opened."""

import os
import sqlite3
import time

from workbench.cache import check

from .files import sqlite_uri

NAME = "sessions.sqlite3"
WAIT = 180  # seconds for the refresh of another window
VERSION = 2  # Raise it when a table or a parsed part changes. The next refresh then reads all files again.
# What the files cannot always give again, such as the sessions of a removed account and the replies of Grok. A new
# version keeps these tables, so it must read what an earlier one wrote in them, or convert it.
HISTORY = """
    -- `root` is the folder of the account, or empty if all of its sessions must be read and made again.
    CREATE TABLE IF NOT EXISTS profiles(profile TEXT PRIMARY KEY, root TEXT);
    -- What each file was like at the last refresh.
    CREATE TABLE IF NOT EXISTS marks(profile TEXT, path TEXT, mark TEXT, PRIMARY KEY(profile, path)) WITHOUT ROWID;
    -- What each log says, or each session of a tool that has no log of its own for it. `end` and `digest` are of
    -- the bytes that were parsed.
    CREATE TABLE IF NOT EXISTS parts(profile TEXT, source TEXT, key TEXT, time INTEGER, data BLOB, end INTEGER,
        digest BLOB, PRIMARY KEY(profile, source));
    CREATE INDEX IF NOT EXISTS parts_of ON parts(key);
    -- The last replies of Grok, and the state of its files that they are from. `wanted` is the state now.
    CREATE TABLE IF NOT EXISTS exports(key TEXT PRIMARY KEY, wanted BLOB, done BLOB, turns BLOB);
    -- One row once the index of an earlier version was imported, or refused with these marks of its files.
    CREATE TABLE IF NOT EXISTS old_index(refused TEXT);
"""
SCHEMA = """
    -- `revision` is of all that the session says. `parent` is the key of the session that this is a fork of, its own
    -- key if it is none, and NULL if that is not known. `ordered` says whether the place of each message is certain,
    -- and `stale` that a source of it could not be read.
    CREATE TABLE sessions(key TEXT PRIMARY KEY, tool TEXT, profile TEXT, id TEXT, cwd TEXT, name TEXT, time INTEGER,
        path TEXT, revision TEXT, parent TEXT, prompts INTEGER, messages INTEGER, ordered INTEGER,
        stale INTEGER DEFAULT 0);
    -- A common word is in most of the messages, so a search must not have to pass their texts to count them. An ID
    -- never comes again, so store.index_words sees each deletion.
    CREATE TABLE messages(id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, at INTEGER, role TEXT, anchor TEXT,
        UNIQUE(key, at));
    -- `turn` is the ID that the tool gave the message, or empty.
    CREATE TABLE texts(id INTEGER PRIMARY KEY, turn TEXT, text TEXT);
    CREATE VIRTUAL TABLE docs USING fts5(text, content=texts, content_rowid=id, prefix='1 2 3');
    CREATE VIRTUAL TABLE titles USING fts5(name, content=sessions, prefix='1 2 3', columnsize=0);
"""


def reader(cache):
    """The last complete index, or an empty one. Without a cache, there is no account yet."""
    if cache and _check(cache):
        db = _connect(cache, "mode=ro", timeout=0.1)
        try:
            db.execute("BEGIN")
            if _version(db) == VERSION:
                return db
        except BaseException:
            db.close()
            raise
        db.close()
    db = sqlite3.connect(":memory:")
    db.executescript(HISTORY + SCHEMA)
    return db


def show_only(db, ready):
    """Hide the sessions of an account that is not ready, or is in another folder now, from this reader."""
    db.execute("CREATE TEMP TABLE ready(profile TEXT, root TEXT)")
    db.executemany("INSERT INTO ready VALUES(?,?)", ready.items())
    db.execute("CREATE TEMP VIEW sessions AS SELECT sessions.* FROM main.sessions JOIN profiles USING(profile) "
               "JOIN ready USING(profile, root)")


def is_empty(db):
    """Whether no refresh finished yet for this version."""
    return not _version(db)


def writer(cache):
    _check(cache)
    db = _connect(cache, "mode=rwc", timeout=WAIT)
    try:
        _use_wal(db)
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("PRAGMA secure_delete=ON")
        return db
    except BaseException:
        db.close()
        raise


def _use_wal(db):
    # SQLite does not wait here by itself while another first refresh or a search has the new file open.
    end = time.monotonic() + 10
    while True:
        try:
            db.execute("PRAGMA journal_mode=WAL")
            return
        except sqlite3.OperationalError:
            if time.monotonic() > end:
                raise
        time.sleep(0.02)


def writing(db):
    """A transaction that ends with the block, and keeps nothing of it after an error."""
    db.execute("BEGIN IMMEDIATE")
    return db


def _check(cache):
    exists = False
    for suffix in ("-wal", "-shm", "-journal", ""):
        try:
            check(os.lstat(f"{cache}/{NAME}{suffix}"))
            exists = not suffix
        except FileNotFoundError:
            pass
    return exists


def _connect(cache, mode, timeout):
    # Begin each transaction by name. Python would otherwise begin one before some statements.
    db = sqlite3.connect(sqlite_uri(f"{cache}/{NAME}", mode), uri=True, timeout=timeout, isolation_level=None)
    for setting in ("trusted_schema=OFF", "temp_store=MEMORY", "mmap_size=268435456"):
        db.execute(f"PRAGMA {setting}")
    return db


def _version(db):
    return db.execute("PRAGMA user_version").fetchone()[0]


def prepare(db):
    """Make the tables of this version, and return whether that was necessary.

    The first scan is in the same transaction, so a reader sees the last complete index or an empty one.
    """
    version = _version(db)
    if version == VERSION:
        return False
    # A virtual table drops its own tables, so it goes first. Version 1 was never released.
    for name, in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' "
                            "ORDER BY sql NOT LIKE 'CREATE VIRTUAL%'").fetchall():
        if version == 1 or f"EXISTS {name}(" not in HISTORY:
            db.execute(f'DROP TABLE IF EXISTS "{name}"')
    for statement in (HISTORY + SCHEMA).split(";\n"):
        db.execute(statement)
    # Another version can have parsed the files in another way. What cannot be read now stays as it is.
    db.execute("UPDATE parts SET end=0, digest=NULL")
    db.execute("UPDATE exports SET done=NULL")
    db.execute("UPDATE marks SET mark=''")
    db.execute("UPDATE profiles SET root=''")
    db.execute(f"PRAGMA user_version={VERSION}")
    return True
