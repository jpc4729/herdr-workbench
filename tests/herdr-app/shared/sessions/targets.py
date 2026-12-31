"""Compare terminal matching and resume validation with the Rust helper on test data."""

import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from contextlib import closing
from pathlib import Path

APP = Path(__file__).resolve().parents[2]
READER = APP / "support/search/reader.py"
RUST = APP.parents[1] / "workbench-cli/target/release/workbench-search"
ID = "12345678-abcd-1234-9876-aabbccddeeff"
OTHER = "12345678-abcd-1234-9876-aabbccddee00"


def write(path, *items):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(item) + "\n" for item in items))
    return path


def tool(path, script):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("#!/bin/sh\n" + script + "\n")
    path.chmod(0o700)
    return path


class Trial:
    def __init__(self, root):
        self.root = root
        self.bin = root / "bin"
        self.project = root / "demo"
        self.project.mkdir()
        self.cwd = str(self.project)
        self.db = root / "cache/workbench-search/trial.sqlite3"
        self.env = {"WORKBENCH_ROOT": str(root), "HOME": str(root), "TMPDIR": str(root), "PATH": str(self.bin)}
        self.profiles = root / "profiles"
        self.profiles.touch()
        self.launcher = tool(self.bin / "workbench", """
[ "$#" = 1 ] && [ "$1" = --recovery-accounts ] || exit 64
exec /bin/cat "$WORKBENCH_ROOT/profiles"
""")
        self.stub = tool(self.bin / "lsof", """
[ "$1" = -nP ] || exit 64
case "$2" in
    -a) [ "$3" = -p ] && [ "$4" = 72 ] && [ "$5" = -Fn ] || exit 64
        exec /bin/cat "$WORKBENCH_ROOT/open" ;;
    -t) [ "$3" = -- ] || exit 64
        [ -f "$WORKBENCH_ROOT/busy" ] && exit 0
        [ ! -f "$WORKBENCH_ROOT/warning" ] || echo warning >&2
        exit 1 ;;
    *) exit 64 ;;
esac
""")

    def add(self, profile):
        config = self.root / "accounts" / profile / "config"
        config.mkdir(parents=True)
        with self.profiles.open("a") as out:
            out.write(f"{profile}\t{config}\n")
        return config

    def run(self, request, rust=False):
        cmd = [RUST] if rust else [sys.executable, "-I", "-S", "-B", READER]
        result = subprocess.run(cmd, input=json.dumps(request).encode(), cwd=self.project, env=self.env,
                                check=True, timeout=12, capture_output=True)
        assert not result.stderr
        return json.loads(result.stdout)

    def refresh(self):
        for rust in (True, False):
            result = self.run({"op": "refresh"}, rust)
            assert "error" not in result and result["changed"]

    def compare(self, request):
        old = self.run(request, True)
        new = self.run(request)
        assert old == new, (request["op"], old, new)
        return new

    def active(self, pane, *paths):
        (self.root / "open").write_text("".join(f"n{path}\n" for path in paths))
        return self.compare({"op": "identify", "live": [pane]})["live"][0]

    def validate(self, profile, error=False):
        result = self.compare({"op": "validate", "key": f"{profile}:{ID}"})
        if error:
            assert "error" in result
        else:
            assert result["argv"] == [str(self.launcher), "--account-helper", profile, "recover", ID]
        return result


def claude(f):
    config = f.add("claude-test")
    second = f.add("claude-second")
    log = write(config / "projects/test" / f"{ID}.jsonl",
                {"type": "user", "sessionId": ID, "cwd": f.cwd, "message": {"content": "Hello"}})
    f.refresh()
    f.validate("claude-test")
    for name in ("busy", "warning"):
        marker = f.root / name
        marker.touch()
        f.validate("claude-test", error=True)
        marker.unlink()
    marker = config.parent / ".removing"
    marker.touch()
    assert "was removed" in f.validate("claude-test", error=True)["error"]
    marker.unlink()
    pane = {"tool": "claude", "cwd": f.cwd, "pid": 72, "id": OTHER, "profile": "claude-second"}
    record = {"pid": 72, "sessionId": ID, "cwd": f.cwd}
    write(config / "sessions/72.json", record)
    assert f.active(pane)["profile"] == "claude-test"
    request = {"op": "validate", "key": "claude-test:" + ID}
    # The isolated trial never probes a system PID and rejects even stale markers.
    assert "error" in f.run(request)
    write(second / "sessions/72.json", record)
    assert f.active(pane)["id"] == ""
    (config / "sessions/72.json").unlink()
    write(log, {"type": "user", "sessionId": OTHER, "cwd": f.cwd, "message": {"content": "Changed"}})
    f.validate("claude-test", error=True)


