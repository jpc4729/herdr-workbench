"""The account that a run uses. Its login and the environment of the tool belong to session.py of the Accounts mod."""

import os
import shutil
import sys
from functools import cache

from search_index.files import SEARCH
from workbench.account import ready
from workbench.root import SCRIPTS
from workbench.tools import NAMES

from .failure import Failure

KEPT = ("HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "SHELL", "TERM")


def environment():
    return {**{key: os.environ[key] for key in KEPT if key in os.environ}, "PATH": SEARCH}


@cache
def first(tool):
    """The default account, or the next one that can start. The whole run keeps this choice, also its cleanup."""
    for found in ready((tool,)):
        return found.name
    raise Failure(f"Connect a {NAMES[tool]} account in Workbench.")


def program(tool, name=""):
    """The command that runs a tool with the login of this account, or of the first one."""
    name = name or first(tool)
    if not shutil.which(tool, path=SEARCH):
        raise Failure(f"{NAMES[tool]} is not installed.")
    return [sys.executable, "-ISB", str(SCRIPTS / "session.py"), "sharpen", name]
