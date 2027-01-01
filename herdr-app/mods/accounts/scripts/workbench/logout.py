"""Log Claude Code or Codex out of an account, and see that no login is left. The others are never logged out."""

import hashlib
import os
import subprocess
from shutil import which

from .environment import environment
from .ask import login_code
from .records import info
from .tools import find

LOGS_OUT = {"claude": (".credentials.json", ["auth", "logout"]), "codex": ("auth.json", ["logout"])}


def log_out(found):
    if is_logged_out(found):
        return
    # The check at the end decides, not the exit code.
    call(found, found.tool, *LOGS_OUT[found.tool][1])
    # Claude Code can leave the parts of a large login. With the first item, which is the main one, its logout failed.
    items = keychain_items(found)
    if items and not has_item(found, items[0]):
        for item in items:
            call(found, "security", "delete-generic-password", "-s", item)
    if not is_logged_out(found):
        raise ValueError(f"The login of {found.name} is still there, and its folder is as it was")


def is_logged_out(found):
    if info(found.config / LOGS_OUT[found.tool][0]) or any(has_item(found, item) for item in keychain_items(found)):
        return False
    return not which(found.tool) or login_code(found) == 3


def keychain_items(found):
    """The names that Claude Code gives to the Keychain items of this folder."""
    if found.tool != "claude" or not which("security"):
        return []
    key = hashlib.sha256(os.fsencode(found.config)).hexdigest()[:8]
    login = f"Claude Code-credentials-{key}"
    return [login, f"{login}-overflow-a", f"{login}-overflow-b", f"Claude Code-{key}"]


def has_item(found, item):
    """This only asks if the item exists. 44 means that it does not, and 37 and 50 that there is no keychain."""
    return call(found, "security", "find-generic-password", "-s", item) not in (37, 44, 50)


def call(found, program, *args):
    env = {**environment(found), "PWD": str(found.home)}
    return subprocess.run([find(program, env.get("PATH", "")), *args], cwd=found.home, env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False).returncode
