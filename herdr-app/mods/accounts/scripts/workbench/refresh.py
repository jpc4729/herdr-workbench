"""Ask the tools for the usage of the accounts whose last answer is old, all at the same time."""

import fcntl
import os
import subprocess
import sys
import time
from contextlib import suppress

from .ask import stamp_file
from .readings import next_ask
from .root import SCRIPTS
from .saved_usage import PAUSE, open_cache

SECONDS = 20


def refresh(readings):
    """If it asked one. `readings` has pairs of an account and its reading. An answer that takes too long stays away."""
    children = []
    try:
        for found, reading in readings:
            if due(found, reading):
                children.append(subprocess.Popen([sys.executable, "-ISB", str(SCRIPTS / "session.py"), "refresh", found.name],
                                                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        wait(children, SECONDS)
    finally:
        # Also if the window closes. Each one stops its tool.
        for child in children:
            child.terminate()
        wait(children, 2)
        for child in children:
            child.kill()
            child.wait()
    return bool(children)


def wait(children, seconds):
    end = time.monotonic() + seconds
    for child in children:
        with suppress(subprocess.TimeoutExpired):
            child.wait(max(0, end - time.monotonic()))


def due(found, reading):
    after = next_ask(found, reading)
    return after is not None and after <= time.time() and (found.tool != "claude" or claim(found))


def claim(found):
    """If this window is the one that asks Claude Code. For the others, limits.py has the same lock and time."""
    with suppress(OSError):  # Another window has the lock, or a file is not safe.
        stamp = stamp_file(found)
        stamp.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with open(stamp.with_name(f"{stamp.name}.lock"), "ab", opener=open_cache) as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if stamp.exists() and 0 <= time.time() - stamp.stat().st_mtime < PAUSE:
                return False
            with open(stamp, "ab", opener=open_cache) as file:
                os.utime(file.fileno())
            return True
    return False
