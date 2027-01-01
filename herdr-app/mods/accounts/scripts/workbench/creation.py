"""Make the folder of a new account. It gets its name only when it is complete."""

import errno
import json
import os
import shutil
import tempfile
import time
from contextlib import contextmanager, suppress
from pathlib import Path
from shlex import quote

from .account import lock
from .records import private_dir
from .root import ACCOUNTS, SCRIPTS
from .template import CODEX_CONFIG
from .tools import TOOLS


@contextmanager
def new_home():
    """A folder that no other program takes for an account. It is locked, and goes at the end if nothing published it."""
    private_dir(ACCOUNTS, create=True)
    clear_abandoned()
    home = Path(tempfile.mkdtemp(prefix=".new-", dir=ACCOUNTS))
    try:
        with lock(home, exclusive=True):
            (home / "tmp").mkdir()
            yield home
    finally:
        shutil.rmtree(home, ignore_errors=True)


def clear_abandoned():
    """A killed import leaves a copy of the history, which no removal would find. A folder in use is locked."""
    for home in ACCOUNTS.glob(".new-*"):
        with suppress(OSError, ValueError):
            if time.time() - home.lstat().st_mtime > 60:  # A new one can have no lock yet.
                with lock(home, exclusive=True):
                    shutil.rmtree(home)


def publish(home, names):
    """Give the folder the first of these names that is free. The lock stays, because it is on the folder."""
    for name in names:
        try:
            # This replaces only an empty folder, which has no account. So of two programs, one gets the name.
            return home.rename(ACCOUNTS / name)
        except OSError as error:
            if error.errno not in (errno.ENOTEMPTY, errno.EEXIST, errno.ENOTDIR):
                raise
    raise ValueError(f"{name} already exists")


def fill(home, tool, template):
    """The folder of the tool with these settings, for an account whose sign-in is still to come."""
    config = home / TOOLS[tool].folder
    config.mkdir()
    for file in template:
        path = config / file.path
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as out:
            out.write(file.content)
        if file.program:
            path.chmod(0o700)
    if tool == "codex" and not template:
        (config / "config.toml").write_bytes(CODEX_CONFIG)
    if tool == "claude" and not os.path.lexists(config / "settings.json"):
        add_status_line(config)
    (home / ".pending").touch()
    return config


def add_status_line(config):
    """Claude Code has no status line of its own."""
    # A shell runs the command. A copy of a mod can lose the mode of a program, so name the shell.
    line = {"type": "command", "command": f"bash {quote(str(SCRIPTS / 'statusline.sh'))}", "refreshInterval": 60}
    (config / "settings.json").write_text(json.dumps({"statusLine": line}, indent=2) + "\n")
