"""One account: its private folder, its markers and its lock."""

import fcntl
import os
import re
import stat
import time
from collections import namedtuple
from contextlib import contextmanager, suppress
from pathlib import Path

from .records import CONTROL, check_record, info, private_dir, record, take
from .root import ACCOUNTS
from .tools import TOOLS

# `linked` is the exact text of .linked, if the user keeps the tool's folder elsewhere. Never write there.
Account = namedtuple("Account", "name tool home config linked")
NAME = re.compile(r"[a-z0-9][a-z0-9_-]{0,31}")
EMAIL = re.compile(r"[^@\s\x00-\x1f\x7f-\x9f]+@[^@\s\x00-\x1f\x7f-\x9f]+")
EMAIL_LIMIT = 16 * 1024


def is_number(suffix):
    return bool(re.fullmatch("[1-9][0-9]{0,9}", suffix)) and int(suffix) <= 0xffffffff


def can_have_name(tool, name):
    """Only Claude and Codex accounts can have a name that the user chose."""
    return tool in ("claude", "codex") and name != "default" and bool(NAME.fullmatch(name))


def tool_of(name):
    tool, _, suffix = name.partition("-")
    if tool in TOOLS and (suffix == "default" or is_number(suffix) or can_have_name(tool, suffix)):
        return tool
    raise ValueError("Invalid account ID")


def order(name):
    """The default account first, then the numbers, then the names."""
    suffix = name.partition("-")[2]
    if suffix == "default":
        return 0, ""
    return (int(suffix), "") if is_number(suffix) else (1 << 32, suffix)


def names():
    """The accounts of each tool, the default one first. Other folders do not count."""
    found = []
    for name in os.listdir(ACCOUNTS) if info(ACCOUNTS) else ():
        with suppress(ValueError):
            found.append((list(TOOLS).index(tool_of(name)), order(name), name))
    return [name for *_, name in sorted(found)]


def linked_folder(spelling):
    path = Path(spelling)
    if not path.is_absolute() or ".." in path.parts or CONTROL.search(spelling):
        raise ValueError("Invalid folder of a linked account")
    data = info(path)
    if not data:
        raise ValueError(f"The folder {path} is gone")
    if not stat.S_ISDIR(data.st_mode) or data.st_uid != os.geteuid() or data.st_mode & 0o022:
        raise ValueError("Only you may write to the folder of a linked account")
    return path


def own_folder(home, tool):
    config = home / TOOLS[tool].folder
    private_dir(config)
    for folder in (home, config):
        with os.scandir(folder) as entries:
            for entry in entries:
                data = entry.stat(follow_symlinks=False)
                if stat.S_ISLNK(data.st_mode) or (stat.S_ISREG(data.st_mode) and data.st_nlink != 1):
                    raise ValueError(f"Unsafe link in {folder}")
    for name in (".local/share", ".local/state", ".cache/workbench", ".cache/workbench-limits"):
        if (home / name).is_symlink():
            raise ValueError("Unsafe account directory")
    if tool in ("codex", "grok"):
        login = config / "auth.json"
        if data := info(login):
            check_record(data, login)
    if tool == "codex":
        from .codex import check_storage

        check_storage(config)
    return config


def has_login_file(found):
    """Codex and Grok keep the login in a file. The others are asked."""
    return found.tool not in ("codex", "grok") or os.path.exists(found.config / "auth.json")


def login_marker(found):
    """The content of .ready: the email of an Antigravity login, and nothing for the others. None without a login."""
    ready = record(found.home / ".ready", EMAIL_LIMIT + 1)
    if ready is None:
        return None
    if found.tool == "agy":
        valid = len(ready) <= EMAIL_LIMIT and EMAIL.fullmatch(ready.decode())
    else:
        valid = ready == b""
    if not valid:
        raise ValueError(f"Invalid login marker of {found.name}")
    return ready


def check_signed_in(found):
    if info(found.home / ".pending") or login_marker(found) is None or not has_login_file(found):
        raise ValueError(f"Sign in to {found.name} in Accounts")


def home_of(name):
    tool_of(name)
    # Match the exact spelling also on a case-insensitive filesystem.
    if not info(ACCOUNTS) or name not in os.listdir(ACCOUNTS):
        raise ValueError(f"There is no account {name}")
    private_dir(ACCOUNTS / name)
    return ACCOUNTS / name


def link_of(home):
    """The folder of the user that this account uses, or None."""
    linked = record(home / ".linked")
    return None if linked is None else linked.decode().rstrip("\n")


def checked(name, home):
    """The account in this folder, if the folder is safe. This says nothing of its login."""
    tool = tool_of(name)
    if info(home / "tmp"):
        private_dir(home / "tmp")
    linked = link_of(home)
    config = own_folder(home, tool) if linked is None else linked_folder(linked)
    return Account(name, tool, home, config, linked)


@contextmanager
def lock(home, exclusive=False):
    """Starts and checks share an account. A sign-in or a removal has it alone, and nothing waits for that."""
    fd = os.open(home, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        end = time.monotonic() + 30
        while not take(fd, fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH):
            # Accounts can ask for the status at this moment, which takes some seconds. Then the lock is only shared.
            if not exclusive or not take(fd, fcntl.LOCK_SH) or time.monotonic() > end:
                raise ValueError("Finish signing in or removing this account first")
            fcntl.flock(fd, fcntl.LOCK_UN)
            time.sleep(0.05)
        yield
    finally:
        os.close(fd)


@contextmanager
def account(name):
    """The account, checked, and locked against a sign-in or a removal at the same time."""
    home = home_of(name)
    with lock(home):
        if info(home / ".removed") or info(home / ".removing"):
            raise ValueError(f"{name} was removed or is being removed")
        found = checked(name, home)
        check_signed_in(found)
        yield found


def ready(tools=TOOLS):
    """Each account of these tools that can start now, after all the checks of a start, and locked for its turn of the loop."""
    for name in names():
        if tool_of(name) in tools:
            # One that is not safe, or not signed in, is not there.
            with suppress(OSError, ValueError), account(name) as found:
                yield found
