"""Exercise refresh through its isolated command and at transaction boundaries."""

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "support/search"))
import exports
import index
import reader
import sources
from refresh import READER, SID, line, message, uid

HEADER = line(type="session_meta", payload={"id": SID, "cwd": "/repo"})


class Trial:
    def __init__(self, folder):
        self.root = folder / "root"
        self.root.mkdir()
        self.db = self.root / "cache/workbench-search/trial.sqlite3"
        self.env = {"HOME": str(folder), "TMPDIR": str(folder), "WORKBENCH_ROOT": str(self.root), "PATH": ""}
        self.accounts = {}

    def add(self, profile):
        config = self.root / "accounts" / profile / "config"
        config.mkdir(parents=True)
        self.accounts[profile] = str(config)
        return config

    def call(self, op="refresh", **options):
        (self.root / "profiles").write_text("".join(f"{k}\t{v}\n" for k, v in self.accounts.items()))
        result = subprocess.run([sys.executable, "-I", "-S", "-B", READER], env=self.env,
                                input=json.dumps(dict(op=op, **options)).encode(), capture_output=True,
                                check=True, timeout=10)
        assert not result.stderr
        return json.loads(result.stdout)

    def texts(self):
        with closing(sqlite3.connect(self.db)) as db:
            return [row[0] for row in db.execute("SELECT text FROM messages ORDER BY key,at")]

    def hits(self, word):
        return self.call("query", q=word)["counts"]["all"]


def incremental(trial):
    config = trial.add("codex-test")
    folder = config / "sessions"
    folder.mkdir()
    log = folder / "log.jsonl"
    padding = line(type="tool", ignored="x" * 70000)
    log.write_bytes(HEADER + padding + message("middle") + padding)
    assert trial.call()["changed"]
    assert not trial.db.stat().st_mode & 0o077
    with closing(sqlite3.connect(trial.db)) as db:
        def refresh():
            return index.refresh(db, trial.accounts, str(trial.root))

        with patch.object(sources, "open_file", side_effect=AssertionError("reread unchanged input")):
            assert not refresh()["changed"]
        with log.open("ab") as f:
            f.write(message("added"))
        with patch.object(sources, "record", wraps=sources.record) as parse:
            assert refresh()["changed"] and parse.call_count == 1
        log.write_bytes(log.read_bytes().replace(b"middle", b"edited") + message("later"))
        assert refresh()["changed"]
        assert trial.texts() == ["edited", "added", "later"]
        assert trial.hits("middle") == 0 and trial.hits("edited") == 1
        altered = log.stat()
        log.write_bytes(log.read_bytes().replace(b"edited", b"second"))
        os.utime(log, ns=(altered.st_atime_ns, altered.st_mtime_ns))
        assert refresh()["changed"] and trial.texts()[0] == "second"
        log.write_bytes(HEADER + message("partial")[:-3])
        assert refresh()["changed"] and not trial.texts()
        with log.open("ab") as f:
            f.write(message("partial")[-3:])
        assert refresh()["changed"] and trial.texts() == ["partial"]
        names = config / "session_index.jsonl"
        names.write_bytes(line(id=SID, thread_name="Renamed"))
        assert refresh()["changed"] and trial.hits("renamed") == 1
        names.unlink()
        assert refresh()["changed"] and trial.hits("renamed") == 0
        for table in ("docs", "titles"):
            db.execute(f"INSERT INTO {table}({table},rank) VALUES('integrity-check',1)")
    # An unreadable input should be retried. A hard link or symlink is no longer a private source.
    log.chmod(0)
    sibling = folder / "log.jsonl.neighbor.jsonl"
    sibling.write_bytes(line(type="session_meta", payload={"id": uid(12)}) + message("neighbor"))
    try:
        assert trial.call()["warnings"] and sorted(trial.texts()) == ["neighbor", "partial"]
        sibling.unlink()
        assert trial.call()["warnings"] and trial.texts() == ["partial"]
    finally:
        log.chmod(0o600)
    other = config / "outside"
    os.link(log, other)
    assert trial.call()["changed"] and not trial.texts()
    log.unlink()
    log.symlink_to(other)
    assert not trial.call()["changed"] and not trial.texts()
    log.unlink()
    other.rename(log)
    assert trial.call()["changed"] and trial.texts() == ["partial"]
    folder.rename(other)
    folder.symlink_to(other)
    assert trial.call()["changed"] and not trial.texts()


