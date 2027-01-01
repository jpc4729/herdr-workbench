"""Read, save and lock the private files of Workbench: only your own, with mode 0600 or 0700 and no links."""

import fcntl
import json
import math
import os
import re
import stat
import time
from contextlib import contextmanager

CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]")
UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")


def info(path):
    try:
        return path.lstat()
    except FileNotFoundError:
        return None


def reason(error):
    """Why something failed, for the user. The message of a parser can have a part of a record."""
    if isinstance(error, (UnicodeError, RecursionError)):
        return "Invalid account record"
    return f"{error.strerror}: {error.filename}" if isinstance(error, OSError) and error.filename else str(error)


def private_reason(error):
    """The same for a window, with no path of the user."""
    return f"Workbench could not read or save a file: {error.strerror or error}." if isinstance(error, OSError) else reason(error)


def private_dir(path, create=False):
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    data = path.lstat()
    if data.st_uid != os.geteuid() or data.st_mode != (stat.S_IFDIR | 0o700):
        raise ValueError(f"{path} must be your own directory with mode 0700")


def check_record(data, path):
    if data.st_uid != os.geteuid() or data.st_nlink != 1 or data.st_mode != (stat.S_IFREG | 0o600):
        raise ValueError(f"Invalid Workbench record at {path}")


@contextmanager
def open_record(path):
    while True:
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        except FileNotFoundError:
            yield None
            return
        data = os.fstat(fd)
        if data.st_nlink:
            break
        os.close(fd)  # Another program just saved a new one in its place.
    with os.fdopen(fd, "rb") as file:
        check_record(data, path)
        yield file


@contextmanager
def locked(path, how=fcntl.LOCK_EX, seconds=None, busy=""):
    """One process at a time, by a file that the first one makes. The others wait, or fail as `busy` after some seconds."""
    fd = os.open(path, os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        check_record(os.fstat(fd), path)
        if seconds is None:
            fcntl.flock(fd, how)
        else:
            end = time.monotonic() + seconds
            while not take(fd, how):
                if time.monotonic() > end:
                    raise ValueError(busy)
                time.sleep(0.01)
        yield
    finally:
        os.close(fd)


def take(fd, how):
    """The lock, if nobody else has it now."""
    try:
        fcntl.flock(fd, how | fcntl.LOCK_NB)
    except BlockingIOError:
        return False
    return True


def save(path, data):
    """All or nothing, also if the power fails, because half a record would block an account. Two at once need a lock."""
    part = path.with_name(f"{path.name}-part")
    part.unlink(missing_ok=True)  # of a stop, or a link
    with part.open("xb") as file:
        file.write(data if isinstance(data, bytes) else data.encode())
        file.flush()
        os.fsync(file.fileno())
    part.rename(path)


def record(path, size=-1):
    with open_record(path) as file:
        return file.read(size) if file else None


class Fields(dict):
    # Only the typed setup and rules records reject duplicate fields. A user's
    # settings and environment are maps, where the last value wins.
    def __init__(self, pairs):
        super().__init__(pairs)
        self.repeated = pairs if len(self) != len(pairs) else None


def check_json(value, depth=0):
    # Python's decoder accepts invalid Unicode and non-finite numbers, including
    # overflow such as 1e999. Check nested settings before merging them into argv.
    if depth >= 127 and isinstance(value, (list, dict)):  # no real setting
        raise ValueError
    if isinstance(value, Fields):
        # Check even a value that another entry replaces.
        for key, item in value.repeated or value.items():
            key.encode()
            check_json(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            check_json(item, depth + 1)
    elif isinstance(value, str):
        value.encode()
    elif isinstance(value, (float, int)) and not math.isfinite(value):
        raise ValueError


def parse_json(text):
    value = json.loads(text, object_pairs_hook=Fields)
    check_json(value)
    return value


def read_json(path, default=None):
    data = record(path)
    if data is None:
        return default
    try:
        return parse_json(data.decode())
    except (ValueError, OverflowError, RecursionError):
        raise ValueError(f"Invalid JSON in {path.name}") from None


def settings_json(settings):
    # An argument has a limit of size, and UTF-8 is shorter than an escape.
    return json.dumps(settings, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
