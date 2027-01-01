"""The replies of Grok that only the index of an earlier version has come along once, and that index stays as it is."""

import hashlib
import json
import os
import shutil
import signal
import sqlite3
import subprocess
import sys
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SCRIPTS, SECOND, THIRD, accounts, install

sys.dont_write_bytecode = True
sys.path.insert(0, str(SCRIPTS))
from search_index import database, old_index, scan

GROK = "accounts/grok-default/.grok"
KEYS = "claude-default:" + ID, "claude-team1:" + SECOND, "grok-default:" + ID, "grok-default:" + THIRD
PROMPT = {"session_id": ID, "is_bash": False, "timestamp": "2025-07-01T00:00:00Z"}


def save_old(home, sessions, **more):
    """The index of the earlier version, as far as the import reads it. A session has its replies, or none if it is of a worker."""
    for folder in home.cache.parent, home.cache:
        folder.mkdir(mode=0o700, exist_ok=True)
    with closing(sqlite3.connect(home.cache / "index.sqlite3")) as db:
        db.executescript("PRAGMA journal_mode=WAL; PRAGMA user_version=1; CREATE TABLE IF NOT EXISTS parts(key TEXT PRIMARY KEY, mark TEXT, time INTEGER, data BLOB);")
        for sid, replies in sessions.items():
            meta = home.root / GROK / f"agent-host/sessions/{sid}/meta.json"
            part = {"id": sid, "cwd": "/src", "name": "Grok notes", "skip": not replies, "turns": [{"role": role, "text": text} for role, text in replies], **more}
            db.execute("INSERT OR REPLACE INTO parts VALUES(?,?,?,?)", (f"grok-default:{sid}", f"1:2:{meta}", 1_700_000_000_999, json.dumps(part).encode()))
        db.commit()


def refresh(home):
    # Never find a real `grok`.
    with patch.dict(os.environ, home.environment):
        return scan.refresh(str(home.root), str(home.cache), home.ready(), None)


def replies(home, sid=ID):
    return [message["text"] for message in home.ask("read", key="grok-default:" + sid)["messages"]]


def old_files(home):
    """The size, times and content of each file of the old index."""
    return {path.name: ((info := path.lstat()).st_ino, info.st_mtime_ns, info.st_ctime_ns, info.st_size,
                        hashlib.sha256(path.read_bytes()).hexdigest())
            for path in home.cache.glob("index.sqlite3*")}


def history_home(home):
    """Sessions of two accounts, one of them removed, and Grok replies that nothing can export again."""
    home.claude("claude-default", ID, "Kept")
    home.claude("claude-team1", SECOND, "Walrus", {"type": "user", "message": {"content": "tusk"}})
    for sid in ID, THIRD:
        home.write(f"{GROK}/agent-host/sessions/{sid}/meta.json", {
            "sessionId": sid, "workspacePaths": ["/src"], "updatedAtMs": 1_700_000_000_999, "title": "Grok notes"})
    home.write(f"{GROK}/sessions/%2Fsrc/prompt_history.jsonl", {**PROMPT, "prompt": "  Ask birch"})
    save_old(home, {ID: [("user", "  Ask birch"), ("assistant", "Birch response")], THIRD: [("user", "Ask birch"), ("assistant", "Birch response")]}, exported_turns=2)


@contextmanager
def write_ahead(home):
    """Keep the last writes in the -wal file, as while the earlier window uses it."""
    with closing(sqlite3.connect(home.cache / "index.sqlite3", isolation_level=None)) as reader:
        reader.execute("BEGIN")
        reader.execute("SELECT count(*) FROM parts").fetchone()
        yield


@accounts("claude-default", "claude-team1", "grok-default")
def the_replies_come_along_and_the_old_files_stay(home):
    history_home(home)
    marker = home.config("claude-team1").parent / ".removed"
    with write_ahead(home):
        home.private(marker, "")
        save_old(home, {ID: [("user", "  Ask birch"), ("assistant", "Birch response")]}, exported_turns=2)
        before = old_files(home)
        assert set(before) == {"index.sqlite3", "index.sqlite3-wal", "index.sqlite3-shm"}
        assert before["index.sqlite3-wal"][3]
        assert not [w for w in home.ask("refresh")["warnings"] if w == old_index.WARNING]
        assert replies(home) == ["  Ask birch", "Birch response"]
        assert not home.query("walrus")
        # The files still have what the other tools say, so it does not come from the old index.
        with home.tables() as db:
            assert db.execute("SELECT profile FROM profiles").fetchall() == [("claude-default",), ("grok-default",)]
        for _ in range(2):
            assert not home.ask("refresh")["changed"]
        assert old_files(home) == before
        assert not (home.cache / "old-index").exists()
    marker.unlink()
    assert home.ask("refresh")["changed"]
    assert len(home.ask("query", q="tusk")["rows"]) == 1


