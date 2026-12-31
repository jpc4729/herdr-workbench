"""Exercise the real Accounts command on a private pty, without starting Herdr."""

import base64
import errno
import hashlib
import json
import os
import runpy
import select
import socketserver
import stat
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from uuid import UUID

# Make the child the pty's session leader, as it is under hc run --keep.
CHILD = """
import fcntl, os, sys, termios
fcntl.ioctl(0, termios.TIOCSCTTY, 0)
os.execv(sys.executable, [sys.executable, "-I", *sys.argv[1:]])
"""
TOKEN = "test-token"


@contextmanager
def terminal(f, *args, pending=False, **changes):
    master, slave = os.openpty()
    try:
        proc = subprocess.Popen([sys.executable, "-I", "-c", CHILD, f.script, *args], cwd=f.project,
                                env=f.env | changes, stdin=slave, stdout=slave, stderr=subprocess.PIPE,
                                start_new_session=True)
        os.close(slave)
        slave = None
        try:
            if pending:
                os.write(master, b"unfinished")
            yield proc, master
        finally:
            os.close(master)
            if proc.poll() is None:
                proc.kill()
            proc.wait()
            proc.stderr.close()
    finally:
        if slave is not None:
            os.close(slave)
            os.close(master)


def finish(proc, master, *, exec_failure=False):
    deadline = time.monotonic() + 10
    frame = b""
    while select.select([master], [], [], max(0, deadline - time.monotonic()))[0]:
        try:
            chunk = os.read(master, 16384)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        frame += chunk
    _, error = proc.communicate(timeout=1)
    if exec_failure:
        assert proc.returncode == 1 and error.startswith(b"workbench: "), error
        return frame
    if proc.returncode:
        assert proc.returncode == 1 and error.startswith(b"workbench: "), error
        assert b"\033" not in frame and b"Traceback" not in error
        return None
    assert not error.startswith(b"workbench: "), error
    return frame, error.decode().splitlines()


def report(f, frame, key, name, pid):
    assert frame.startswith(b"\033]7577;") and frame.endswith(b"\007")
    body, mac = frame[7:-1].split(b":mac=")
    assert mac == hashlib.sha256(body + b":" + TOKEN.encode()).hexdigest().encode()
    pairs = dict(pair.split("=", 1) for pair in body.decode("ascii").split(":"))
    assert set(pairs) == {"pid", "time", "argv", "cwd"} and pairs["pid"] == str(pid)
    assert base64.b64decode(pairs["cwd"], validate=True).decode() == str(f.project)
    command = [base64.b64decode(v, validate=True).decode() for v in pairs["argv"].split(",")]
    assert command == [sys.executable, "-ISB", str(f.script), "restore", name, key, str(pid)], command
    return command[3:]


def check(f):
    # Only the terminal socket can answer. An inherited HC_SOCKET may belong
    # to a different Core. Match the launcher's request ID to its own PID.
    endpoint = f.home.parent / "hc.sock"
    changes = {}

    class Query(socketserver.StreamRequestHandler):
        def handle(self):
            call = json.loads(self.rfile.readline())
            assert call["method"] == "terminal.get"
            terminal = {"address": call["params"]["terminal"], "pid": call["id"], "parent": None,
                        "state": "live", "keep": True, "created_ms": 123}
            reply = {"jsonrpc": "2.0", "id": call["id"], "result": terminal | changes}
            self.wfile.write((json.dumps(reply) + "\n").encode())

    with socketserver.UnixStreamServer(str(endpoint), Query) as core:
        thread = threading.Thread(target=core.serve_forever, args=(0.05,))
        thread.start()
        try:
            f.env.update(HC_TERMINAL_SOCKET=str(endpoint), HC_SOCKET=str(f.home / "other.sock"))
            check_terminal(f, changes)
        finally:
            core.shutdown()
            thread.join()


