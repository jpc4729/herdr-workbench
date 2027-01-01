"""The handoffs: what a new session reads of earlier ones. Each is a private folder with a UUID as its name.

Its file `account` has a line for each account that a session is from, and handoff.md is what the new session reads first.
"""

import fcntl
import os
import re
import time
from contextlib import suppress

from .records import UUID, check_record, info, private_dir, record
from .root import ROOT, state_folder

HANDOFF_FILE = re.compile(r"account|\.expiring-[0-9]+|\.part|(?:handoff|transcript|session-[1-9][0-9]*(?:-all)?)\.md")


def save_handoff(files):
    """Write the files and give the key.

    The accounts come first, so that a removal finds what a killed process left. A folder without handoff.md opens in
    no session, so that one comes last, and only when it is complete.
    """
    import shutil
    from uuid import uuid4

    key = str(uuid4())
    folder = state_folder("handoffs") / key
    folder.mkdir(mode=0o700)
    try:
        for name in sorted(files, key=lambda name: (name == "handoff.md", name != "account")):
            part = folder / ".part"
            part.write_text(files[name], "utf-8", "replace")
            part.rename(folder / name)
    except BaseException:
        shutil.rmtree(folder)
        raise
    return key


def expire_handoff(path, cutoff):
    private_dir(path)
    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Creating a marker already changes the directory's mtime. Put its
        # original Unix time in the name so the next start can retry at once.
        names = set(os.listdir(fd))
        marker = next((name for name in names if name.startswith(".expiring-")), None)
        if marker:
            stamp = marker.removeprefix(".expiring-")
            if not re.fullmatch(r"0|[1-9][0-9]*", stamp):
                return
            data = os.stat(marker, dir_fd=fd, follow_symlinks=False)
            check_record(data, path / marker)
            if data.st_size:
                return
            modified = int(stamp)
            names.remove(marker)
        else:
            modified = os.fstat(fd).st_mtime
        if not 0 <= modified < cutoff:
            return
        # Also one that a killed process left before it was complete.
        if not all(map(HANDOFF_FILE.fullmatch, names)):
            return
        # Check every file before removing any. Never descend into a link or an unknown folder.
        for name in names:
            check_record(os.stat(name, dir_fd=fd, follow_symlinks=False), path / name)
        # An interrupted sweep must leave the copies identifiable for both
        # another sweep and account removal.
        if not marker:
            marker = f".expiring-{int(modified)}"
            os.close(os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd))
        for name in names - {"account", "handoff.md"}:
            os.unlink(name, dir_fd=fd)
        for name in ("handoff.md", "account", marker):
            if name in names or name == marker:
                os.unlink(name, dir_fd=fd)
        path.rmdir()
    finally:
        os.close(fd)


def sweep_handoffs():
    """Delete the handoffs older than seven days."""
    folder = ROOT / "state/workbench/handoffs"
    cutoff = time.time() - 7 * 24 * 3600
    with suppress(OSError, ValueError):
        private_dir(folder)
        for path in folder.iterdir():
            if UUID.fullmatch(path.name):
                with suppress(OSError, ValueError):  # Another start can remove the same copy.
                    expire_handoff(path, cutoff)


def forget_handoffs(name):
    """Delete the copies of the history of an account, also those that have other accounts too. A file of the user stays."""
    folder = state_folder("handoffs", check=True)  # A link would lead to files that are no copies.
    left = []
    for path in folder.iterdir() if info(folder) else ():
        if UUID.fullmatch(path.name):
            try:
                private_dir(path)
                if name in (record(path / "account") or b"").decode().split("\n"):
                    # That file goes last, so that a removal that stops here still finds the copies.
                    files = sorted(path.iterdir(), key=lambda file: file.name == "account")
                    if not all(HANDOFF_FILE.fullmatch(file.name) for file in files):
                        raise ValueError
                    for file in files:
                        file.unlink()
                    path.rmdir()
            except FileNotFoundError:  # The start of a session can expire the same copy.
                continue
            except (OSError, ValueError):
                left.append(str(path))
    if left:
        raise ValueError(f"Could not delete all handoffs of {name}, which are copies of its history: {', '.join(left)}")
