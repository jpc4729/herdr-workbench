"""The cache that only the user can read, and the compiled modules in it.

This runs before any other import, so it uses only modules that are part of the interpreter.
"""

import posix
import stat
import sys

BYTECODE_FILES = 512
BYTECODE_BYTES = 8 * 1024 * 1024
# From the place of this file, because a terminal can inherit the environment of a different Workbench.
APP = __file__.rsplit("/", 5)[0].rstrip("/")
OWN_HOME = "/.config/herdr-app"
ROOT = APP[:-len(OWN_HOME)] + "/.local/share/herdr-workbench" if APP.endswith(OWN_HOME) else APP.rpartition("/")[0]


def check(info, folder=False):
    """Refuse what another user can read, and a file with a second name."""
    kind = stat.S_ISDIR(info.st_mode) if folder else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
    if not kind or info.st_uid != posix.geteuid() or info.st_mode & 0o077:
        raise PermissionError("Not private")


def make_folder(path):
    try:
        posix.mkdir(path, 0o700)
    except FileExistsError:
        pass
    check(posix.lstat(path), folder=True)
    return path


def folder(root):
    posix.umask(0o077)
    path = ""
    for part in root.split("/")[1:]:
        path += "/" + part
        if part in ("", ".", "..") or not stat.S_ISDIR(posix.lstat(path).st_mode):
            raise PermissionError("Invalid root")
    if path != root:
        raise PermissionError("Invalid root")
    check(posix.lstat(root), folder=True)
    return make_folder(root + "/cache")


def use_bytecode():
    """Keep compiled modules in the cache. The Python of macOS otherwise compiles its own library on each start."""
    try:
        posix.lstat(ROOT + "/cache")
        _use(make_folder(folder(ROOT) + "/python"))
    except OSError:
        pass  # A new or a wrong root. The program works without the cache, and says what is wrong.


def _use(base):
    if not _is_good(base):
        # Each new version of Python adds its own files, and Python must never run what another user can write.
        import shutil

        shutil.rmtree(base)
        make_folder(base)
    sys.pycache_prefix = base
    sys.dont_write_bytecode = False


def _is_good(base):
    try:
        return _within_limits(base)
    except PermissionError:
        return False


def _within_limits(base):
    # Python runs what is in these files, so check all of them first.
    folders = [base]
    count = size = 0
    while folders:
        with posix.scandir(folders.pop()) as entries:
            for entry in entries:
                try:
                    info = entry.stat(follow_symlinks=False)
                except FileNotFoundError:
                    continue  # Another start just gave its new file the final name.
                folder = stat.S_ISDIR(info.st_mode)
                check(info, folder)
                if folder:
                    folders.append(entry.path)
                else:
                    size += info.st_size
                count += 1
    return count <= BYTECODE_FILES and size <= BYTECODE_BYTES
