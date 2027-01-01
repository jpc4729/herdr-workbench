"""The logs of an account, read line by line without following a link."""

import json
import os
from collections import namedtuple

from search_index.files import lines

from .days import local_day

File = namedtuple("File", "path changed size identity")
# What one scan reads: `files` are the copies of one log, the longest first. `main` is false for a subagent of Claude Code.
Job = namedtuple("Job", "tool main files")


def find(home, folder, suffixes):
    """Each log, also a link to one, which open_file refuses. So it counts as unread."""
    start = f"{home}/{folder}"
    if os.path.islink(start):
        return
    for directory, _, names in os.walk(start):
        for name in names:
            if name.endswith(suffixes):
                yield f"{directory}/{name}"


def file_at(path):
    """A file that is gone keeps its place, so that it counts as unread."""
    try:
        found = os.lstat(path)
    except OSError:
        return File(path, 0, 0, path)
    return File(path, found.st_mtime_ns, found.st_size, (found.st_dev, found.st_ino))


def readable(path):
    try:
        with lines(path) as rows:
            for _ in rows:
                pass
    except OSError:
        return False
    return True


def record(line):
    """One record, or None for a damaged one and for one that is still being written."""
    try:
        row = json.loads(line)
        if not isinstance(row, dict):
            return None
        # Titles and other metadata can have no timestamp.
        if "timestamp" in row:
            ts = row["timestamp"]
            if not isinstance(ts, str) or len(ts) < 16:
                return None
            local_day(ts)
    except (ValueError, OverflowError, OSError, RecursionError):
        return None
    return row