@accounts("claude-default", "claude-team1", "grok-default")
def a_removed_grok_account_keeps_its_replies(home):
    history_home(home)
    marker = home.config("grok-default").parent / ".removed"
    home.private(marker, "")
    assert not home.ask("refresh")["warnings"]
    assert not home.ask("query", q="birch")["rows"]
    # The old index is not read again, so all that follows is from the new one.
    for path in home.cache.glob("index.sqlite3*"):
        path.unlink()
    home.ask("refresh")
    marker.unlink()
    assert home.ask("refresh")["changed"]
    assert replies(home) == ["  Ask birch", "Birch response"]
    # An account that cannot start for another reason is hidden too, and loses nothing.
    ready = marker.with_name(".ready")
    ready.rename(home.root / "ready")
    home.ask("refresh")
    assert not home.ask("query", q="birch")["rows"]
    (home.root / "ready").rename(ready)
    home.ask("refresh")
    assert replies(home) == ["  Ask birch", "Birch response"]


@accounts("claude-default", "claude-team1", "grok-default")
def a_stop_in_the_middle_starts_again(home):
    history_home(home)
    before = old_files(home)
    # Stop the process itself: with the copy half written, after the import and before the end of the transaction.
    for place in "shutil.copyfileobj", "scan.scan", "store.index_words":
        script = f"""
import os, shutil, signal, sys
sys.path.insert(0, {str(SCRIPTS)!r})
from search_index import scan, store
def stop(*arguments, **options):
    os.kill(os.getpid(), signal.SIGKILL)
{place} = stop
scan.refresh({str(home.root)!r}, {str(home.cache)!r}, {home.ready()!r}, None)
"""
        done = subprocess.run([sys.executable, "-ISB", "-c", script], capture_output=True, check=False, timeout=30)
        assert done.returncode == -signal.SIGKILL, done
        with home.tables() as db:
            assert not db.execute("SELECT 1 FROM sqlite_master").fetchone()
        assert old_files(home) == before
        assert home.ask("query")["rows"] == []
        assert home.ask("insights", view="prompts")["code"] == "upgrade"
    home.ask("refresh")
    assert replies(home) == ["  Ask birch", "Birch response"]
    assert old_files(home) == before and not (home.cache / "old-index").exists()


@accounts("claude-default", "claude-team1", "grok-default")
def two_first_refreshes_import_once(home):
    history_home(home)
    before = old_files(home)
    for _ in range(3):
        for path in home.cache.glob("sessions.sqlite3*"):
            path.unlink()
        both = [subprocess.Popen([*home.command(), '{"op":"refresh"}'], env=home.environment, stdout=subprocess.PIPE)
                for _ in range(2)]
        answers = [json.loads(process.communicate(timeout=60)[0]) for process in both]
        assert not any("error" in answer or old_index.WARNING in answer["warnings"] for answer in answers), answers
        with home.tables() as db:
            assert db.execute("SELECT refused FROM old_index").fetchall() == [(None,)]
        assert replies(home) == ["  Ask birch", "Birch response"]

    with patch.object(old_index, "_import", side_effect=AssertionError("It imported a second time")):
        refresh(home)
    assert old_files(home) == before


@accounts("claude-default", "claude-team1", "grok-default")
def a_deleted_session_loses_its_imported_replies(home):
    def forget():
        for path in home.cache.glob("sessions.sqlite3*"):
            path.unlink()

    def stored():
        return any(b"Birch response" in file.read_bytes() for file in home.cache.glob("sessions.sqlite3*"))

    history_home(home)
    marker = home.config("grok-default").parent / ".removed"
    folders = home.root / GROK / "agent-host", home.root / GROK / "sessions"
    # Before the import, after it, and in an account that was removed.
    for imported, removed in (False, False), (True, False), (True, True):
        forget()
        if removed:
            home.private(marker, "")
        if imported:
            home.ask("refresh")
            assert stored()
        for folder in folders:
            folder.rename(home.root / folder.name)
        home.ask("refresh")
        assert not stored() and not home.ask("query", q="birch")["rows"], (imported, removed)
        for folder in folders:
            (home.root / folder.name).rename(folder)
    # One session of two.
    marker.unlink()
    forget()
    home.ask("refresh")
    shutil.rmtree(folders[0] / "sessions" / ID)
    home.ask("refresh")
    # Only the log of its project has it now, and the other one keeps its replies.
    assert replies(home) == ["  Ask birch"] and replies(home, THIRD) == ["Ask birch", "Birch response"]


