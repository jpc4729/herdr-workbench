"""Whether a saved session is closed and safe to resume, and how. This starts nothing."""

import os
import sqlite3
from contextlib import suppress

from workbench.account import tool_of
from workbench.root import SCRIPTS

from . import antigravity, files, grok
from .fields import is_path
from .live import log_session, lsof
from .messages import UUID

UNSAFE = "Check the session, its owner and folder. It may already be open."
ERRORS = (OSError, ValueError, LookupError, RecursionError, sqlite3.Error)


def validate(db, root, ready, removed, key):
    """The session and the command that resumes it, or an error.

    The files of the tool decide, not the index, which can be older.
    """
    try:
        row, log = _saved(db, key)
        if row["profile"] in removed:
            return {"error": f"{row['profile']} was removed, or its removal is not finished. "
                             "Open Accounts to connect it again."}
        if not os.path.isdir(row["cwd"]) or os.path.realpath(row["cwd"]) != row["cwd"]:
            return {"error": f"Its folder was moved or deleted: {row['cwd']}"}
        if not _closed([(row, _files(root, ready[row["profile"]], row, log))]):
            return {"error": UNSAFE}
    except ERRORS:
        return {"error": UNSAFE}
    row.update(nameMatch=False, role="name", count=0, at=0, excerpt="")
    return {"row": row, "argv": ["/usr/bin/python3", "-ISB", str(SCRIPTS / "session.py"), "resume", row["profile"],
                                 row["id"]]}


def ended(db, root, ready, keys, lost=False):
    """Those of the sessions that no program uses. The folder of one can be gone, such as a removed worktree.

    Herdr Core can have lost the program of a session. Then the last state that Antigravity saved of it says nothing.
    """
    found = []
    for key in dict.fromkeys(key for key in keys if isinstance(key, str)):
        with suppress(*ERRORS):
            row, log = _saved(db, key)
            found.append((row, _files(root, ready[row["profile"]], row, log, lost)))
    return {"rows": _closed(found)}


def _saved(db, key):
    """The session in the index, and the log that the index read last."""
    *values, log = db.execute("SELECT key, tool, profile, id, cwd, name, time, path FROM sessions WHERE key=?",
                              (key,)).fetchone() or [None]
    row = dict(zip(("key", "tool", "profile", "id", "cwd", "name", "time"), values))
    if (not row or not UUID.fullmatch(row["id"]) or row["key"] != f"{row['profile']}:{row['id']}"
            or row["tool"] != tool_of(row["profile"]) or not is_path(row["cwd"])):
        raise ValueError("Invalid session")
    return row, log


def _closed(found):
    """Those of the sessions whose files no program has open.

    lsof takes as long for one file as for many, and does not say which one is open. So ask for all, then for halves.
    """
    if not found or _unused([path for _, paths in found for path in paths]):
        return [row for row, _ in found]
    half = len(found) // 2
    return _closed(found[:half]) + _closed(found[half:]) if half else []


def _unused(paths):
    """Only a clear "no" is safe. A program outside of Herdr can have the session open too."""
    try:
        marks = [files.mark(path) for path in paths]
        result = lsof("-t", "--", *paths)
        return (result.returncode == 1 and not result.stdout and not result.stderr
                and marks == [files.mark(path) for path in paths])
    except TimeoutError:
        raise  # It would take as long for each half.
    except OSError:
        return False


def _files(root, config, row, log, lost=False):
    """The files that the tool has open while it uses the session. The log is the one that the index read last."""
    tool, sid = row["tool"], row["id"]
    if tool == "grok":
        return _grok(config, row)
    if tool == "agy":
        used, lock = _antigravity(root, config, row, lost), antigravity.lock_path(config, sid)
    else:
        _check_log(config, row, log)
        used, lock = [log], f"{config}/thread-writer-locks/{sid}.lock"
    return [*used, lock] if os.path.lexists(lock) else used


def _check_log(config, row, log):
    sid = row["id"]
    folder, *_, name = log[len(config) + 1:].split("/") if log.startswith(config + "/") else ("", "")
    if row["tool"] == "claude":
        if log.count("/") != config.count("/") + 3 or folder != "projects" or name != sid + ".jsonl":
            raise ValueError("Not the log of this session")
        _check_processes(config, sid)
    elif folder != "sessions" or not name.startswith("rollout-") or sid not in name:
        raise ValueError("Not the log of this session")
    if log_session(log, row["tool"], row["cwd"]) != sid:
        raise ValueError("The log is of another session")


def _check_processes(config, sid):
    """Refuse a session that a running Claude Code has. The record of one that ended can still be there."""
    folder = config + "/sessions"
    if not os.path.lexists(folder):
        return
    with files.open_folder(folder) as opened:
        names = os.listdir(opened)
    for name in names:
        pid = name.partition(".")[0]
        if pid.isdecimal() and 0 < int(pid) < 1 << 31 and _runs(int(pid)):
            if files.small_record(f"{folder}/{name}").get("sessionId") == sid:
                raise ValueError("The session is open")


def _runs(pid):
    try:
        os.kill(pid, 0)
    except (ProcessLookupError, PermissionError):
        return False  # A process of another user has the number of one that ended.
    return True


def _antigravity(root, config, row, lost):
    sid = row["id"]
    found = antigravity.inventory("agy", config)
    log, saved = antigravity.log_path(config, sid), antigravity.database_path(config, sid)
    for part, _, idle in antigravity.sessions(config, found, root):
        if part["id"] == sid and part["cwd"] == row["cwd"] and (idle or lost) and saved in found.marks:
            return [log, saved] if log in found.marks else [saved]
    raise ValueError("Antigravity is not done with the session")


def _grok(config, row):
    folder = grok.session_folder(config, row["id"])
    meta = grok.metadata(config, row["id"])
    if not meta or meta["archived"] or meta["cwd"] != row["cwd"] or not grok.program():
        raise ValueError("Grok cannot resume the session")
    return [folder + "/meta.json", folder + "/session.sqlite"]
