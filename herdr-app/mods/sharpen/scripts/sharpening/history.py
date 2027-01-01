"""The history: a file for each run, which the mod writes and a run changes. No PID is stored: a lock ends with its run."""

import fcntl
import json
import os
import re
import stat
import tempfile
import time
from pathlib import Path

from workbench.root import state_folder

from .failure import Failure
from .turns import gutter

KEEP = 200
START = 15  # seconds that a new request can wait for its run
LIST_BYTES = 6 * 1024 * 1024  # Herdr reads at most 8 MiB from a command
THREAD_CHARACTERS = 100_000  # of the earlier turns that a run gets
ID = re.compile(r"\d{13}-[0-9a-f]{8}")
ENDED = ("done", "failed")


def folder():
    return state_folder("sharpen")


def path_of(key):
    return folder() / f"{key}.json"


def save(path, entry):
    fd, temp = tempfile.mkstemp(prefix=".", dir=path.parent)  # mkstemp makes it 0600
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump(entry, file, ensure_ascii=False)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def read(path):
    """The entry of a file, or None if the file is gone or is not an entry."""
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid():
            return None
        if info.st_mode & 0o077:
            path.chmod(0o600)  # The mod cannot choose the mode of a file.
        entry = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(entry, dict) or not isinstance(entry.get("prompt"), str) or not isinstance(entry.get("state"), str):
        return None
    return {**entry, "id": path.stem, "at": int(path.stem[:13])}


def files():
    return sorted(path for path in folder().glob("*.json") if ID.fullmatch(path.stem))


def live(path, flags=fcntl.LOCK_SH | fcntl.LOCK_NB):
    """If the run of this entry still holds its lock."""
    try:
        fd = os.open(path.with_suffix(".lock"), os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        return False
    try:
        fcntl.flock(fd, flags)
        return False
    except BlockingIOError:
        return True
    finally:
        os.close(fd)


def wait(path):
    """Until the run of this entry has ended."""
    live(path, fcntl.LOCK_SH)


def starts(path, entry):
    """If this is a request whose run can still start."""
    return bool(entry) and entry["state"] == "queued" and time.time() - entry["at"] / 1000 < START


def busy(path):
    return live(path) or starts(path, read(path))


def stop(path):
    if busy(path):
        os.close(os.open(path.with_suffix(".stop"), os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600))


def remove(path):
    for suffix in (".json", ".stop", ".lock"):
        path.with_suffix(suffix).unlink(missing_ok=True)


def shown(path):
    """The entry as the window shows it. One whose run died has ended."""
    entry = read(path)
    if entry and entry["state"] not in ENDED and not live(path):
        entry = read(path)  # The run can end between the two reads above.
        if entry and entry["state"] not in ENDED and not starts(path, entry):
            if entry.get("result"):
                return {**entry, "state": "done", "kept": "The run ended before the result was in the input box."}
            return {**entry, "state": "failed", "error": "The run ended before it had a result."}
    return entry


def thread_of(path):
    """The thread of an entry. One that no longer reads is a thread of its own."""
    thread = (read(path) or {}).get("thread")
    return thread if isinstance(thread, str) and ID.fullmatch(thread) else path.stem


def threads():
    """The files of each thread, oldest first. The thread with the newest file comes first."""
    found = {}
    for path in files():
        found.setdefault(thread_of(path), []).append(path)
    return dict(sorted(found.items(), key=lambda thread: thread[1][-1], reverse=True))


def entries():
    """Oldest first. The newest threads stay if there is too much for the window."""
    found, size = [], 0
    for thread, paths in threads().items():
        for path in reversed(paths):
            entry = shown(path)
            if not entry:
                continue
            if not entry["prompt"]:  # a draft that a run reads now, or whose run ended before it had the text
                if not busy(path):
                    remove(path)
                continue
            if entry["state"] == "done" and not isinstance(entry.get("result"), str):
                entry.update(state="failed", error="This prompt has no result.")
            entry["thread"] = None if thread == path.stem else thread
            size += len(json.dumps(entry))
            if size > LIST_BYTES:
                return ordered(found)
            found.append(entry)
    return ordered(found)


def ordered(found):
    return sorted(found, key=lambda entry: entry["id"])


def clear(keys):
    # Another window can start or finish a run meanwhile.
    for path in map(path_of, keys):
        if read(path) and not busy(path):
            remove(path)


def prune():
    """Keep whole threads. The newest one stays also if it alone has more entries than the limit."""
    newest, *others = threads().values()
    kept = len(newest)
    for paths in others:
        kept += len(paths)
        if kept > KEEP and not any(map(busy, paths)):
            for path in paths:
                remove(path)


def earlier(path, thread):
    """The turns of the thread before this entry, the newest ones if they are too long. A failed run is no turn.
    Also if the thread began in the input box of a session."""
    if not thread:
        return "", False
    paths = [old for old in reversed(threads().get(thread, ())) if old < path]
    if any(map(busy, paths)):
        raise Failure("Another run of this thread has not ended. Wait for its result, then try again.")
    before = [old for old in map(shown, paths) if old]
    turns, size = [], 0
    for old in before:
        if old["state"] != "done" or not old.get("result"):
            continue
        parts = (("The user", old["prompt"]), ("Your version", old["result"]), ("Your note", old.get("note") or ""))
        turn = "\n\n".join(f"{who}:\n{gutter(text.strip())}" for who, text in parts if text.strip())
        size += len(turn)
        if turns and size > THREAD_CHARACTERS:
            turns.append("[the older turns are left out]")
            break
        turns.append(turn)
    # Another try of a follow-up must not run alone when all but its failed runs is deleted.
    if not turns and all(old["id"] != thread for old in before):
        raise Failure("The earlier prompts of this thread are deleted.")
    return "\n\n".join(reversed(turns)), any(old.get("typed") for old in before)