@accounts("claude-default", "claude-team1", "grok-default")
def a_damaged_old_index_is_kept_and_tried_again_after_a_change(home):
    history_home(home)
    old = home.cache / "index.sqlite3"
    good = old.read_bytes()
    with closing(sqlite3.connect(old)) as db:
        page, = db.execute("SELECT rootpage FROM sqlite_master WHERE name='parts'").fetchone()
        size, = db.execute("PRAGMA page_size").fetchone()
        db.execute("UPDATE parts SET data=x'7b' WHERE key LIKE 'grok%'")
        db.commit()
        db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    unreadable = old.read_bytes()
    middle = good[:(page - 1) * size] + b"\xff" * size + good[page * size:]
    for broken in b"no database", good[:len(good) // 2], middle, unreadable:
        for path in home.cache.glob("sessions.sqlite3*"):
            path.unlink()
        old.write_bytes(broken)
        before = old_files(home)
        answer = home.ask("refresh")
        assert old_index.WARNING in answer["warnings"], broken[:20]
        # The sessions whose files are there are found all the same.
        assert home.ask("query", q="walrus")["rows"]
        with patch.object(old_index, "_import", side_effect=AssertionError("It read the same damaged files again")):
            assert old_index.WARNING in refresh(home)["warnings"]
        assert old_files(home) == before
    old.write_bytes(good)
    before = old_files(home)
    answer = home.ask("refresh")
    assert answer["changed"] and old_index.WARNING not in answer["warnings"]
    assert replies(home) == ["  Ask birch", "Birch response"]
    assert old_files(home) == before


@accounts("claude-default", "claude-team1", "grok-default")
def a_write_or_a_full_disk_during_the_copy_only_delays_it(home):
    history_home(home)
    copy = old_index.shutil.copyfileobj

    def written(*arguments):
        copy(*arguments)
        os.utime(home.cache / "index.sqlite3")

    def written_after_its_copy(source, target, *arguments):
        copy(source, target, *arguments)
        if target.name.endswith("-wal"):
            os.utime(home.cache / "index.sqlite3")

    def full(*arguments):
        raise OSError(28, "No space left on device")

    for problem in written, written_after_its_copy, full:
        with patch.object(old_index.shutil, "copyfileobj", problem), write_ahead(home):
            assert old_index.WARNING in refresh(home)["warnings"]
        assert not (home.cache / "old-index").exists()
        with home.tables() as db:
            assert not db.execute("SELECT 1 FROM old_index").fetchone()
    link = home.root / "second-name"
    os.link(home.cache / "index.sqlite3", link)
    assert old_index.WARNING in refresh(home)["warnings"]
    link.unlink()
    rebuild = scan.store.rebuild

    def during(*arguments):
        rebuild(*arguments)
        assert len(home.ask("query", q="walrus")["rows"]) == 1

    # What an earlier refresh found stays there while a later one can import.
    with patch.object(scan.store, "rebuild", during):
        assert old_index.WARNING not in refresh(home)["warnings"]
    assert replies(home) == ["  Ask birch", "Birch response"]


@accounts("claude-default", "claude-team1", "grok-default")
def a_new_version_keeps_the_history(home):
    history_home(home)
    markers = [home.config(name).parent / ".removed" for name in ("claude-team1", "grok-default")]
    for marker in markers:
        home.private(marker, "")
    home.ask("refresh")
    for path in home.cache.glob("index.sqlite3*"):
        path.unlink()
    # The next version has one more table, and parses a log in another way than this one did.
    with home.tables() as db:
        db.execute("UPDATE parts SET data=CAST(replace(CAST(data AS TEXT), 'first prompt', 'badly read') AS BLOB)")
    home.append(home.config("claude-default") / f"projects/test/{ID}.jsonl",
                {"type": "user", "message": {"content": "more"}})
    with patch.object(database, "VERSION", database.VERSION + 1), \
            patch.object(database, "SCHEMA", database.SCHEMA + "CREATE TABLE more(id);\n"):
        assert refresh(home)["changed"]
        assert not refresh(home)["changed"]
        for marker in markers:
            marker.unlink()
        assert refresh(home)["changed"]
        with home.tables() as db:
            assert {key for key, in db.execute("SELECT key FROM sessions")} == set(KEYS)
            texts = {text for text, in db.execute("SELECT text FROM texts")}
            assert "Birch response" in texts and "first prompt" in texts and "badly read" not in texts
    # Back to this version, and the history is still there.
    assert not home.ask("query")["rows"]
    home.ask("refresh")
    assert replies(home) == ["  Ask birch", "Birch response"]
    assert len(home.ask("query")["rows"]) == len(KEYS)


@accounts("grok-default")
def an_early_index_and_a_worker(home):
    meta = {"workspacePaths": ["/src"], "updatedAtMs": 1, "title": "Notes"}
    for sid in ID, SECOND:
        home.write(f"{GROK}/agent-host/sessions/{sid}/meta.json", {**meta, "sessionId": sid})
    # The first versions did not count the exported turns.
    save_old(home, {ID: [("user", "Ask birch"), ("assistant", "Birch response")], SECOND: []})
    home.ask("refresh")
    assert [row["key"] for row in home.query()] == ["grok-default:" + ID]
    assert replies(home) == ["Ask birch", "Birch response"]


if __name__ == "__main__":
    os.umask(0o077)
    for scenario in (
        the_replies_come_along_and_the_old_files_stay, a_removed_grok_account_keeps_its_replies,
        a_stop_in_the_middle_starts_again, two_first_refreshes_import_once,
        a_deleted_session_loses_its_imported_replies,
        a_damaged_old_index_is_kept_and_tried_again_after_a_change,
        a_write_or_a_full_disk_during_the_copy_only_delays_it, a_new_version_keeps_the_history,
        an_early_index_and_a_worker,
    ):
        folder, home = install(scenario)
        with folder:
            scenario(home)
