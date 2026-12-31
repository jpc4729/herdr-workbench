"""Exercise the standalone candidate on private, synthetic copies of one search index."""

import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from pathlib import Path

APP = Path(__file__).resolve().parents[2]
READER = APP / "support/search/reader.py"
RUST = APP.parents[1] / "workbench-cli/target/release/workbench-search"
ID = "01234567-89ab-cdef-0123-456789abcdef"
CLAUDE = "claude-test:" + ID
CODEX = "codex-test:" + ID
LONG = "🪶" * 18_000 + " needle " + "é" * 40_000


def seed(path, project):
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
            PRAGMA user_version=1;
            CREATE TABLE parts(key);
            CREATE TABLE sessions(key PRIMARY KEY,tool,profile,id,cwd,name,time,path);
            CREATE TABLE messages(key,at,role,text,UNIQUE(key,at));
            CREATE VIRTUAL TABLE docs USING fts5(text,content=messages,prefix='2 3');
            CREATE VIRTUAL TABLE titles USING fts5(name,content=sessions,columnsize=0);
            CREATE TABLE insight_state(version,generation);
            CREATE TABLE insight_changes(key);
            CREATE TABLE insight_sessions(key,revision,messages,prompts,stale,ordered);
            CREATE TABLE insight_turns(key,at,turn,origin);
            INSERT INTO insight_state VALUES(3,'generation');
        """)
        for key, name, cwd, stamp, messages in (
            (CLAUDE, "Zulu", str(project), 20, [
                ("user", "First"), ("assistant", "Quick reply"), ("user", "Quick café plan"),
                ("user", LONG), ("assistant", "Last"),
            ]),
            (CODEX, "Quick start", str(project) + "2", 10, [("assistant", "quick guide")]),
        ):
            profile, sid = key.split(":")
            tool = profile.split("-")[0]
            db.execute("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?)",
                       (key, tool, profile, sid, cwd, name, stamp, "unused"))
            db.execute("INSERT INTO insight_sessions VALUES(?,?,?,?,0,1)",
                       (key, tool + "-revision", len(messages), sum(role == "user" for role, _ in messages)))
            for index, (role, text) in enumerate(messages):
                db.execute("INSERT INTO messages VALUES(?,?,?,?)", (key, index, role, text))
                db.execute("INSERT INTO insight_turns VALUES(?,?,?,?)", (key, index, f"{tool}-{index}", key))
        db.execute("INSERT INTO docs(docs) VALUES('rebuild')")
        db.execute("INSERT INTO titles(titles) VALUES('rebuild')")
        db.commit()


class Fixture:
    def __init__(self, folder):
        self.home = folder / "home"
        self.project = self.home / "test project"
        self.project.mkdir(parents=True)
        self.old = folder / "old"
        self.new = folder / "new #1"
        self.cache = self.new / "cache/workbench-search"
        self.db = self.cache / "trial.sqlite3"
        self.accounts = self.new / "accounts"
        lines = []
        for profile in ("claude-test", "codex-test"):
            config = self.accounts / profile / "config"
            config.mkdir(parents=True)
            lines.append(f"{profile}\t{config}\n")
        for root in (self.old, self.new):
            (root / "cache/workbench-search").mkdir(parents=True)
            (root / "profiles").write_text("".join(lines))
        launcher = self.old / "bin/workbench"
        launcher.parent.mkdir()
        launcher.write_text('#!/bin/sh\n[ "$1" = --recovery-accounts ] || exit 64\n'
                            'exec /bin/cat "$WORKBENCH_ROOT/profiles"\n')
        launcher.chmod(0o700)
        seed(self.db, self.project)
        shutil.copyfile(self.db, self.old / "cache/workbench-search/index.sqlite3")

    def run(self, root, request):
        command = [RUST] if root == self.old else [sys.executable, "-I", "-S", "-B", READER]
        env = {"WORKBENCH_ROOT": str(root), "HOME": str(self.home), "PATH": "", "TMPDIR": str(self.home)}
        result = subprocess.run(command, input=json.dumps(request).encode(), capture_output=True,
                                cwd=self.home, env=env, timeout=10, check=True)
        assert not result.stderr
        return json.loads(result.stdout)

    def compare(self, request, error=False):
        # The comparison includes hidden page revisions, anchors and bound cursors.
        expected = self.run(self.old, request)
        actual = self.run(self.new, request)
        assert ("error" in expected) == error, expected.get("error")
        assert json.dumps(actual, sort_keys=True) == json.dumps(expected, sort_keys=True), request.get("op")
        return actual

    def query(self, q="", **kwargs):
        return self.compare(dict(op="query", q=q, **kwargs))


def search(f):
    page = f.query("qui", limit=1)
    assert page["more"] and page["rows"][0]["key"] == CODEX
    other = f.query("qui", limit=1, offset=1)
    assert page["revision"] == other["revision"] and not other["more"]
    hit = other["rows"][0]
    assert hit["key"] == CLAUDE and hit["at"] == 2 and hit["count"] == 2
    assert f.query('you:"quick cafe"')["counts"]["all"] == 1
    assert not f.query('"quick caf"')["rows"]
    assert f.query("ai: tool:claude")["rows"][0]["count"] == 2
    assert f.query('repo:"test project/" is:saved')["counts"]["all"] == 1
    for order in ("recent", "name", "oldest", "closed"):
        f.query(sort=order, closed={CODEX: 4_000_000_000_000})
    assert f.query("after:0d", closed={CODEX: 4_000_000_000_000})["rows"][0]["gone"]


def live(f):
    f.query(live=[None, 4, []])
    sessions = f.accounts / "claude-test/config/sessions"
    sessions.mkdir()
    (sessions / "42.json").write_text(json.dumps({"pid": 42, "sessionId": ID, "cwd": str(f.project)}))
    pane = {"terminal": "t1", "tool": "claude", "cwd": str(f.project), "name": "Résumé", "state": "blocked",
                "time": 40, "profile": "claude-test", "id": ID}
    # A forged account cannot attach a live pane to a saved row.
    assert f.query("resume", live=[pane])["rows"][0]["key"] == "live:t1"
    panes = [dict(pane, pid=42), dict(pane, pid=42, terminal="t2", state="running")]
    merged = f.query("Zulu", live=panes, state="blocked")["rows"][0]
    assert merged["key"] == CLAUDE and merged["savedTime"] == 20 and merged["time"] == 40
    assert f.query("is:running", live=panes)["rows"][0]["key"] == "live:t2"
    assert f.query("is:saved", live=panes)["counts"]["all"] == 1


def reading(f):
    hit = f.query("needle")["rows"][0]
    assert hit["byte"] == len(LONG.partition("needle")[0].encode())
    request = {name: hit[name] for name in ("key", "at", "anchor", "byte")}
    request.update(op="read", prompts=True)
    center = f.compare(request)
    pages = [center]
    for direction in ("prev", "next"):
        page = center
        while page.get(direction):
            assert len(pages) < 10
            page = f.compare(dict(request, cursor=page[direction]))
            pages.insert(0 if direction == "prev" else len(pages), page)
    assert "".join(m["text"] for page in pages for m in page["messages"] if m["at"] == 3) == LONG
    f.compare(dict(request, anchor="wrong"), error=True)
    f.compare(dict(request, offset=10))
    f.compare(dict(request, cursor="bad"))
    request.update({name: hit[name] for name in ("sessionRevision", "turn", "role")})
    verified = f.compare(request)
    cursor = verified["next"]
    f.compare(dict(request, cursor=cursor))
    f.compare(dict(request, cursor=dict(cursor, byte=0)), error=True)
    f.compare(dict(request, cursor="bad"), error=True)
    f.compare(dict(request, turn="wrong"), error=True)
    f.compare(dict(request, single=True, copy=True))
    f.compare(dict(request, sessionRevision="old"), error=True)


def safety(f):
    # A bad memo record must never change a response or let a stale read through.
    original = f.query("needle")
    hit = original["rows"][0]
    cache = f.cache / "tokens.bin"
    cache.write_bytes(b"x" * cache.stat().st_size)
    assert f.query("needle") == original
    cache.unlink()
    cache.symlink_to(f.db)
    request = {"op": "query", "q": "needle"}
    assert "error" in f.run(f.new, request)
    cache.unlink()
    for path in (f.cache / "bytecode/link", f.cache / "trial.sqlite3-journal"):
        path.symlink_to(f.db)
        assert "error" in f.run(f.new, request)
        path.unlink()
    assert "error" in f.run(f.new, {"op": "refresh"})
    with closing(sqlite3.connect(f.db)) as db:
        db.execute("DROP TABLE titles")
    assert f.query("start")["rows"][0]["key"] == CODEX
    with closing(sqlite3.connect(f.db)) as db:
        db.execute("INSERT INTO insight_changes VALUES(?)", (CLAUDE,))
        db.execute("UPDATE sessions SET time=time+1")
        db.execute("UPDATE messages SET text=? WHERE key=? AND at=?", (LONG + "!", CLAUDE, hit["at"]))
        db.execute("INSERT INTO docs(docs) VALUES('rebuild')")
        db.commit()
    changed = f.run(f.new, request)
    assert changed["revision"] != original["revision"]
    assert changed["rows"][0]["anchor"] != hit["anchor"]
    assert "sessionRevision" not in changed["rows"][0]
    stale = {"op": "read", "key": CLAUDE, "at": hit["at"], "anchor": hit["anchor"]}
    assert "error" in f.run(f.new, stale)
    assert "error" in f.run(f.new, {"op": "read", "key": CLAUDE, "sessionRevision": "claude-revision"})
    for name in (".removing", ".removed"):
        marker = f.accounts / "claude-test" / name
        marker.touch()
        assert "error" in f.run(f.new, request)
        assert "error" in f.run(f.new, {"op": "read", "key": CLAUDE})
        marker.unlink()
    (f.new / "profiles").write_text("")
    assert "error" in f.run(f.new, request)
    f.db.rename(f.cache / "copy.sqlite3")
    assert f.run(f.new, request)["rows"] == []
    assert not f.db.exists()


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as directory:
        fixture = Fixture(Path(directory).resolve())
        search(fixture)
        live(fixture)
        reading(fixture)
        safety(fixture)
