"""Copies of the pictures of a set in the home of the normal Herdr.

Herdr shows only pictures below its own home. The copies are private and can go at any time: the sets stay where they are.
"""

import fcntl
import os
import re
import shutil
import stat
from contextlib import ExitStack, contextmanager
from pathlib import Path

from .common import DATA, ID, KEEP, KEEP_BYTES, KEEP_MS, ROOT, Failure, now, opened

PREVIEW = {
    "checks": re.compile(r"[0-9]{1,2}\.png"),
    "artifacts": re.compile(r"view-[0-9a-f]{16}-[0-9]+\.png|clip-[0-9]{1,2}\.gif"),
}
COPY = re.compile(rf"(checks|artifacts)-({ID.pattern})-(.+)")


@contextmanager
def display_folder(*, create):
    app = Path.home() / ".config/herdr-app"
    try:
        resolved = app.resolve(strict=True)
    except RuntimeError as error:  # Python 3.9 reports a link loop separately from OSError.
        raise Failure("Invalid preview root.") from error
    if ROOT != Path.home() / ".local/share/herdr-workbench" or resolved != app:
        raise Failure("Invalid preview root.")
    dest = app / "workbench-previews"
    if create:
        dest.mkdir(mode=0o700, exist_ok=True)
    lock = os.open(dest, os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY)
    try:
        info = os.fstat(lock)
        if info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise Failure("The preview folder must be private.")
        fcntl.flock(lock, fcntl.LOCK_EX)
        # The exclusive lock means any staged picture belongs to an interrupted batch.
        for path in dest.glob(".pending-*"):
            if generated(path.name.removeprefix(".pending-")) and private_copy(path.lstat()):
                path.unlink()
        yield dest
    finally:
        os.close(lock)


def private_copy(info):
    return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.getuid()
            and not info.st_mode & 0o077)


def generated(name):
    match = COPY.fullmatch(name)
    if match and PREVIEW[match[1]].fullmatch(match[3]):
        return match.groups()
    return None


def sweep():
    """Remove the copies of sets that are gone."""
    with display_folder(create=False) as dest:
        prune_displays(dest)


def prune_displays(dest, wanted=(), budget=KEEP_BYTES):
    """Under the display lock, discard only generated files. Originals follow the set's own rules."""
    copies = []
    oldest = (now() - KEEP_MS) * 1_000_000  # Copies expire after their last use, even for an older report.
    for path in dest.iterdir():
        match = generated(path.name)
        if not match or path in wanted:
            continue
        kind, key, name = match
        info = path.lstat()
        if not private_copy(info):
            continue
        source = DATA / kind / key / name
        if info.st_mtime_ns < oldest or not source.is_file() or source.resolve() != source or source.stat().st_nlink != 1:
            path.unlink()
        else:
            copies.append((info.st_mtime_ns, path, info.st_size))
    for i, (_, path, used) in enumerate(sorted(copies, reverse=True)):
        if i + len(wanted) >= KEEP or used > budget:
            path.unlink()
        else:
            budget -= used


def matches_display(target, image, size):
    """Trust a private display copy only if its bytes still match the saved picture."""
    try:
        info = target.lstat()
    except FileNotFoundError:
        return False
    if not private_copy(info):
        raise Failure("Invalid display copy.")
    if info.st_size != size:
        return False
    with opened(target, size, "display copy") as copy:
        if not private_copy(os.fstat(copy.fileno())):
            raise Failure("Invalid display copy.")
        while True:
            block = image.read(256 * 1024)
            if block != copy.read(256 * 1024):
                image.seek(0)
                return False
            if not block:
                return True


def preview(kind, key, *names):
    if (kind not in PREVIEW or not ID.fullmatch(key) or not names or len(names) > KEEP
            or any(not PREVIEW[kind].fullmatch(n) for n in names)):
        raise Failure("Invalid preview request.")
    source = DATA / kind / key
    with display_folder(create=True) as dest, ExitStack() as pending:
        if source.resolve(strict=True) != source:
            raise Failure("A preview folder is a link.")
        # A set is immutable. Validate the entire request before publishing any new picture.
        wanted = {dest / f"{kind}-{key}-{name}": name for name in names}
        budget = KEEP_BYTES
        staged = {}
        for target, name in wanted.items():
            with opened(source / name, budget, "picture") as image:
                info = os.fstat(image.fileno())
                if not info.st_size or info.st_nlink != 1 or info.st_uid != os.getuid():
                    raise Failure("Invalid source picture.")
                budget -= info.st_size
                if matches_display(target, image, info.st_size):
                    continue
                path = dest / f".pending-{target.name}"
                with open(path, "xb", opener=lambda p, flags: os.open(p, flags, 0o600)) as temp:
                    pending.callback(path.unlink, missing_ok=True)
                    shutil.copyfileobj(image, temp)
                    if temp.tell() != info.st_size:
                        raise Failure("The source picture changed.")
                staged[path] = target
        prune_displays(dest, wanted, budget)
        for path, target in staged.items():
            path.rename(target)
        for path in wanted:
            os.utime(path, follow_symlinks=False)
