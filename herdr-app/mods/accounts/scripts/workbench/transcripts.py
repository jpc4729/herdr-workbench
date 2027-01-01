"""The transcript of a Claude session, and a copy of it in another Claude account.

The transcript is projects/FOLDER/ID.jsonl, and the folder ID beside it has the subagents and the tool results.
"""

import json
import os
import re
import stat
from pathlib import Path

from .history import copy
from .records import info, locked

CHUNK = 1 << 20


def project_here(found):
    """The transcripts of the current folder. Claude Code keeps only the letters and digits of its name."""
    return found.config / "projects" / re.sub("[^A-Za-z0-9]", "-", os.getcwd())


def saved_here(found, key):
    """The transcript that a resume in this folder opens, if the session is of this folder and nobody has it open."""
    path = project_here(found) / f"{key}.jsonl"
    if path.parent.is_symlink() or not is_file(path) or not is_of_folder(path) or key in running(found):
        raise ValueError(f"{key} is not a saved session of this folder in {found.name}, or it is open")
    return path


def newest(found, key):
    """A worktree move can leave an older copy in another project. Claude Code resumes the one of the current folder."""
    here, projects = project_here(found), found.config / "projects"
    paths = [folder / f"{key}.jsonl" for folder in (projects.iterdir() if info(projects) else ()) if not folder.is_symlink()]
    path = max(filter(is_file, paths), key=lambda path: (path.parent == here, path.stat().st_mtime_ns), default=None)
    if not path:
        raise ValueError("This session has no saved transcript yet")
    return path


def is_file(path):
    try:
        return stat.S_ISREG(path.lstat().st_mode)
    except (FileNotFoundError, NotADirectoryError):
        return False


def is_of_folder(path):
    """Two folders can give the same project name. A session of the SDK is not one that a user can resume."""
    with path.open("rb") as lines:
        for line in lines:
            if b'"cwd":' not in line:
                continue
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if isinstance(row, dict) and isinstance(row.get("cwd"), str):
                return row["cwd"] == os.getcwd() and not str(row.get("entrypoint", "")).startswith("sdk")
    return False


def running(found):
    """The sessions that are open now. Claude Code has a small file for each of its processes."""
    folder, keys = found.config / "sessions", set()
    if not info(folder):
        return keys
    check_folder(folder)
    for path in folder.glob("*.json"):
        # A half-written file of one session must not hide the others.
        try:
            row = json.loads(path.read_bytes())
            if row["pid"] > 0:
                os.kill(row["pid"], 0)
                keys.add(row["sessionId"])
        except (OSError, ValueError, KeyError, TypeError, OverflowError):
            continue
    return keys


def has_other(target, owner, path):
    """If a resume here would take a copy of the target account that is not this transcript, or has more than it."""
    twin, here = target.config / path.relative_to(owner.config), project_here(target) / path.name
    return here != twin and info(here) or info(twin) and info(twin).st_size > path.stat().st_size


def transfer(owner, target, path):
    """Give the target account this transcript and the files beside it. What went on there stays, and a transcript there
    that differs stops this.

    Each file gets its name only when it is complete, and the transcript comes last. So a stop leaves the target with
    all of the session, or with the transcript that it had and some newer files beside it. The next try goes on.
    """
    twin, key = target.config / path.relative_to(owner.config), path.stem
    # The transcript can be missing there, but an account that can start always has this file.
    with locked(target.home / ".ready", seconds=2, busy=f"Another session is on its way to {target.name}. Try again"):
        if key in running(target):
            raise ValueError(f"This session is already open in {target.name}")
        for file in (path, twin):
            check_place(file)
        pairs = [(file, twin.parent / file.relative_to(path.parent)) for file in (*files_beside(path), path)]
        # Every check comes before the first copy.
        for file, there in [pair for pair in pairs if is_behind(*pair)]:
            put(file, there)


def check_folder(path):
    data = info(path)
    if data and (not stat.S_ISDIR(data.st_mode) or data.st_uid != os.geteuid()):
        raise ValueError(f"Unsafe folder {path}")


def check_place(path):
    """No link may lead a copy out of the account, on the way to a transcript or below it."""
    for folder in (path.parents[1], path.parent, path.with_suffix("")):
        check_folder(folder)
    for file in (path, *files_beside(path)):
        data = info(file)
        if data and (not stat.S_ISREG(data.st_mode) or data.st_nlink != 1):
            raise ValueError(f"Unsafe history file {file}")


def files_beside(path):
    """The files in the folder of the session, at any depth, with links to folders too."""
    def stop(error):
        raise error

    top = path.with_suffix("")
    for folder, folders, names in os.walk(top, onerror=stop) if info(top) else ():
        yield from (Path(folder, name) for name in names)
        yield from (Path(folder, name) for name in folders if Path(folder, name).is_symlink())


def is_behind(path, twin):
    """If the target account needs this file. It can have gone on there, also in a subagent only."""
    here, there = path.stat(), info(twin)
    if not there:
        return True
    if (there.st_size, there.st_mtime_ns) == (here.st_size, here.st_mtime_ns):
        return False
    if same_start(path, twin):
        return there.st_size < here.st_size
    if path.suffix == ".jsonl":
        raise ValueError(f"{twin} differs from {path}. Resume the session in the account that has it")
    # Claude Code writes its small files again, such as the title.
    return there.st_mtime_ns < here.st_mtime_ns


def same_start(one, other):
    """If the shorter file is the start of the longer one."""
    with one.open("rb") as first, other.open("rb") as second:
        while True:
            left, right = first.read(CHUNK), second.read(CHUNK)
            if not left or not right:
                return True
            size = min(len(left), len(right))
            if left[:size] != right[:size]:
                return False


def put(path, target):
    # No tool reads this name. The next transfer replaces what a killed one left.
    part = target.with_name(f".{target.name}.part")
    part.unlink(missing_ok=True)
    try:
        copy(path, part)
        part.replace(target)
    finally:
        part.unlink(missing_ok=True)
