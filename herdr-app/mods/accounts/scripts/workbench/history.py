"""The transcripts in the folder of a tool: which files they are, and a copy of them."""

import os
import shutil
import stat

from .records import CONTROL, info

# Where a tool keeps them: the folder, the folders inside it, such as one for each day, and the start of the file name.
PLACES = {
    "claude": [("projects", 1, "")],
    "codex": [("sessions", 3, "rollout-"), ("archived_sessions", 0, "rollout-")],
}
ENDINGS = (".jsonl", ".jsonl.zst")  # Codex compresses old ones.


def transcripts(folder, depth, start):
    """Each transcript at this depth. A link is refused, because it can lead to a file that is none."""
    data = folder.lstat()
    if not stat.S_ISDIR(data.st_mode) or data.st_uid != os.geteuid():
        raise ValueError(f"Unsafe history folder {folder}")
    for path in folder.iterdir():
        if path.name.startswith(".") or CONTROL.search(path.name):
            continue
        if path.is_symlink():
            raise ValueError(f"Link in the history: {path}")
        if depth:
            if path.is_dir():
                yield from transcripts(path, depth - 1, start)
        # A tool would take a name with - at the start for an option.
        elif path.name.startswith(start) and path.name.endswith(ENDINGS) and path.name[0] != "-":
            yield path


def has_history(tool, config):
    return any(info(config / name) and any(transcripts(config / name, depth, start))
               for name, depth, start in PLACES.get(tool, ()))


def transcript_count(tool, config):
    """To show it. A link or a folder that cannot be read is no reason to stop."""
    return sum(1 for name, depth, start in PLACES.get(tool, ()) for end in ENDINGS for _ in config.glob(f"{name}/{'*/' * depth}{start}*{end}"))


def copy_history(tool, source, config):
    """Never copy a login, settings, hooks, plugins or a program."""
    for name, depth, start in PLACES.get(tool, ()):
        if info(source / name):
            for path in transcripts(source / name, depth, start):
                if path.stat().st_mode & 0o111:
                    raise ValueError(f"Program in the history: {path}")
                copy(path, config / path.relative_to(source))


def copy(path, target):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as file:
        data = os.fstat(fd)
        if not stat.S_ISREG(data.st_mode) or data.st_nlink != 1 or data.st_uid != os.geteuid():
            raise ValueError(f"Unsafe history file {path}")
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with target.open("xb") as out:
            shutil.copyfileobj(file, out)
    os.utime(target, ns=(data.st_mtime_ns, data.st_mtime_ns))
