"""Identify active test terminals and validate a resume without starting it."""

import json
import os
import re
import sqlite3
import stat
from contextlib import closing

import sources
from query import field, removed, unsigned

UNSAFE = "Check the session, its owner and folder. It may already be open."


def identify(root, accounts, panes, verify):
    for pane in panes:
        if not isinstance(pane, dict):
            continue
        tool = field(pane, "tool")
        match = None
        try:
            if tool == "claude":
                match = _claude(accounts, pane)
            elif verify and tool in ("codex", "agy", "grok"):
                match = _foreground(root, accounts, pane)
            elif tool in ("codex", "agy"):
                match = _snapshot(root, accounts, pane)
        except (OSError, ValueError, RecursionError):
            pass
        if match and not removed(root, match[0]):
            pane["profile"], pane["id"] = match
        else:
            pane["profile"] = ""
            if verify:
                pane["id"] = ""
    return panes


def validate(db, root, accounts, key):
    try:
        result = db.execute(
            "SELECT tool,profile,id,cwd,name,time,path FROM sessions WHERE key=?", (key,)
        ).fetchone()
        if not result:
            return {"error": UNSAFE}
        tool, profile, sid, cwd, name, stamp, path = result
        if (not re.fullmatch(r"(claude|codex|agy|grok)-[a-z0-9_-]+", profile)
                or not sources.uid(sid) or key != profile + ":" + sid or tool != profile.split("-")[0]):
            return {"error": UNSAFE}
        if removed(root, profile):
            return {"error": f"{profile} was removed, or its removal is not finished. "
                             "Open Accounts to connect it again."}
        config = accounts.get(profile)
        source = db.execute("SELECT root,hidden FROM profiles WHERE profile=?", (profile,)).fetchone()
        if (not config or source != (config, 0) or not sources.folder(cwd)
                or not os.path.isdir(cwd) or os.path.realpath(cwd) != cwd):
            return {"error": UNSAFE}
        # A split log or two profiles pointing to one home cannot establish a unique owner.
        if (sum(value == config for value in accounts.values()) != 1
                or db.execute("SELECT source FROM parts WHERE key=?", (key,)).fetchall() != [(path,)]):
            return {"error": UNSAFE}
        files = _resume_files(db, root, config, tool, profile, sid, cwd, path)
        before = [_mark(file) for file in files]
        launcher = _executable(root, "workbench")
        status = _lsof(root, ["-nP", "-t", "--", *files])
        if (status.returncode != 1 or status.stdout or status.stderr or removed(root, profile)
                or files != _resume_files(db, root, config, tool, profile, sid, cwd, path)
                or before != [_mark(file) for file in files] or not os.path.isdir(cwd)
                or os.path.realpath(cwd) != cwd):
            return {"error": UNSAFE}
        row = {"key": key, "tool": tool, "profile": profile, "id": sid, "cwd": cwd, "name": name, "time": stamp,
                   "nameMatch": False, "role": "name", "count": 0, "at": 0, "excerpt": ""}
        return {"row": row, "argv": [launcher, "--account-helper", profile, "recover", sid]}
    except (OSError, ValueError, RecursionError, sqlite3.Error):
        return {"error": UNSAFE}


def _mark(path):
    parent, name = os.path.split(path)
    with sources.directory(parent) as fd:
        mark = sources.stamp(os.stat(name, dir_fd=fd, follow_symlinks=False))
    if not mark:
        raise PermissionError
    return mark


def _small(path):
    mark = _mark(path)
    if mark[-1] > 16384 or os.lstat(path).st_mode & 0o077:
        raise ValueError("unsafe record")
    with sources.open_file(path, mark) as stream:
        value = json.load(stream)
    if isinstance(value, dict):
        return value
    raise ValueError("invalid record")


def _executable(root, name):
    info = os.lstat(root + "/bin")
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or info.st_mode & 0o022:
        raise PermissionError
    path = root + "/bin/" + name
    _mark(path)
    info = os.lstat(path)
    if not info.st_mode & 0o100 or info.st_mode & 0o022:
        raise PermissionError
    return path


