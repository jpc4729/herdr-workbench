"""Which saved session a terminal shows now.

An ID in the arguments of a program proves nothing, because a tool can change the session without a new process. So
this uses only the record of Claude Code, the files that the process has open, and what an earlier look found: the label
of the terminal (see workbench/terminal.py).
"""

import os
import subprocess
from contextlib import suppress
from typing import NamedTuple

from workbench.account import tool_of
from workbench.terminal import SESSION

from . import antigravity, files, grok
from .fields import field, mapping, number, row
from .messages import UUID

LSOF_SECONDS = 10


def identify(ready, panes, verify):
    """Set the account and ID of each terminal, or an empty account. `verify` asks the system for open files.

    That is for an explicit action. It takes too long for each key of a search.
    Then a terminal that comes with its label gets the one that it should have. Without a proof the label stays.
    """
    rows = [(pane, _program(ready, pane)) for pane in panes if isinstance(pane, dict)]
    opened = _open_files({now.pid for _, now in rows if now.tool in ("codex", "agy", "grok")}) if verify else None
    for pane, now in rows:
        found = _session(pane, now, opened)
        if found:
            pane["profile"], pane["id"] = found
            if verify and "label" in pane:
                pane["label"] = ":".join((*found, str(now.pid)))
        else:
            pane["profile"] = ""
            if verify:
                pane["id"] = ""
    if verify:
        _clear_old_labels([pane for pane, _ in rows])
    return panes


def lsof(*arguments):
    """What lsof says, or an error if it is missing or takes too long."""
    try:
        return subprocess.run(["lsof", "-nP", *arguments], stdin=subprocess.DEVNULL, capture_output=True,
                              timeout=LSOF_SECONDS, check=False)
    except subprocess.TimeoutExpired as error:
        raise TimeoutError("lsof takes too long") from error


def log_session(path, tool, cwd=None):
    """The ID of the session that writes this log, if a person started it, and in this folder if one is given."""
    with files.lines(path) as log:
        for line in log:
            record = row(line)
            if tool == "codex" and record:
                data = mapping(record.get("payload"))
                if (record.get("type") == "session_meta" and cwd in (None, data.get("cwd"))
                        and data.get("source") in ("cli", "vscode") and data.get("thread_source") != "subagent"):
                    return field(data, "id")
                break
            if field(record, "cwd") and field(record, "sessionId"):
                if (cwd in (None, record["cwd"]) and not field(record, "entrypoint").startswith("sdk")
                        and record.get("isSidechain") is not True):
                    return record["sessionId"]
                break
    raise ValueError("Not the log of such a session")


def _clear_old_labels(panes):
    """A label stays after its session ended, until that session is in another one of these terminals."""
    proven = {(pane["profile"], pane["id"]) for pane in panes if pane["profile"]}
    for pane in panes:
        label = SESSION.fullmatch(field(pane, "label"))
        if label and not pane["profile"] and label.group(1, 2) in proven:
            pane["label"] = ""


class Program(NamedTuple):
    """What runs in a terminal now, and the accounts that it can have."""
    tool: str
    pid: int
    accounts: dict
    cwd: str = None  # A session of Workbench can go on with one of another folder, and its label says the account.
    sid: str = ""


def _program(ready, pane):
    """Herdr names only the leader of the group in front.

    For a new worktree that is wt, and the session is one of its children. The label of the terminal knows that one.
    """
    pid, label = number(pane.get("pid")), SESSION.fullmatch(field(pane, "label"))
    with suppress(OSError, OverflowError):  # The process of an old label ended.
        if label and label[1] in ready and os.getpgid(int(label[3])) == pid:
            name, sid, process = label.groups()
            return Program(tool_of(name), int(process), {name: ready[name]}, sid=sid)
    return Program(field(pane, "tool"), pid, ready, field(pane, "cwd"))


def _session(pane, now, opened):
    """`opened` are the files that the processes have open, or None without a look at them."""
    if now.tool == "claude":
        return _claude(now.accounts, now.pid, now.cwd)
    if opened is not None:
        found = {_owner(now.accounts, now.tool, path, now.cwd) for path in opened.get(now.pid, ())} - {None}
        return found.pop() if len(found) == 1 else None
    if now.sid:
        return (*now.accounts, now.sid)
    return None


def _open_files(pids):
    """The files that each of these processes has open. One look for all takes as long as for one."""
    opened = {}
    asked = ",".join(str(pid) for pid in pids if 0 < pid < 1 << 31)
    if asked:
        with suppress(OSError, ValueError):
            result = lsof("-a", "-p", asked, "-Fn")
            # A process that ended also gives an error code, but no message.
            for line in [] if result.stderr else result.stdout.decode().splitlines():
                if line.startswith("p"):
                    paths = opened[int(line[1:])] = []
                elif line.startswith("n"):
                    paths.append(line[1:])
    return opened


def _claude(ready, pid, cwd=None):
    found = []
    for profile, config in ready.items():
        if not pid or not profile.startswith("claude-"):
            continue
        try:
            record = files.small_record(f"{config}/sessions/{pid}.json")
        except (OSError, ValueError, RecursionError):
            continue
        sid = field(record, "sessionId")
        if (record.get("pid") == pid and cwd in (None, record.get("cwd")) and UUID.fullmatch(sid)
                and field(record, "kind") in ("", "interactive")
                and field(record, "entrypoint") in ("", "cli")):
            found.append((profile, sid))
    return found[0] if len(found) == 1 else None


def _owner(ready, tool, path, cwd):
    """The account and ID of the session that a file belongs to, or None."""
    for profile, config in ready.items():
        if profile.startswith(tool + "-") and path.startswith(config + "/"):
            break
    else:
        return None
    parts = path[len(config) + 1:].split("/")
    name = parts[-1]
    try:
        if tool == "codex" and parts[0] == "sessions" and name.startswith("rollout-") and name.endswith(".jsonl"):
            sid = log_session(path, tool, cwd)
            if sid not in name:
                return None
        elif tool == "agy" and name.endswith((".db", ".lock")):
            sid = name.rpartition(".")[0]
            if path not in (antigravity.database_path(config, sid), antigravity.lock_path(config, sid)):
                return None
            files.mark(path)
        elif tool == "grok" and len(parts) > 1 and path == grok.session_folder(config, parts[-2]) + "/session.sqlite":
            sid = parts[-2]
            files.mark(path)
        else:
            return None
    except (OSError, ValueError, RecursionError):
        return None
    return (profile, sid) if UUID.fullmatch(sid) else None