def check_terminal(f, changes):
    name = "claude-test"
    account = f.add(name)
    config = account / ".claude"
    other = f.add("claude-other")
    f.env.update(OSC7577_TOKEN=TOKEN, HC_SCOPE="trial", HC_TERMINAL_ID="t1")
    f.project = f.project.rename(f.home / "project '$(touch BAD); &")
    program = Path(f.env["PATH"]) / "claude"
    identity = config / ".claude.json"
    user = {"accountUuid": "trial", "organizationUuid": "team"}
    identity.write_text(json.dumps({"oauthAccount": user}))
    program.write_text('#!/bin/sh\nprintf "%s\\n" "$#" "$@" >&2\n')
    with terminal(f, "start", name) as (proc, master):
        frame, args = finish(proc, master)
        pid = proc.pid
    if not os.access("/usr/sbin/lsof" if sys.platform == "darwin" else "/usr/bin/lsof", os.X_OK):
        assert not frame and args[0] == "0"
        print("skipped: no system lsof for native terminal recovery")
        return
    count, flag, key = args
    assert count == "2" and flag == "--session-id" and UUID(key).version == 4
    restore = report(f, frame, key, name, pid)
    (slot,) = (f.root / "state/workbench/kept").iterdir()
    assert stat.S_IMODE(slot.stat().st_mode) == 0o600 and key not in slot.read_text()

    def refused(*args, **kwargs):
        with terminal(f, *(args or restore), **kwargs) as pair:
            assert finish(*pair) is None

    def unchanged(args, expected):
        with terminal(f, *args) as pair:
            frame, argv = finish(*pair)
        assert not frame and argv[0] == str(len(expected))
        if expected:
            assert argv[1:] == expected

    linked = f.home / ".claude"
    linked.mkdir()
    f.add("claude-linked", linked)
    unchanged(["start", "claude-linked"], [])
    for component in ("workbench", "workbench-core", "workbench-recovery.py"):
        path = f.root / "bin" / component
        path.touch()
        unchanged(["start", name], [])
        refused()
        path.unlink()
    unchanged(["resume", name, key], ["--resume", key])
    for args in (["--resume", key], ["--continue"], ["--session-id", key], ["--", "prompt"]):
        (account / "options.json").write_text(json.dumps(args))
        unchanged(["start", name], args)
        refused()
    (account / "options.json").unlink()
    unsafe = f.project.rename(f.home / "control\033]0;title\007")
    original, f.project = f.project, unsafe
    unchanged(["start", name], [])
    f.project = unsafe.rename(original)

    history = config / "projects/test" / f"{key}.jsonl"
    history.parent.mkdir(parents=True)
    row = {"type": "user", "message": {"role": "user", "content": "test"}, "sessionId": key, "cwd": str(f.project)}
    session = config / f"sessions/{pid}.json"
    session.parent.mkdir()
    data = {"kind": "interactive", "entrypoint": "cli", "pid": pid, "cwd": str(f.project), "sessionId": key}
    session.write_text(json.dumps(data))
    refused()  # no saved data yet
    decoy = other / ".claude/projects/test" / history.name
    decoy.parent.mkdir(parents=True)
    decoy.write_text(json.dumps(row))
    refused()  # the same ID in a different account
    history.symlink_to(decoy)
    refused()
    history.unlink()
    for bad in ("", "{}", "invalid", json.dumps({"type": "ai-title", "sessionId": key}),
                json.dumps(row | {"sessionId": "other"}), json.dumps(row | {"cwd": "/wrong"}),
                json.dumps(row | {"isSidechain": True})):
        history.write_text(bad)
        refused()
    for content in ({"invalid": "test"}, 1, True, " ", [{"type": "text", "text": 1}],
                    [{"type": "text", "text": " "}], [{"type": "tool_result", "text": "not a prompt"}]):
        history.write_text(json.dumps(row | {"message": {"role": "user", "content": content}}))
        refused()
    history.write_text(json.dumps(row) + "\n")
    duplicate = history.parent.parent / "another" / history.name
    duplicate.parent.mkdir()
    duplicate.write_text(history.read_text())
    refused()
    duplicate.unlink()
    for parent in (history.parent, history.parent.parent, session.parent):
        parent.chmod(0o777)
        refused()
        parent.chmod(0o700)
    session.unlink()
    refused()
    session.write_text(json.dumps(data | {"sessionId": "switched"}))
    refused()
    session.write_text(json.dumps(data))
    # A PID from a previous boot can now belong to another user. Simulate
    # the permission failure without probing any unrelated process.
    stale = session.with_name("1.json")
    stale.write_text(json.dumps(data | {"pid": 1}))
    check_session = runpy.run_path(str(f.script))["check_session"]
    with patch("os.getcwd", return_value=str(f.project)), patch("os.kill", side_effect=PermissionError):
        check_session(config, key, pid)
    stale.unlink()
    busy = session.with_name(f"{os.getpid()}.json")
    busy.write_text(json.dumps(data | {"pid": os.getpid()}))
    refused()
    busy.unlink()
    with history.open("rb"):
        refused()
    saved = f.project.rename(f.home / "saved-project")
    f.project.mkdir()
    refused()
    f.project.rmdir()
    saved.rename(f.project)
    for bad in ({"keep": False}, {"parent": "t9"}, {"machine": "remote"},
                {"address": "t9"}, {"state": "finished"}, {"pid": 1}):
        changes.update(bad)
        unchanged(["start", name], [])
        refused()
        changes.clear()
    changes.update(created_ms=456)
    refused()
    changes.clear()
    refused(HC_TERMINAL_SOCKET=str(f.home / "missing.sock"))
    refused(pending=True)
    refused(HC_TERMINAL_ID="t2")
    refused("restore", other.name, key, str(pid))
    for change in ({"accountUuid": "other"}, {"organizationUuid": "other"}):
        identity.write_text(json.dumps({"oauthAccount": user | change}))
        refused()
    identity.unlink()
    refused()
    unchanged(["start", name], [])
    identity.write_text(json.dumps({"oauthAccount": user}))
    login = account / ".ready"
    first = login.rename(account / "saved")
    login.touch()
    refused()
    login.unlink()
    first.rename(login)

    # A relogin invalidates the old command even if the original file returns.
    refused()
    with terminal(f, "start", name) as (proc, master):
        frame, args = finish(proc, master)
        pid = proc.pid
    assert args[2] != key
    key = args[2]
    restore = report(f, frame, key, name, pid)
    history = history.with_name(key + ".jsonl")
    blocks = [{"type": "text", "text": "test"}]
    history.write_text(json.dumps(row | {"sessionId": key, "message": {"role": "user", "content": blocks}}) + "\n")
    session.with_name(f"{pid}.json").write_text(json.dumps(data | {"sessionId": key, "pid": pid}))

    # Even concurrent attempts before the provider writes another session
    # record may invoke it only once. The accepted attempt re-arms recovery.
    with terminal(f, *restore) as one, terminal(f, *restore) as two:
        results = [(pair[0].pid, finish(*pair)) for pair in (one, two)]
    ((next_pid, (frame, args)),) = [(pid, result) for pid, result in results if result]
    assert args == ["2", "--resume", key]
    report(f, frame, key, name, next_pid)
    refused()
    assert not (f.project / "BAD").exists()

    # A failed exec must leave no command armed, no claim on disk and
    # no owner held up by a lock. Even an old claim gets a grace period
    # starting at the observation of its dead process.
    os.utime(slot, (0, 0))
    working = program.read_text()
    program.write_text("invalid executable")
    with terminal(f, "start", name, HC_TERMINAL_ID="t2") as (proc, master):
        output = finish(proc, master, exec_failure=True)
        set_frame, clear, end = output.split(b"\007")
        assert set_frame.startswith(b"\033]7577;") and clear.startswith(b"\033]7577;") and not end
        body, mac = clear[7:].split(b":mac=")
        assert body.startswith(f"pid={proc.pid}:".encode()) and body.endswith(b":clear=1")
        assert mac == hashlib.sha256(body + b":" + TOKEN.encode()).hexdigest().encode()
    assert list(slot.parent.iterdir()) == [slot] and slot.stat().st_mtime > 0
    program.write_text(working)
    live = slot.parent / ("a" * 64)
    live.write_text(f"{os.getpid():010} " + "b" * 64)
    invalid = slot.parent / ("b" * 64)
    invalid.write_text("unrelated")
    linked = slot.parent / ("c" * 64)
    linked.symlink_to(live)
    for old in (slot, live, invalid):
        os.utime(old, (0, 0))
    with terminal(f, "start", name, HC_TERMINAL_ID="t3") as pair:
        assert finish(*pair)[1][1] == "--session-id"
    assert not slot.exists() and live.exists() and linked.is_symlink() and invalid.read_text() == "unrelated"
