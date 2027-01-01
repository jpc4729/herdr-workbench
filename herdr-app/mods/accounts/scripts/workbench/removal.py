"""Remove an account: its login, and its history if the user wants that.

.removing comes first and goes last. No session starts while it is there, and a removal that stopped goes on with the
answer in it. Nothing is lost before the last step, which moves the whole folder to the Trash.
"""

import fcntl
import os
import signal
import stat
import subprocess
import sys
from contextlib import contextmanager, suppress
from itertools import count
from shutil import which

from .account import checked, home_of, link_of, lock
from .handoff import forget_handoffs
from .in_use import check_unused, in_use, release
from .logout import LOGS_OUT, log_out
from .ask import clear_usage
from .records import info, locked, save
from .root import APP, ROOT, state_folder
from .status import email, sessions, state
from .template import LOGINS

# Where Antigravity and Grok keep their sessions. They write other files, such as logs, at any start.
SESSIONS = {
    "agy": [f"antigravity-cli/{name}"
            for name in ("conversations", "brain", "implicit", "conversation_summaries.db", "history.jsonl")],
    "grok": ["sessions", "agent-host/sessions", "agent-host-daemon/sessions"],
}


def facts(name):
    """What a removal would do, for the window. It changes nothing."""
    home = home_of(name)
    unlinks = {"size": "", "answers": ["unlink"], "users": [], "seen": seen(home)} if link_of(home) is not None else None
    try:
        found = checked(name, home)
    except (OSError, ValueError):
        if not unlinks:
            raise
        # Only the record goes, so the folder of the user can be gone or not safe. Nothing there is read.
        return {**unlinks, "status": "ready", "email": "", "sessions": 0}
    status, saved = state(home)
    known = {"status": status, "email": email(found), "sessions": sessions(found)}
    if unlinks:
        return {**unlinks, **known}
    check_removable(found, status, saved)
    return {**known, "size": size(found.home), "answers": answers(found, status, saved), "users": in_use(found).users,
            "seen": seen(home, known["email"])}


def seen(home, who=""):
    """What the user decides about. Another window can make a new account of that name while the question is open."""
    return f"{home.lstat().st_ino} {who}"


def answers(found, status, saved):
    if saved:
        return [saved]
    # A new sign-in that stopped at its very end can leave a login in a removed account.
    keep = found.tool in LOGS_OUT and (status != "removed" or info(found.home / ".ready"))
    return [*(["keep"] if keep else []), *(["delete"] if which("trash") else [])]


def size(home):
    done = subprocess.run(["du", "-sk", str(home)], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          check=False)
    kilobytes = int(done.stdout.split()[0]) if done.stdout else 0
    if kilobytes >= 1 << 20:
        return f"{kilobytes / (1 << 20):.1f} GB"
    return f"{kilobytes / 1024:.0f} MB" if kilobytes >= 1024 else f"{kilobytes} KB"


def remove(name, answer, shown=None):
    """`answer` is one of those in the facts. A removal that stopped takes only its own.

    `shown` is what the facts had as `seen`.
    """
    home = home_of(name)
    if answer != "unlink" and info(home / ".ready"):
        count_usage()
    # No session or sign-in starts from here to the end.
    with lock(home, exclusive=True):
        folder = link_of(home)
        if shown is not None and folder is not None and seen(home) != shown:
            raise ValueError(f"{name} is another folder than the one that you saw. Look again before you remove it")
        if folder is not None:
            unlink(home, folder, answer)
            return
        found = checked(name, home)
        if shown is not None and seen(home, email(found)) != shown:
            raise ValueError(f"{name} is another account than the one that you saw. Look again before you remove it")
        status, saved = state(home)
        check_removable(found, status, saved)
        if status == "removed" and answer == "keep" and not info(home / ".ready"):
            return  # Another window was first.
        check_answer(found, answer, status, saved)
        # A program that starts here must not run in the folder of the account.
        os.chdir("/")
        with announced(name):
            remove_own(found, answer, new=not saved)


