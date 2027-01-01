"""Connect a new account, and sign in again to one that exists.

.pending marks a sign-in that is not finished, and .ready one that was checked. No session starts while the first
exists, so a sign-in can stop at any step and go on later.
"""

import os
import shutil
import subprocess
from contextlib import contextmanager, suppress
from itertools import chain, count

from . import shell
from .account import Account, can_have_name, checked, has_login_file, home_of, lock, login_marker
from .agy import signed_in
from .creation import fill, new_home, publish
from .environment import environment
from .history import has_history
from .questions import ask, wait_for_enter
from .ask import clear_usage, login_code
from .records import info, record, save
from .root import ACCOUNTS
from .template import choose
from .tools import TOOLS, find


def connect(tool, name=None):
    if tool not in TOOLS:
        raise ValueError("connect takes claude, codex, agy or grok")
    if name is not None and not can_have_name(tool, name):
        raise ValueError(f"Invalid name of a {tool} account")
    if name is None and (stopped := unfinished(tool)):
        print(f"The sign-in of {stopped} did not finish, so this goes on with it. "
              f"Its settings are in {ACCOUNTS / stopped}", flush=True)
        return sign_in(stopped)
    confirm(tool)
    names = [f"{tool}-{name}"] if name else (f"{tool}-{number}" for number in chain(["default"], count(1)))
    if name:
        check_free(names[0])
    template = choose(tool)
    with new_home() as home:
        fill(home, tool, template)
        home = publish(home, names)
        found = checked(home.name, home)
        with retry_hint(found):
            first_login(found)
        finish(found)
    welcome(found)


def sign_in(name):
    home = home_of(name)
    with lock(home, exclusive=True):
        if info(home / ".removing"):
            raise ValueError(f"Finish the removal of {name} first")
        found = checked(name, home)
        mark_unfinished(found)
        first = login_marker(found) is None
        confirm(found.tool)
        with retry_hint(found):
            first_login(found) if first else repeat_login(found)
        finish(found)
    welcome(found, first)


def unfinished(tool):
    """The first account without a name whose sign-in did not finish. It keeps its ID, because workers need the default one.

    One with a history stays out: that can be an import, of another login.
    """
    for number in chain(["default"], count(1)):
        name = f"{tool}-{number}"
        home = ACCOUNTS / name
        if not info(home):
            return None
        if any(info(home / marker) for marker in (".ready", ".removed", ".removing")):
            continue
        # Another sign-in can have it open, or it is not safe.
        with suppress(OSError, ValueError), lock(home_of(name), exclusive=True):
            if not has_history(tool, checked(name, home).config):
                return name


def check_free(name):
    """Before the question for the settings. macOS ignores capitals in a name."""
    for home in ACCOUNTS.iterdir() if info(ACCOUNTS) else ():
        if home.name.lower() == name:
            if info(home / ".removed"):
                raise ValueError(f"{name} was removed. Connect it again in Accounts")
            if info(home / ".removing"):
                raise ValueError(f"Finish the removal of {name} first")
            raise ValueError(f"{name} already exists")


def confirm(tool):
    find(tool, os.environ.get("PATH", ""))
    question = "agy can share the OS keyring and change your personal login. Type yes to continue: "
    if tool == "agy" and ask(question) != "yes":
        raise ValueError("The sign-in was cancelled")


def mark_unfinished(found):
    ready, pending, removed = (found.home / name for name in (".ready", ".pending", ".removed"))
    was_removed = record(removed) is not None
    # An earlier Workbench left no marker after a first sign-in that did not finish.
    if (was_removed or not info(ready)) and not info(pending):
        pending.touch(mode=0o600)
    # The account stays removed until its tool is signed in again.
    if was_removed:
        ready.unlink(missing_ok=True)
    if record(pending):
        raise ValueError(f"Invalid sign-in marker of {found.name}")


@contextmanager
def retry_hint(found):
    try:
        yield
    except (OSError, ValueError) as error:
        raise ValueError(f"{error}. Sign in to {found.name} again in Accounts") from None


def finish(found):
    (found.home / ".pending").unlink()
    # Search keeps the history hidden while the account has this marker.
    (found.home / ".removed").unlink(missing_ok=True)


def welcome(found, first=True):
    """The account is ready and no longer locked, so sessions can start while its plugins install."""
    complete = True
    if first and found.tool == "claude":
        from .plugins import install

        complete = install(found)
    print(f"Connected {found.name}.", flush=True)
    if not complete:
        wait_for_enter()


def first_login(found):
    if found.tool == "agy":
        check_keyring(found)
    save(found.home / ".ready", log_in(found))


def repeat_login(found):
    if found.tool == "agy" and (email := signed_in(found)) is not None:
        check_same(found, email)
    # A tool can replace the login before a check of it fails.
    (found.home / ".pending").touch(mode=0o600)
    check_same(found, log_in(found))
    clear_usage(found)


def check_same(found, email):
    if email.encode() != login_marker(found):
        raise ValueError("Antigravity is signed in to a different account. Check the login before you continue")


def check_keyring(found):
    """A sign-in that stopped can have left a login here. One that an empty profile has too is of the system keyring."""
    # The lock of this account covers the name too, so what is there is from a check that was killed.
    empty = ACCOUNTS / f".empty-{found.name}"
    shutil.rmtree(empty, ignore_errors=True)
    with suppress(OSError, ValueError):
        if signed_in(found) is None:
            return
    config = empty / TOOLS["agy"].folder
    config.mkdir(parents=True)
    (empty / "tmp").mkdir()
    try:
        if signed_in(Account(found.name, "agy", empty, config, None)) is not None:
            raise ValueError("Antigravity found a login in a new profile. Check your system keyring")
    finally:
        shutil.rmtree(empty, ignore_errors=True)


def log_in(found):
    """Run the sign-in of the tool, and check it. The email of an Antigravity login, or nothing."""
    tool, env = found.tool, environment(found)
    command = [find(tool, env.get("PATH", "")), *(["auth"] if tool == "claude" else []), "login"]
    if subprocess.run(command, cwd=found.home, env={**env, "PWD": str(found.home)}, check=False,
                      umask=shell.umask).returncode:
        raise ValueError(f"The {tool} login failed")
    checked(found.name, found.home)
    if not has_login_file(found):
        raise ValueError(f"{tool} did not keep its login in the folder of the account")
    email = signed_in(found) if tool == "agy" else ""
    if email is None or tool != "agy" and login_code(found):
        raise ValueError(f"The {tool} login could not be verified")
    checked(found.name, found.home)
    return email
