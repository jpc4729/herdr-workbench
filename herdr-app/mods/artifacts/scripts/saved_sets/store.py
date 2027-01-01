"""Save a set, and remove the sets that are replaced, old or too much."""

import fcntl
import hashlib
import json
import os
import shutil
import tempfile
import time
from contextlib import suppress
from pathlib import Path

from . import previews
from .common import DATA, ID, KEEP, KEEP_BYTES, KEEP_MS, Failure, NoSession, now

LEFT_SECONDS = 60 * 60  # A save takes seconds, so an older work folder is from one that was killed.
WORK = ".work-"


def root(kind):
    if DATA.parent.is_symlink():
        raise Failure("The Herdr app folder must not be a link.")
    if not DATA.parent.is_dir():
        raise NoSession("the Herdr app has no folder here.")
    folder = DATA / kind
    for path in (DATA, folder):
        path.mkdir(mode=0o700, exist_ok=True)
        if path.is_symlink():
            raise Failure(f"data/{kind} in the Herdr app home must not be a link.")
    folder.chmod(0o700)
    return folder


def work_folder(folder):
    """A folder that vanishes at the end, on the same disk so that a rename moves a whole set."""
    return tempfile.TemporaryDirectory(prefix=WORK, dir=folder)


def folders(folder):
    """The folders of the sets, newest first."""
    with os.scandir(folder) as entries:
        names = [entry.name for entry in entries if ID.fullmatch(entry.name) and entry.is_dir(follow_symlinks=False)]
    return [folder / name for name in sorted(names, reverse=True)]


def size(path, own):
    """The bytes of a set, or None if the folder has something that no helper wrote."""
    total = 0
    with os.scandir(path) as entries:
        for entry in entries:
            # Finder can leave a .DS_Store in each folder that it shows.
            if not (own.fullmatch(entry.name) or entry.name == ".DS_Store") or not entry.is_file(follow_symlinks=False):
                return None
            total += entry.stat(follow_symlinks=False).st_size
    return total


def sweep(folder, own, again):
    """Remove the sets that a newer one replaced or that are over a limit. Needs the lock."""
    kept, seen, oldest = {}, set(), now() - KEEP_MS
    with work_folder(folder) as work:
        def remove(path):
            path.rename(Path(work) / path.name)

        for path in folders(folder):
            at, key = path.name.split("-")
            with suppress(OSError):  # A locked set stays, and the limits still work for the others.
                used = size(path, own)
                if used is None:
                    continue
                if key in seen or len(seen) == KEEP or int(at) < oldest:
                    remove(path)
                    continue
                seen.add(key)
                kept[path] = used
        # What the window can make again goes first, from the oldest set on.
        for path in reversed(kept):
            if again and sum(kept.values()) > KEEP_BYTES:
                with suppress(OSError):
                    files = list(path.iterdir())
                    # First, because a drawing that stays, such as a locked one, is no reason to remove its document.
                    kept[path] = sum(file.stat().st_size for file in files if not again.fullmatch(file.name))
                    for file in files:
                        if again.fullmatch(file.name):
                            file.unlink(missing_ok=True)
        total = 0
        for path, used in kept.items():
            if total + used > KEEP_BYTES:
                with suppress(OSError):
                    remove(path)
            else:
                total += used
    for path in folder.glob(f"{WORK}*"):
        with suppress(FileNotFoundError):  # Another save can end now.
            if time.time() - path.lstat().st_mtime > LEFT_SECONDS:
                shutil.rmtree(path, ignore_errors=True)  # It refuses a link.


def publish(folder, stage, about, content, own, again=None):
    """Add a complete set, then remove the one that it replaces: the last one with the same `about`.
    `own` are the names of its files, and `again` those that the window can make again."""
    key = hashlib.sha256(json.dumps(about).encode()).hexdigest()[:16]
    lock = os.open(folder / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # The save that ends last is the newest, also in the same ms or after a change of the clock.
        at = max([now(), *(int(path.name[:13]) + 1 for path in folders(folder)[:1])])
        with (stage / "set.json").open("x", encoding="utf-8") as file:
            json.dump({"schema": 1, "at": at, **content}, file, ensure_ascii=False, indent=1)
            file.flush()
            os.fsync(file.fileno())
        if (size(stage, own) or 0) > KEEP_BYTES:  # The sweep below would remove it at once.
            raise Failure(f"The files together have more than {KEEP_BYTES // 1000 // 1000} MB.")
        target = folder / f"{at}-{key}"
        stage.rename(target)
        with suppress(OSError):  # The set is saved, and the next save sweeps again.
            sweep(folder, own, again)
        # The window also removes stale copies on its next request.
        with suppress(OSError, Failure):
            previews.sweep()
    finally:
        os.close(lock)
    return target