def _lsof(root, args):
    # Only the fixture's stub may be run. Never fall back to a system command.
    import subprocess

    helper = _executable(root, "lsof")
    try:
        return subprocess.run([helper, *args], stdin=subprocess.DEVNULL, capture_output=True,
                              cwd=root, env={"PATH": "", "WORKBENCH_ROOT": root}, timeout=3, check=False)
    except subprocess.TimeoutExpired as exc:
        raise OSError("busy check timed out") from exc


def _claude(accounts, pane):
    pid = unsigned(pane.get("pid"))
    if not pid or not field(pane, "cwd"):
        return None
    matches = []
    for profile, config in accounts.items():
        if not profile.startswith("claude-"):
            continue
        try:
            record = _small(f"{config}/sessions/{pid}.json")
        except FileNotFoundError:
            continue
        sid = field(record, "sessionId")
        if (unsigned(record.get("pid")) == pid and record.get("cwd") == pane["cwd"]
                and sources.uid(sid) and field(record, "kind") in ("", "interactive")
                and field(record, "entrypoint") in ("", "cli")):
            matches.append((profile, sid))
    return matches[0] if len(matches) == 1 else None


def _foreground(root, accounts, pane):
    pid = unsigned(pane.get("pid"))
    if not pid or pid > 2_147_483_647:
        return None
    result = _lsof(root, ["-nP", "-a", "-p", str(pid), "-Fn"])
    if result.returncode or result.stderr:
        return None
    matches = set()
    for line in result.stdout.decode().splitlines():
        if line.startswith("n"):
            pair = _open_session(accounts, pane, line[1:])
            if pair:
                matches.add(pair)
    return matches.pop() if len(matches) == 1 else None


def _snapshot(root, accounts, pane):
    terminal = field(pane, "terminal").rsplit("/", 1)[-1]
    if (not re.fullmatch("t[a-zA-Z0-9]*", terminal)
            or not unsigned(pane.get("terminalPid")) or not unsigned(pane.get("created"))):
        return None
    socket = root + "/run/hc.sock"
    current = os.environ.get("HC_SOCKET", socket)
    if current != socket and not (current.startswith(root + "/state/herdr-core/") and sources.folder(current)):
        return None
    path = root + "/state/workbench/recovery/" + terminal + ".json"
    record = _small(path)
    sid = field(record, "id")
    if (stat.S_IMODE(os.lstat(path).st_mode) != 0o600 or record.get("terminal") != terminal
            or unsigned(record.get("pid")) != pane["terminalPid"]
            or unsigned(record.get("created_ms")) != pane["created"]
            or record.get("tool") != pane["tool"] or record.get("cwd") != pane.get("cwd")
            or record.get("pending") is not None or record.get("socket") != current
            or not sources.uid(sid) or field(pane, "id") not in ("", sid)):
        return None
    file = field(record, "file")
    if pane["tool"] == "agy" and not file.endswith(".db"):
        return None
    pair = _open_session(accounts, pane, file)
    return pair if pair and pair[1] == sid else None


def _open_session(accounts, pane, path):
    tool = pane["tool"]
    owners = [(profile, root) for profile, root in accounts.items()
              if profile.startswith(tool + "-") and path.startswith(root + "/")]
    if not owners:
        return None
    (profile, root), = owners
    parts = path[len(root) + 1:].split("/")
    name = parts[-1]
    if tool == "codex" and parts[0] == "sessions" and name.startswith("rollout-") and name.endswith(".jsonl"):
        sid = _log_id(path, tool, field(pane, "cwd"))
        if sid not in name:
            return None
    elif tool == "agy" and (
        parts[:-1] == ["antigravity-cli", "conversations"] and name.endswith(".db")
        or parts[:-1] == ["antigravity-cli", "presence"] and name.endswith(".lock")
    ):
        sid = name.rsplit(".", 1)[0]
        _mark(path)
    elif tool == "grok" and parts[:-2] == ["agent-host", "sessions"] and name == "session.sqlite":
        sid = parts[-2]
        _mark(path)
    else:
        return None
    return (profile, sid) if sources.uid(sid) else None


