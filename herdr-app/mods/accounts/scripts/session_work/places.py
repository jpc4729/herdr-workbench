"""In which folder and in which Git checkout something happened. A session can name thousands of paths, so each look at
the disk counts.
"""

import os
import re
from functools import cache

# What can stand between two paths, or between a path and its option or variable.
BETWEEN = re.compile("[=:,@]")


@cache
def checkout(folder):
    """The top folder of its checkout, or None. A linked worktree has a file .git."""
    if os.path.lexists(folder + "/.git"):
        return folder
    parent = os.path.dirname(folder)
    return None if parent == folder else checkout(parent)


def is_in_checkout(path, folder):
    """Whether a real path is in the checkout of a folder or, outside Git, in the folder itself."""
    if not os.path.isdir(folder):
        return False
    folder = os.path.realpath(folder)
    top = checkout(folder)
    return checkout(path) == top and (path + "/").startswith((top or folder).rstrip("/") + "/")


def ran_in(cwd, first, words):
    """The real folder where a command ran, or None if that is not sure.

    `first` is the folder that it went to, and `words` its other words, each with whether it names a program. A command
    with a path in another checkout works there too, and a folder that is gone can have been a checkout. `cwd` is "" if
    the record does not tell it.
    """
    path = os.path.join(cwd, os.path.expanduser(first))
    if not path.startswith("/"):
        return None
    path = path.rstrip("/") or "/"
    folder = os.path.realpath(path)
    climbs = ".." in path.split("/")
    if os.path.isdir(path):
        # The shell leaves a link by its name, and a program by its target.
        if climbs and os.path.realpath(os.path.normpath(path)) != folder:
            return None
    elif climbs or os.path.lexists(path) or checkout(folder):
        return None
    top = checkout(folder)
    return folder if all(_is_near(path, top, part, program)
                         for word, program in words for part in _parts(word)) else None


def _parts(word):
    """All that can be a path in a word, as in `-C../api`, `DIR=../api`, `src:/api` and `file:///api/a.ts`."""
    for part in {word, *BETWEEN.split(word)}:
        options = re.match(r"-\w+", part)
        # Nothing shows where the options end and a folder starts, as in `-sCapi`.
        yield from (part[n:] for n in range(2, options.end() + 1)) if options else (part,)


def _is_near(folder, top, word, program):
    if "$" in word:
        return False
    word = re.sub("^/+", "/", os.path.expanduser(word))
    if program and "/" not in word or word.startswith("/dev/"):
        return True
    path = os.path.join(folder, word)
    gone = 0
    while not os.path.exists(path) and path not in (folder, "/"):
        path = os.path.dirname(path)
        gone += 1
    if gone and path in (folder, "/"):
        return True  # Nothing of it exists, so it is no path, such as the pattern `/orders`.
    found = checkout(os.path.realpath(path))
    # A program outside of all checkouts is one of the system.
    return gone < 2 and (found == top or program and found is None)