def atomic(trial):
    folder = trial.add("claude-test") / "projects" / "example"
    folder.mkdir(parents=True)
    path = folder / f"{SID}.jsonl"
    path.write_bytes(line(type="user", message={"content": "first"}))
    # The first scan exposes an empty schema until the first complete transaction.
    trial.db.parent.mkdir(parents=True)
    replace = index.replace

    def initial(*args):
        replace(*args)
        assert trial.hits("first") == 0

    with closing(sqlite3.connect(trial.db)) as writer, patch.object(index, "replace", initial):
        assert index.refresh(writer, trial.accounts, str(trial.root))["changed"]
    assert trial.hits("first") == 1
    path.write_bytes(line(type="user", message={"content": "second"}))

    def interrupt(*args):
        replace(*args)
        # Even a reader that starts after the write sees the last complete scan.
        assert trial.hits("first") == 1 and trial.hits("second") == 0
        raise InterruptedError

    with closing(sqlite3.connect(trial.db)) as writer, closing(sqlite3.connect(trial.db)) as reader:
        with patch.object(index, "replace", interrupt):
            result = index.refresh(writer, trial.accounts, str(trial.root))
            assert result["warnings"] and not result["changed"]
        assert trial.texts() == ["first"]
        reader.execute("BEGIN")
        assert reader.execute("SELECT text FROM messages").fetchone() == ("first",)
        assert trial.call()["changed"] and trial.hits("second") == 1
        assert reader.execute("SELECT text FROM messages").fetchone() == ("first",)
        reader.commit()
        assert reader.execute("SELECT text FROM messages").fetchone() == ("second",)


def revoke_during_read(trial):
    folder = trial.add("codex-test") / "sessions"
    folder.mkdir()
    (folder / "log.jsonl").write_bytes(HEADER + message("Private"))
    assert trial.call()["changed"]
    marker = folder.parent.parent / ".removing"
    for method, request in (("cached_search", {"op": "query", "q": "private"}),
                            ("read", {"op": "read", "key": "codex-test:" + SID})):
        operation = getattr(reader, method)

        def revoke(*args, operation=operation):
            result = operation(*args)
            assert result.get("rows") or result.get("messages")
            marker.touch()
            return result

        with patch.object(reader, method, revoke):
            try:
                reader.run(str(trial.root), str(trial.db.parent), request)
            except PermissionError:
                pass
            else:
                raise AssertionError("A late result exposed a removed account")
        marker.unlink()


def revoke(trial):
    config = trial.add("grok-test")
    prompts = config / "sessions/%2Frepo"
    prompts.mkdir(parents=True)
    log = prompts / "prompt_history.jsonl"
    log.write_bytes(line(session_id=SID, is_bash=False, prompt="deletedtoken99"))
    metadata = config / "agent-host/sessions" / SID
    metadata.mkdir(parents=True)
    (metadata / "meta.json").write_bytes(line(sessionId=SID, workspacePaths=["/repo"], token="notmetadata99"))
    assert trial.call()["changed"] and trial.hits("deletedtoken99") == 1
    assert b"notmetadata99" not in trial.db.read_bytes()
    marker = config.parent / ".removing"
    marker.touch()
    assert "error" in trial.call("query")
    assert trial.call()["changed"] and not trial.texts()
    marker = marker.rename(config.parent / ".removed")
    trial.accounts.clear()
    assert not trial.call()["changed"] and not trial.texts()
    trial.accounts["grok-test"] = str(config)
    assert not trial.call()["changed"] and not trial.texts()
    marker.unlink()
    unchanged = patch.object(sources, "open_file", side_effect=AssertionError("discarded retained history"))
    with closing(sqlite3.connect(trial.db)) as db, unchanged:
        assert index.refresh(db, trial.accounts, str(trial.root))["changed"]
    assert trial.texts() == ["deletedtoken99"]
    trial.accounts.clear()
    assert "error" in trial.call("query")
    assert trial.call()["changed"] and not trial.texts()
    with closing(sqlite3.connect(trial.db)) as db:
        for table in ("profiles", "inputs", "parts", "sessions", "messages"):
            assert not db.execute(f"SELECT 1 FROM {table}").fetchone()
    for file in trial.db.parent.rglob("*"):
        if file.is_file():
            assert b"deletedtoken99" not in file.read_bytes()


