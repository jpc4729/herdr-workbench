"""The files that each worker owns."""

import hashlib
import os
import stat
from pathlib import Path

from .failure import fail
from .names import NAME
from .run_files import read_json
from .terminals import attempt_of, events_snapshot, released, task_name


def owns_file(logs, name, attempt):
    """Holds the paths that an attempt owns, from `start --owns`."""
    return logs / f"{name}.a{attempt}.owns.json"


def read_owns(logs, name, attempt):
    """The real paths that an attempt owns, or [] for a start without `--owns`."""
    path = owns_file(logs, name, attempt)
    paths = read_json(path).get("paths", [])
    if isinstance(paths, list) and all(isinstance(p, str) and os.path.isabs(p) for p in paths):
        return paths
    raise ValueError(f"invalid owns file: {path}")


def owned_paths(given, cwd):
    """Each `--owns` path as a real absolute path. A relative path starts at
    the worker's cwd. A path can name a file that does not exist yet."""
    if not all(given):
        fail("an --owns path is empty")
    return sorted({os.path.realpath(cwd / path) for path in given})


def inside(path, folder):
    """Whether a real path is the folder or lies in it, also when the path of
    either differs in case, on a disk that ignores it. Only the text decides
    for a part of a path that does not exist yet."""
    path, folder = Path(path), Path(folder)
    if path == folder or folder in path.parents:
        return True
    # The same existing directory can have different spellings even when
    # the file below it has not been created yet.
    base = folder
    while not base.exists() and base.parent != base:
        base = base.parent
    suffix = folder.relative_to(base).parts
    return any(
        path.relative_to(place).parts[:len(suffix)] == suffix
        and place.exists() and os.path.samefile(place, base)
        for place in (path, *path.parents)
    )


def terminal_owns(terminal):
    """The paths that a worker's attempt owns, from its run folder."""
    run, name = terminal["labels"]["herd"], task_name(terminal)
    if not os.path.isabs(run) or not NAME.fullmatch(name or ""):
        return []
    return read_owns(Path(run) / "logs", name, attempt_of(terminal))


def check_owns(paths):
    """Refuse paths that another worker owns. Return the workers that own none.

    Two paths overlap when they are equal or one holds the other. The holders
    are the Workbench terminals of every coordinator that did not finish,
    also a worker of the user. The caller holds the lock of all starts, and a
    start writes its owns file before `hc run`. So no other start can take
    the paths between this check and the launch.
    """
    holders, unguarded = [], []
    for terminal in events_snapshot():
        if terminal["state"] == "finished" or "herd" not in terminal["labels"]:
            continue
        row = {
            "name": task_name(terminal),
            "run": terminal["labels"]["herd"],
            "terminal": terminal["address"],
            "released": released(terminal),
        }
        theirs = terminal_owns(terminal)
        shared = [p for p in theirs if any(inside(p, own) or inside(own, p) for own in paths)]
        if not theirs:
            unguarded.append(row)
        elif shared:
            holders.append({**row, "paths": shared})
    if holders:
        names = ", ".join(f"{holder['name']} ({holder['terminal']})" for holder in holders)
        fail(
            f"a live worker already owns a path of this start: {names}."
            " This is not a failed start.",
            "Keep the task queued until each holder in `holders` finished. Or start"
            " it with paths that no holder owns. Stop only a worker that you started.",
            code="owns_overlap",
            holders=holders,
        )
    return unguarded


def guard_fields(owns, unguarded):
    """The owned paths in a result, only for a start with `--owns`."""
    return {"owns": owns, "unguarded": unguarded} if owns else {}


def unguarded_step(unguarded):
    if not unguarded:
        return ""
    return (
        " Each worker in `unguarded` started without --owns, so herd.py cannot"
        " check its files: keep its files out of this task."
    )


def work_hash(paths):
    """A hash of the state of the owned paths, cheap also for a folder.

    It reads no file content: for each file below a path it takes the name,
    the type, the size and the modification time. It follows no link and
    skips `.git` folders. So a file that was written again with the same
    content counts as a change.
    """
    state = hashlib.sha256()

    def add(path):
        try:
            info = os.lstat(path)
        except OSError:
            state.update(f"{path}\0missing\n".encode("utf-8", "surrogateescape"))
            return False
        if stat.S_ISDIR(info.st_mode):
            return True
        line = f"{path}\0{stat.S_IFMT(info.st_mode)}\0{info.st_size}\0{info.st_mtime_ns}\n"
        state.update(line.encode("utf-8", "surrogateescape"))
        return False

    for path in paths:
        if not add(path):
            continue
        for folder, folders, files in os.walk(path):
            # os.walk lists links to directories in folders but never visits them.
            folders[:] = sorted(name for name in folders if name != ".git" and add(os.path.join(folder, name)))
            for name in sorted(files):
                add(os.path.join(folder, name))
    return state.hexdigest()