def count_usage():
    """Insights counts tokens from the logs, but only of an account that can start. Kept logs can go later."""
    program = APP / "mods/workbench-prompt-insights/scripts/insights.py"
    if program.is_file() and info(ROOT / "state/workbench/insights/usage.json"):
        done = subprocess.run([sys.executable, "-ISB", str(program), "refresh"], stdin=subprocess.DEVNULL,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
        with warned():
            if done.returncode:
                raise ValueError("Insights could not count the last sessions before the removal")


def check_removable(found, status, saved):
    """agy can log out only of the keyring that it shares with the personal login, and how Grok logs out is not verified.

    So Workbench removes an account of these only if its first sign-in did not finish and nothing is lost with it.
    """
    if found.tool in LOGS_OUT:
        return
    if info(found.home / ".ready") or not (status == "pending" or saved == "delete"):
        raise ValueError("Workbench can remove only Claude Code and Codex accounts, "
                         "and others whose first sign-in did not finish")
    check_nothing_to_lose(found)


def check_nothing_to_lose(found):
    """A login can be there when only the check after it failed, and a session of an earlier use."""
    if found.tool in LOGS_OUT:
        return
    logins = (path for path in files(found.home) if path.name.lower() in LOGINS)
    places = (path for place in SESSIONS[found.tool] if info(found.config / place) for path in files(found.config / place))
    path = next(logins, None) or next(places, None)
    if path:
        raise ValueError(f"{found.name} stays, because {path} can be a login or session history. "
                         f"If you do not need it, move {found.home} to the Trash yourself")


def files(path):
    """Each file and link at or below this path. A folder that cannot be read is an error, because it can have anything."""
    if not stat.S_ISDIR(path.lstat().st_mode):
        yield path
        return
    try:
        inside = list(path.iterdir())
    except OSError as error:
        raise ValueError(f"Cannot read {path}: {error.strerror}") from None
    for entry in inside:
        yield from files(entry)


def check_answer(found, answer, status, saved):
    if saved and answer != saved:
        raise ValueError(f"The removal of {found.name} already started with the answer {saved}. Finish that one")
    if answer == "delete" and not which("trash"):
        raise ValueError(f"{found.name} cannot be deleted here, because this system has no trash command")
    if answer not in answers(found, status, saved):
        raise ValueError(f"{answer} is not possible with {found.name}")


@contextmanager
def announced(name):
    """Accounts waits on this lock to show a removal that an earlier window started.

    It is outside the folder of the account, where the wait would show as a program that has the account open.
    """
    with locked(lock_file(name)):
        yield


def wait(name):
    """Until no removal of the account runs. It touches nothing in the folder of the account."""
    home_of(name)
    with locked(lock_file(name), fcntl.LOCK_SH):
        pass


def lock_file(name):
    return state_folder("removals") / f"{name}.lock"


def remove_own(found, answer, new):
    removing = found.home / ".removing"
    who = email(found)
    # From here a signal stops only a removal that can take its marker back. The others go on without their window.
    stopped = []
    for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(number, lambda *_: stopped.append(True))
    try:
        # The marker comes before the checks, so that no session can start between them.
        save(removing, f"{answer}\n{who}\n")
        try:
            release(found)
            # A sign-in can have ended since the first check.
            check_nothing_to_lose(found)
            if stopped:
                raise ValueError("The removal was stopped")
        except (OSError, ValueError):
            if new:
                removing.unlink()
            raise
        new = False
        if found.tool in LOGS_OUT:
            checked(found.name, home_of(found.name))  # The wait for its programs can have taken some time.
            log_out(found)
        keep(found, who) if answer == "keep" else delete(found)
    except (OSError, ValueError) as error:
        now = "Nothing was removed" if new else f"Finish the removal of {found.name} in Accounts"
        raise ValueError(f"{error}. {now}") from None


def keep(found, who):
    with warned():
        clear_usage(found)
    for name in (".ready", ".pending"):
        (found.home / name).unlink(missing_ok=True)
    save(found.home / ".removed", f"removed\n{who}\n")
    (found.home / ".removing").unlink()


def delete(found):
    # A program that still runs there could make the folder again, or lose what it writes.
    check_unused(found)
    # What goes to the Trash is still the folder of the account, and no link.
    checked(found.name, home_of(found.name))
    with warned():
        forget_handoffs(found.name)
    subprocess.run(["trash", str(found.home)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, check=False)
    if info(found.home):
        raise ValueError(f"Could not move {found.home} to the Trash")


@contextmanager
def warned():
    """What does not stop a removal. The window that reads the warning can be gone."""
    try:
        yield
    except (OSError, ValueError) as error:
        with suppress(OSError):
            os.write(2, f"workbench: {error}\n".encode())


def unlink(home, folder, answer):
    """Stop using a folder of the user, and change nothing in it. The record of it moves aside, with the user's options."""
    if answer != "unlink":
        raise ValueError(f"Workbench only stops using {folder}, because it is your own folder")
    aside = state_folder("removals")
    names = (f"{home.name}.{number}" if number else home.name for number in count())
    home.rename(next(aside / name for name in names if not info(aside / name)))