def _log_id(path, tool, cwd):
    with sources.open_file(path, _mark(path)) as stream:
        for line in stream:
            try:
                value = sources.obj(json.loads(line))
            except ValueError:
                continue
            if tool == "codex":
                data = sources.obj(value.get("payload"))
                if (value.get("type") == "session_meta" and data.get("cwd") == cwd
                        and data.get("source") in ("cli", "vscode") and data.get("thread_source") != "subagent"
                        and data.get("ephemeral") is not True):
                    return field(data, "id")
                break
            if field(value, "cwd") and field(value, "sessionId"):
                if (value["cwd"] == cwd and not field(value, "entrypoint").startswith("sdk")
                        and value.get("isSidechain") is not True):
                    return value["sessionId"]
                break
    raise ValueError("wrong log")


def _resume_files(db, root, config, tool, profile, sid, cwd, path):
    def indexed(file):
        mark = db.execute("SELECT dev,ino,mtime,ctime,size FROM inputs WHERE profile=? AND path=?",
                          (profile, file)).fetchone()
        if mark != tuple(_mark(file)):
            raise ValueError("changed source")
        return file

    if tool == "grok":
        _executable(root, "grok")
        folder = f"{config}/agent-host/sessions/{sid}"
        meta = indexed(folder + "/meta.json")
        record = _small(meta)
        if (record.get("sessionId") != sid or record.get("workspacePaths") != [cwd]
                or record.get("isArchived") is not False or record.get("parentSessionId") is not None
                or field(record, "origin") not in ("", "host-native")):
            raise ValueError("unavailable Grok session")
        files = [meta, folder + "/session.sqlite"]
        for suffix in ("-wal", "-shm", "-journal"):
            if os.path.lexists(files[1] + suffix):
                _mark(files[1] + suffix)
        return files
    if tool == "agy":
        state = config + "/antigravity-cli"
        index = indexed(state + "/conversation_summaries.db")
        _idle(index, sid, cwd)
        files = [indexed(f"{state}/conversations/{sid}.db")]
        log = f"{state}/brain/{sid}/.system_generated/logs/transcript_full.jsonl"
        if os.path.lexists(log):
            files.append(indexed(log))
        lock = f"{state}/presence/{sid}.lock"
    else:
        if not path.startswith(config + "/"):
            raise PermissionError
        parts = path[len(config) + 1:].split("/")
        if tool == "claude":
            if len(parts) != 3 or parts[0] != "projects" or parts[2] != sid + ".jsonl":
                raise PermissionError
            _claude_idle(config, sid)
        elif (parts[0] != "sessions" or not parts[-1].startswith("rollout-")
              or sid not in parts[-1] or not parts[-1].endswith(".jsonl")):
            raise PermissionError
        if tool == "codex" and os.path.lexists(config + "/config.toml"):
            _mark(config + "/config.toml")
        if _log_id(indexed(path), tool, cwd) != sid:
            raise ValueError("wrong session")
        files = [path]
        lock = f"{config}/thread-writer-locks/{sid}.lock" if tool == "codex" else None
    if lock and os.path.lexists(lock):
        files.append(lock)
    return files


def _claude_idle(config, sid):
    # Do not probe live PIDs in this trial. Even a stale marker blocks a
    # resume until the account no longer reports that session.
    folder = config + "/sessions"
    if os.path.lexists(folder):
        with sources.directory(folder) as fd:
            for name in os.listdir(fd):
                if name.partition(".")[0].isdigit() and _small(folder + "/" + name).get("sessionId") == sid:
                    raise ValueError("session in use")


def _idle(path, sid, cwd):
    from urllib.parse import quote

    if any(os.path.lexists(path + suffix) for suffix in ("-wal", "-shm", "-journal")):
        raise ValueError("active summary database")
    with sources.open_file(path, _mark(path)), closing(sqlite3.connect(
        "file:" + quote(path) + "?mode=ro&immutable=1", uri=True
    )) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        rows = db.execute(
            "SELECT workspace_uris FROM conversation_summaries WHERE conversation_id=? "
            "AND status='CASCADE_RUN_STATUS_IDLE' AND not_fully_idle=0 AND killed=0 "
            "AND nesting_depth=0 AND parent_conversation_id='' AND typeof(step_count)='integer' AND step_count>0",
            (sid,)
        ).fetchall()
    if len(rows) != 1 or sources.workspace(rows[0][0]) != cwd:
        raise ValueError("session is not idle")