def codex(f):
    config = f.add("codex-test")
    second = f.add("codex-second")
    meta = {"type": "session_meta", "payload": {"source": "cli", "id": ID, "cwd": f.cwd}}
    log = write(config / "sessions" / f"rollout-a-{ID}.jsonl", meta,
                {"type": "event_msg", "payload": {"type": "user_message", "message": "Check this"}})
    old = write(second / "sessions" / f"rollout-b-{OTHER}.jsonl",
                {"type": "session_meta", "payload": {"id": OTHER, "cwd": f.cwd, "source": "vscode"}})
    f.refresh()
    f.validate("codex-test")
    pane = {"tool": "codex", "cwd": f.cwd, "pid": 72, "terminal": "remote/t3", "terminalPid": 82, "created": 22}
    assert f.active(pane, log)["id"] == ID
    assert f.active(dict(pane, id=ID), old)["id"] == OTHER
    assert f.active(pane, log, old)["profile"] == ""
    assert f.active(dict(pane, cwd="wrong"), log)["id"] == ""
    snapshot = f.root / "state/workbench/recovery/t3.json"
    record = {"terminal": "t3", "pid": 82, "created_ms": 22, "tool": "codex", "cwd": f.cwd,
                  "socket": str(f.root / "run/hc.sock"), "file": str(log), "id": ID}
    write(snapshot, record)
    request = {"op": "query", "live": [dict(pane, state="running")], "state": "running"}
    for stamp in (22, 23):
        request["live"][0]["created"] = stamp
        results = [f.run(request, rust)["rows"][0] for rust in (False, True)]
        assert results[0]["key"] == results[1]["key"] == ("codex-test:" + ID if stamp == 22 else "live:remote/t3")
    request = {"op": "validate", "key": "codex-test:" + ID}
    f.stub.rename(f.bin / "other")
    f.stub.symlink_to(f.bin / "other")
    assert "error" in f.run(request)
    f.stub.unlink()
    (f.bin / "other").rename(f.stub)
    with closing(sqlite3.connect(f.db)) as db:
        db.execute("PRAGMA user_version=1")
        assert "error" in f.run(request)
        db.execute("PRAGMA user_version=2")
    original = f.profiles.read_text()
    f.profiles.write_text(original + f"codex-alias\t{config}\n")
    assert "error" in f.run(request)
    f.profiles.write_text(original)
    settings = write(config / "config.toml")
    alias = second / "config.toml"
    os.link(settings, alias)
    assert "error" in f.run(request)
    alias.unlink()
    log.write_text(log.read_text() + "\n")
    assert "error" in f.run(request)
    log.unlink()
    log.symlink_to(old)
    f.validate("codex-test", error=True)


def adapters(f):
    state = f.add("agy-test") / "antigravity-cli"
    conversation = write(state / "conversations" / f"{ID}.db")
    with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
        db.execute("""CREATE TABLE conversation_summaries AS SELECT ? conversation_id,
            ? workspace_uris, 'Example' title, '' preview, '2026-01-01' last_modified_time,
            'CASCADE_RUN_STATUS_IDLE' status, 0 not_fully_idle, 0 killed,
            0 nesting_depth, '' parent_conversation_id, 2 step_count""",
                   (ID, json.dumps([f.project.as_uri()])))
        db.commit()
    grok = f.add("grok-test") / "agent-host/sessions" / ID
    session = write(grok / "session.sqlite")
    write(grok / "meta.json", {"sessionId": ID, "workspacePaths": [f.cwd], "isArchived": False, "title": "Example"})
    f.refresh()
    # Presence suffices for validation. The trial must never call a provider.
    provider = tool(f.bin / "grok", ': > "$WORKBENCH_ROOT/started"; exit 1')
    for name, file in (("agy", conversation), ("grok", session)):
        pane = {"tool": name, "cwd": f.cwd, "pid": 72, "id": OTHER}
        assert f.active(pane, file)["id"] == ID
        assert f.active(pane)["id"] == ""
        f.validate(name + "-test")
    assert not (f.root / "started").exists()
    provider.unlink()
    f.validate("grok-test", error=True)


def references(f):
    # Only the index that owns a turn can supply its revision. Verify the
    # same hit through each reader, then try to reuse it after either changes.
    config = f.add("claude-test")
    log = config / "projects/test" / f"{ID}.jsonl"

    def prompt(text):
        return {"type": "user", "sessionId": ID, "cwd": f.cwd, "message": {"content": text}}

    write(log, prompt("Start"), prompt("A needle in a haystack"))
    f.refresh()
    query = {"op": "query", "q": "needle"}
    fresh, = f.run(query)["rows"]
    saved, = f.run(query, True)["rows"]
    assert "turn" not in fresh and "sessionRevision" not in fresh
    reference = {name: saved.pop(name) for name in ("turn", "sessionRevision")}
    assert fresh == saved
    target = {name: fresh[name] for name in ("key", "role", "at", "anchor")}
    checked = dict(op="read", **target, **reference, single=True)
    assert "error" in f.run(checked)
    turn, = f.run(checked, True)["messages"]
    assert turn["text"] == "A needle in a haystack" and turn["anchor"] == fresh["anchor"]

    write(log, prompt("Start"), prompt("A new needle at the same position"))
    assert f.run({"op": "refresh"})["changed"]
    assert "error" in f.run(dict(op="read", **target))
    changed, = f.run(query)["rows"]
    assert changed["anchor"] != turn["anchor"]
    assert "error" in f.run(dict(checked, anchor=changed["anchor"]), True)
    assert f.run({"op": "refresh"}, True)["changed"]
    assert "error" in f.run(checked, True)


if __name__ == "__main__":
    os.umask(0o077)
    for case in (claude, codex, adapters, references):
        with tempfile.TemporaryDirectory() as tmp:
            case(Trial(Path(tmp).resolve()))