def grok_exports(trial):
    root = str(trial.root)
    key = "grok-test:" + SID
    config = trial.add("grok-test")
    folder = config / "agent-host/sessions" / SID
    folder.mkdir(parents=True)
    meta = folder / "meta.json"
    meta.write_bytes(line(sessionId=SID, workspacePaths=["/repo"], title="Before"))
    log = config / "sessions/%2Frepo/prompt_history.jsonl"
    log.parent.mkdir(parents=True)

    def prompt(text):
        return line(session_id=SID, is_bash=False, prompt=text)

    log.write_bytes(prompt("  First\n"))
    assert trial.call()["changed"]
    answer = "Walrus\n```md\n## User\nliteral\n```\n\n## Details\nParagraph"
    markdown = ("## User\n\nFirst\n\n## Tools\nexcluded\n## Assistant\n\n" + answer
                + "\n\n## Thinking\nexcluded\n").encode()
    with closing(sqlite3.connect(trial.db)) as db:
        ticket = exports.begin(db, root, key)
        assert exports.finish(db, root, ticket, markdown)
        assert not exports.finish(db, root, ticket, b"## User\nObsolete")
        assert trial.hits("ai:literal") == 1 and not trial.hits("you:literal")
        assert not trial.hits("excluded")
        assert trial.texts() == ["  First\n", answer]
        ticket = exports.begin(db, root, key)
        for bad in (None, b"", b"Unknown format", b"## User\n\xff", b"## Assistant\nNo question"):
            assert not exports.finish(db, root, ticket, bad)
        assert not trial.call()["changed"] and trial.texts() == ["  First\n", answer]

        with log.open("ab") as f:
            f.write(prompt("Second") + prompt("\tSecond\n\n"))
        assert not exports.finish(db, root, ticket, b"## User\nObsolete")
        assert trial.call()["changed"]
        expected = ["  First\n", answer, "Second", "\tSecond\n\n"]
        assert trial.texts() == expected
        # Only the first occurrence was exported. The other follows the current project log.
        partial = markdown + b"## User\r\nSecond\r\n"
        assert exports.finish(db, root, exports.begin(db, root, key), partial)
        assert trial.texts() == expected
        meta.write_bytes(line(sessionId=SID, workspacePaths=["/repo"], title="After"))
        assert trial.call()["changed"] and trial.hits("after") == 1
        assert trial.texts() == expected
        log.unlink()
        assert trial.call()["changed"] and trial.texts() == expected[:3]

        ticket = exports.begin(db, root, key)
        wal = folder / "session.sqlite-wal"
        sessions = sources.grok

        def changes_during_export(config, files):
            # Other writers can proceed until the final check and publication.
            with closing(sqlite3.connect(trial.db, timeout=0.1)) as peer:
                peer.execute("BEGIN IMMEDIATE")
                wal.touch()
            yield from sessions(config, files)

        with patch.object(sources, "grok", changes_during_export):
            assert not exports.finish(db, root, ticket, markdown)
        wal.unlink()
        wal.symlink_to(meta)
        assert exports.begin(db, root, key) is None
        wal.unlink()
        assert trial.texts() == expected[:3]

        ticket = exports.begin(db, root, key)
        marker = config.parent / ".removed"
        marker.touch()
        assert not exports.finish(db, root, ticket, markdown)
        assert trial.call()["changed"] and not trial.texts()
        marker.unlink()
        assert trial.call()["changed"] and trial.texts() == expected[:3]
        assert not exports.finish(db, root, ticket, markdown)
        ticket = exports.begin(db, root, key)
        trial.accounts.clear()
        assert "error" in trial.call("query")
        assert not exports.finish(db, root, ticket, markdown)
        assert trial.call()["changed"] and not trial.texts()
    assert b"Walrus" not in trial.db.read_bytes()


