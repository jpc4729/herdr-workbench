"""What the other modules share: the place of the sets, the limits, and how to open a file and start a program safely."""

import json
import os
import re
import stat
import subprocess as sp
import time
from contextlib import ExitStack
from pathlib import Path

from workbench import cache

ROOT = Path(cache.ROOT)
DATA = ROOT / "herdr-app/data"
KEEP = 200
KEEP_MS = 90 * 24 * 60 * 60 * 1000
KEEP_BYTES = 500 * 1000 * 1000
ID = re.compile(r"\d{13}-[0-9a-f]{16}")


class Failure(Exception):
    """What is wrong with the request or the save. It never has private text."""


class NoSession(Exception):
    """Why the window could not show a set of this process."""


def now():
    return time.time_ns() // 1_000_000


def program(*args, text="", seconds=20, failure=""):
    """The output of a command, or `failure`. Without output, "" does not tell one from the other."""
    env = {"PATH": os.pathsep.join(part for part in os.get_exec_path() if os.path.isabs(part)) or os.defpath, "HOME": os.environ["HOME"]}
    if args[0] == "git":
        env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull, GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="")
    if args[0] == "hc":
        from workbench.terminal import core_socket

        # A terminal names its Core. Without one, `hc` finds that of the user.
        env.update({key: os.environ[key] for key in ("HC_SESSION", "XDG_CONFIG_HOME", "XDG_STATE_HOME") if os.environ.get(key)})
        if socket := os.environ.get("HC_TERMINAL_SOCKET") or core_socket():
            env["HC_SOCKET"] = socket
    try:
        done = sp.run([str(arg) for arg in args], env=env, input=text, stdout=sp.PIPE, stderr=sp.DEVNULL,
                      encoding="utf-8", timeout=seconds, check=False)
    except (OSError, ValueError, sp.SubprocessError):
        return failure
    return failure if done.returncode else done.stdout


def opened(path, most, what):
    """A file of at most `most` bytes that the agent named, for reading. A link could show a file that nobody meant."""
    def opener(name, flags):
        return os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK)

    with ExitStack() as pending:
        try:
            file = pending.enter_context(open(path, "rb", opener=opener))
        except OSError as error:
            raise Failure(f"cannot read {what}: {'it is a link' if os.path.islink(path) else error.strerror}.") from None
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > most:
            limit = f"{most // 1024 ** 2} MB" if most >= 1024 ** 2 else f"{most // 1024} KB"
            raise Failure(f"{what} must be a file of at most {limit}.")
        pending.pop_all()  # The caller owns the checked file.
        return file


def parsed(output):
    """The JSON object of an output, or {}."""
    try:
        value = json.loads(output)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}
