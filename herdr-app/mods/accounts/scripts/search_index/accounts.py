"""Which accounts are ready, and which were removed."""

import os

from workbench import account
from workbench import root as install

MARKERS = (".ready", ".pending", ".linked", ".removing", ".removed")


def ready(root):
    """The config folder of each account that can start now, after all the checks of a start."""
    os.environ["HOME"] = environment(root)["HOME"]
    if install.is_new():
        return {}
    install.check_root()
    return {found.name: str(found.config) for found in account.ready()}


def environment(root):
    # In a session of Antigravity, HOME can be its private folder in the root.
    home = os.environ.get("HOME", "")
    if not os.path.isabs(home) or (home + "/").startswith(root + "/"):
        home = "/"
    return {"HOME": home, "PATH": os.environ.get("PATH", "")}


def markers(root):
    """The files that say whether an account can be used. They differ after each sign-in and removal."""
    found = {}
    try:
        entries = list(os.scandir(root + "/accounts"))
    except FileNotFoundError:
        return found
    for entry in entries:
        if entry.is_dir(follow_symlinks=False):
            marks = found[entry.name] = {}
            for name in MARKERS:
                try:
                    info = os.lstat(f"{entry.path}/{name}")
                except FileNotFoundError:
                    continue
                marks[name] = info.st_ino, info.st_ctime_ns
    return found


def removed(found):
    return {profile for profile, marks in found.items() if ".removing" in marks or ".removed" in marks}
