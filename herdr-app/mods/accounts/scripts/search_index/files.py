"""Files of the tools, read without following a link."""

import json
import os
import stat
from contextlib import contextmanager

from .fields import is_path, is_text, mapping

OWNER = os.getuid()
FOLDER = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
RECORD_BYTES = 16384
BLOCK = 1024 * 1024
# Where to look for a program. A relative folder could be one of a project.
SEARCH = os.pathsep.join(filter(os.path.isabs, os.get_exec_path())) or os.defpath


@contextmanager
def open_folder(path):
    if not is_path(path):
        raise PermissionError("Invalid path")
    fd = os.open("/", FOLDER)
    try:
        for part in path.split("/")[1:]:
            inner = os.open(part, FOLDER, dir_fd=fd)
            os.close(fd)
            fd = inner
        yield fd
    finally:
        os.close(fd)


@contextmanager
def open_child(parent, name):
    """A folder in an open folder, or None if there is none."""
    try:
        fd = os.open(name, FOLDER, dir_fd=parent)
    except (FileNotFoundError, NotADirectoryError):
        yield None
        return
    try:
        yield fd
    finally:
        os.close(fd)


@contextmanager
def open_file(path):
    """A tool can write in the file meanwhile. Its mark is from before, so the next refresh then reads it again."""
    parent, name = os.path.split(path)
    with open_folder(parent) as folder:
        fd = os.open(name, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW, dir_fd=folder)
    with os.fdopen(fd, "rb", buffering=128 * 1024) as file:
        mark_of(os.fstat(fd))
        yield file


@contextmanager
def lines(path):
    """The raw lines of a log. zstd gets the checked file, so it never opens one by its path."""
    with open_file(path) as file:
        if not path.endswith(".zst"):
            yield file
            return
        import shutil
        import subprocess

        # An account can have thousands of these, and a start that fails takes far longer than this.
        if not shutil.which("zstd", path=SEARCH):
            raise OSError("zstd is not installed")
        with subprocess.Popen(["zstd", "-dcq"], stdin=file, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={"PATH": SEARCH}) as done:
            yield done.stdout
            whole = not done.stdout.read(1)  # zstd fails if its reader stops early.
        if whole and done.returncode:
            raise OSError("zstd could not read the log")


def go_on(log, end, digest):
    """Go to the end of what an earlier read of a log had, or stay at the start if those bytes are not the same now.

    Returns the digest so far, or None. An edit in the middle can come with new lines at the end, so this compares all
    the old bytes.
    """
    import hashlib

    found = hashlib.sha256()
    block = memoryview(bytearray(min(end, BLOCK)))
    while end and (count := log.readinto(block[:end])):
        found.update(block[:count])
        end -= count
    if not end and found.digest() == digest:
        return found
    log.seek(0)
    return None


def mark_of(info):
    """What changes with each write of the file. Refuses a link and the file of another user."""
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != OWNER
            or not info.st_mode & 0o444):
        raise PermissionError("Not a file of this user")
    # As text, because SQLite has no number as large as that of a file can be.
    return f"{info.st_dev} {info.st_ino} {info.st_mtime_ns} {info.st_ctime_ns} {info.st_size}"


def mark(path):
    parent, name = os.path.split(path)
    with open_folder(parent) as folder:
        return mark_of(os.stat(name, dir_fd=folder, follow_symlinks=False))


class Inventory:
    """The marks of the files of one account. `unread` has the files and folders, with a final slash, that failed."""

    def __init__(self):
        self.marks = {}
        self.unread = set()

    def file(self, folder, base, name):
        path = f"{base}/{name}"
        try:
            self.marks[path] = mark_of(os.stat(name, dir_fd=folder, follow_symlinks=False))
        except FileNotFoundError:
            pass
        except OSError:
            self.unread.add(path)

    def tree(self, parent, base, name, depth, suffix):
        """Each file with this suffix, or one of them, up to `depth` folders down. A link is no file."""
        base = f"{base}/{name}"
        try:
            with open_child(parent, name) as folder:
                if folder is None:
                    return
                with os.scandir(folder) as entries:
                    for entry in entries:
                        if depth and entry.is_dir(follow_symlinks=False):
                            self.tree(folder, base, entry.name, depth - 1, suffix)
                        elif entry.name.endswith(suffix) and entry.is_file(follow_symlinks=False):
                            info = entry.stat(follow_symlinks=False)
                            if info.st_nlink == 1 and is_text(entry.name):
                                self._add(f"{base}/{entry.name}", info)
        except OSError:
            self.unread.add(base + "/")

    def _add(self, path, info):
        try:
            self.marks[path] = mark_of(info)
        except PermissionError:
            self.unread.add(path)

    def state(self):
        """All marks, also of what failed. So a file that can be read again, or is gone, is a change."""
        return {**self.marks, **dict.fromkeys(self.unread, "unread")}

    def fail(self, path):
        self.marks.pop(path, None)
        self.unread.add(path)

    def failed(self, path):
        return path in self.unread or path.startswith(tuple(p for p in self.unread if p.endswith("/")))


def small_record(path):
    """A private JSON object that a tool writes about a session that is open."""
    with open_file(path) as file:
        return mapping(json.loads(file.read(RECORD_BYTES)))  # A larger one is cut, and then no JSON.


def sqlite_uri(path, options):
    for char, code in ("%", "%25"), ("?", "%3f"), ("#", "%23"):
        path = path.replace(char, code)
    return f"file:{path}?{options}"