def parsing(trial):
    folder = trial.add("codex-test") / "sessions"
    folder.mkdir()
    mirror = line(type="response_item", payload={"type": "message", "role": "user", "content": "request"})
    prompt = line(type="event_msg", payload={"type": "user_message", "id": "id", "message": "request"})
    (folder / "a.jsonl").write_bytes(HEADER + mirror + prompt)
    second = folder / "b.jsonl"
    second.write_bytes(HEADER + prompt + message("request"))
    projects = trial.add("claude-test") / "projects"
    projects.mkdir()
    attachment = {"type": "queued_command", "commandMode": "prompt", "prompt": "queued"}
    queued = line(type="attachment", attachment=attachment)
    (projects / f"{uid(2)}.jsonl").write_bytes(queued + line(type="user", message={"content": "queued"}))
    assert trial.call()["changed"] and trial.texts() == ["queued", "request", "request"]
    second.write_bytes(HEADER + message("Brief: run. Report: here. Coordinator: t1. Mode: build"))
    assert trial.call()["changed"] and trial.texts() == ["queued"]


def antigravity(trial):
    state = trial.add("agy-test") / "antigravity-cli"
    logs = state / "brain" / SID / ".system_generated/logs"
    logs.mkdir(parents=True)
    dbpath = state / "conversation_summaries.db"
    with closing(sqlite3.connect(dbpath)) as db:
        db.execute("""CREATE TABLE conversation_summaries AS SELECT ? AS conversation_id,
                      '["file:///repo"]' AS workspace_uris, 'Title' AS title, '' AS preview,
                      '2026-09-15' AS last_modified_time, 0 AS nesting_depth,
                      '' AS parent_conversation_id, 1 AS step_count""", (SID,))
        db.commit()
    log = logs / "transcript_full.jsonl"
    log.write_bytes(line(type="USER_INPUT", source="USER_EXPLICIT", status="DONE",
                         content="<USER_REQUEST>\nVisible\n</USER_REQUEST>"))
    assert trial.call()["changed"] and trial.texts() == ["Visible"]
    # An automated first prompt can itself begin with an injected rules section.
    worker = "# AGENTS.md instructions\nBrief: run. Report: here. Coordinator: t1. Mode: build"
    visible = log.read_bytes()
    log.write_bytes(line(type="USER_INPUT", source="USER_EXPLICIT", status="DONE", content=worker) + visible)
    assert trial.call()["changed"] and not trial.texts() and not trial.hits("title")
    log.write_bytes(visible)
    assert trial.call()["changed"] and trial.texts() == ["Visible"]
    log.unlink()
    assert trial.call()["changed"] and not trial.texts()
    (state / "conversation_summaries.db-wal").symlink_to(dbpath)
    assert trial.call()["warnings"] and not trial.texts()


def account_reuse(trial):
    folder = trial.add("codex-test") / "sessions"
    folder.mkdir()
    (folder / "first.jsonl").write_bytes(HEADER + message("First"))
    assert trial.call()["changed"] and trial.hits("first") == 1
    other = trial.root / "other"
    other.mkdir()
    trial.accounts["codex-test"] = str(other)
    assert "error" in trial.call("query")
    marker = folder.parent.parent / ".removed"
    marker.touch()
    assert trial.call()["changed"] and not trial.texts()
    marker.unlink()
    assert trial.call()["changed"] and not trial.texts()
    with closing(sqlite3.connect(trial.db)) as db:
        assert not db.execute("SELECT 1 FROM parts").fetchone()
    # A refresh must never adopt or rewrite the other reader's schema.
    with closing(sqlite3.connect(trial.db)) as db:
        db.execute("PRAGMA user_version=1")
    before = trial.db.read_bytes()
    assert "error" in trial.call() and trial.db.read_bytes() == before


if __name__ == "__main__":
    os.umask(0o077)
    for test in (incremental, atomic, revoke, revoke_during_read, grok_exports, parsing, antigravity, account_reuse):
        with tempfile.TemporaryDirectory() as tmp:
            test(Trial(Path(tmp).resolve()))
