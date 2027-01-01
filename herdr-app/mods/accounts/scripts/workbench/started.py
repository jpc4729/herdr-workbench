"""The records of the sessions that Workbench started: by process, the account and if it is a worker."""

import os
import re
import time

from .account import tool_of
from .records import check_record, info, private_dir, record
from .root import ROOT, state_folder

FOLDER = ROOT / "state/workbench/started"


def record_start(name, role):
    """This process becomes the tool and keeps its ID."""
    path = state_folder("started") / str(os.getpid())
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, "wb") as file:
        check_record(os.fstat(fd), path)
        file.truncate()
        file.write(f"{name} {role}\n".encode())


def running():
    """The sessions that run now: for each process the account, its role and its start in seconds, and the leader of its group."""
    if info(FOLDER):
        private_dir(FOLDER)  # The record of an ended process is deleted, but not what a link leads to.
    records = dict(filter(None, map(read, FOLDER.glob("*"))))
    # The system can use the ID of an ended process again.
    times = begun(records)
    return {pid: (known, times[pid][1]) for pid, known in records.items() if pid in times and times[pid][0] <= known[2] + 2}


def started(pids):
    """For each of these processes that has one: the account, its role, and when it started in seconds."""
    records, found = running(), {}
    for pid in pids:
        # Herdr names the leader of the group in front. For a new worktree that is wt, and the session is one of its children.
        near = [known for known, leader in records.values() if leader == pid]
        if pid in records:
            found[pid] = records[pid][0]
        elif len({known[:2] for known in near}) == 1:
            found[pid] = near[0]
    return found


def read(path):
    """The process and its record. The one of an ended session goes."""
    if not path.name.isdecimal():
        return None
    try:
        os.kill(int(path.name), 0)
    except (OSError, OverflowError):  # also a process of another user, which is no session of this one
        path.unlink(missing_ok=True)
        return None
    try:
        name, _, role = record(path).decode().strip().partition(" ")
        tool_of(name)
        return int(path.name), (name, role, path.stat().st_mtime)
    except (AttributeError, OSError, ValueError):  # it can end now
        return None


def begun(pids):
    """When each process started, in seconds, and the leader of its group."""
    if not pids:
        return {}
    import subprocess

    done = subprocess.run(["ps", "-o", "pid=,pgid=,etime=", "-p", ",".join(map(str, pids))], stdin=subprocess.DEVNULL,
                          capture_output=True, text=True, check=False)
    now, times = time.time(), {}
    for line in done.stdout.splitlines():
        found = re.fullmatch(r"\s*(\d+)\s+(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*", line)
        if found:
            pid, leader, days, hours, minutes, seconds = (int(part or 0) for part in found.groups())
            times[pid] = now - (((days * 24 + hours) * 60 + minutes) * 60 + seconds), leader
    return times
