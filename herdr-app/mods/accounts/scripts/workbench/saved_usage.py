"""The last answer of each tool, which its account keeps: .json has the usage, .account the login, and .attempt the time
of the last question that ended.

`env` is the environment of the account, which says where its folders are.
"""

import fcntl
import hashlib
import json
import os
import stat
import tempfile
import time
from pathlib import Path

from .replies import UNKNOWN, text, window

# Each tool with its pools. Antigravity has two, and the others need no label.
POOLS = {"codex": {"codex": ""}, "agy": {"agy": "Gemini", "agy-3p": "Claude/GPT"}, "grok": {"grok": ""}}
PAUSE = 300  # seconds from one question to the next
DAY = 86400


def cache_path(tool, env):
    cache, home = Path(env.get("XDG_CACHE_HOME", "")), Path(env.get("CODEX_HOME" if tool == "codex" else "HOME", ""))
    if not cache.is_absolute() or not home.is_absolute():
        raise OSError("missing account paths")
    key = hashlib.sha256(os.fsencode(home)).hexdigest()[:16]
    return cache / "workbench-limits" / f"{tool}-{key}.json"


def open_cache(path, flags):
    # A stray link or pipe must not redirect a stamp write or stall the window.
    fd = os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        os.close(fd)
        raise OSError("not a regular cache file")
    return fd


def save(path, value):
    with tempfile.NamedTemporaryFile("w", dir=path.parent, delete=False) as out:
        try:
            json.dump(value, out)
            out.close()
            os.replace(out.name, path)
        finally:
            Path(out.name).unlink(missing_ok=True)


def clear(tool, env):
    path = cache_path(tool, env)
    if not path.parent.exists():
        return
    stamp = path.with_suffix(".attempt")
    # Wait for any probe of the old login to finish publishing both files.
    with open(stamp, "ab", opener=open_cache) as attempt:
        fcntl.flock(attempt, fcntl.LOCK_EX)
        for file in (path, path.with_suffix(".account"), stamp):
            file.unlink(missing_ok=True)


def read(tool, env, max_age=DAY):
    """The saved usage by pool, each with the percent and the reset of its two windows, and the time of the answer."""
    try:
        with open(cache_path(tool, env), "rb", opener=open_cache) as source:
            fetched = os.fstat(source.fileno()).st_mtime
            if not 0 <= time.time() - fetched < max_age:
                return {}, None
            rows = json.load(source)
    except (OSError, ValueError, RecursionError):
        return {}, None
    if not isinstance(rows, list) or len(rows) != len(POOLS[tool]):
        return {}, None
    found = {pool: tuple(row) for pool, row in zip(POOLS[tool], rows) if valid(row)}
    return found, int(fetched) if found else None


def valid(row):
    if not isinstance(row, list) or len(row) != 4 or not all(value is None or type(value) is int for value in row):
        return False
    values = window(*row[:2]) + window(*row[2:])
    return values == tuple(row) and values != UNKNOWN + UNKNOWN


def saved_account(tool, env):
    """The state, the email and the plan of the last answer, which can be missing."""
    try:
        with open(cache_path(tool, env).with_suffix(".account"), "rb", opener=open_cache) as source:
            data = json.load(source)
    except (OSError, ValueError, RecursionError):
        return {}
    if not isinstance(data, dict) or data.get("state") not in ("ok", "out"):
        return {}
    return {"state": data["state"], "account": text(data.get("account")), "plan": text(data.get("plan"))}


def tried(tool, env):
    """The time of the last question that ended: refresh fills the file only then. The clock can have moved back."""
    try:
        info = cache_path(tool, env).with_suffix(".attempt").lstat()
    except OSError:
        return None
    ended = stat.S_ISREG(info.st_mode) and info.st_size and info.st_mtime <= time.time()
    return int(info.st_mtime) if ended else None
