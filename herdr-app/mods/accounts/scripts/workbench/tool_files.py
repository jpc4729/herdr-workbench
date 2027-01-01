"""The files and folders of the tools, also those of a repository, for the mods that show what is in them.

A repository can come from anyone, so a file of it can be huge, a link to a device or without permission.
"""

import functools
import json
import os
import re
import stat
from pathlib import Path

try:
    from tomllib import loads as toml
except ImportError:  # before Python 3.11
    from .toml import loads as toml

LARGE = 1 << 22
DIGITS = re.compile(r"(?<!\d)\d{4000}")  # Python 3.9 needs minutes for a number like this
MOST = 200  # of one kind in one folder


def text(path):
    """The words of a file, "" if there is none, or None if it cannot be read."""
    try:
        info = os.stat(path)
        if not stat.S_ISREG(info.st_mode) or info.st_size > LARGE:
            return None
        words = Path(path).read_text(encoding="utf-8", errors="replace")
    except (FileNotFoundError, NotADirectoryError):
        return ""
    except (OSError, ValueError):
        return None
    return None if DIGITS.search(words) else words


@functools.cache
def data(path):
    """A JSON or TOML file, {} if there is none, or None if it cannot be read.

    Many servers and accounts need the same file, so a list reads it only once. A caller must not change the result."""
    words = text(path)
    if not words:
        return None if words is None else {}
    try:
        found = json.loads(words) if path.suffix == ".json" else toml(words)
    except (RecursionError, ValueError):
        return None
    return found if isinstance(found, dict) else None


def table(value, *keys):
    for key in keys:
        value = value.get(key) if isinstance(value, dict) else None
    return value if isinstance(value, dict) else {}


def listed(folder, pattern):
    try:
        return sorted(folder.glob(pattern))[:MOST]
    except OSError:
        return []


def parents(folder):
    """The folders from the root of the repository down to this one, and if it is one."""
    chain = [folder, *folder.parents]
    top = next((i for i, path in enumerate(chain) if (path / ".git").exists()), None)
    return (list(reversed(chain[:top + 1])), True) if top is not None else ([folder], False)


def short(path):
    """A path as a person reads it."""
    home = Path.home()
    if path == home:
        return "~"
    return f"~/{path.relative_to(home)}" if path.is_relative_to(home) else str(path)
