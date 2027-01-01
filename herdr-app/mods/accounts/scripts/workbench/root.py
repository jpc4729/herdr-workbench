"""Where Workbench is, and the check that its folder is safe to use."""

import os
import stat
from pathlib import Path

from . import cache
from .records import CONTROL, info, private_dir, read_json, record

SCRIPTS = Path(__file__).parents[1]
APP = Path(cache.APP)
ROOT = Path(cache.ROOT)
ACCOUNTS = ROOT / "accounts"
MARKER = ROOT / ".workbench-root"
# What the mods that need no account make here: each folder with the folders in it.
FROM_MODS = {"cache": ("python", "voice"), "herdr-app": ("data",), "state": ("plans", "workbench")}
# And what the user or Finder can put here first. An update that stopped can leave a part of setup.json.
FROM_USER = (".DS_Store", "pins", "projects", "setup.json")


def check_place():
    """The part of check_root that needs no folder there yet."""
    home = Path(os.environ.get("HOME", ""))
    for path in (ROOT, home):
        if not path.is_absolute() or ".." in path.parts or CONTROL.search(str(path)):
            raise ValueError("Invalid home or Workbench root")
    providers = (".claude", ".codex", ".agy", ".gemini", ".grok")
    if any(part.lower().partition("-")[0] in providers for part in ROOT.parts) or any(
        ROOT.is_relative_to(os.environ[key]) for key in ("CLAUDE_CONFIG_DIR", "CODEX_HOME", "GEMINI_HOME", "GROK_HOME")
        if key in os.environ
    ):
        raise ValueError("The Workbench root must be outside provider homes")
    if any(path.is_symlink() for path in (*reversed(ROOT.parents), ROOT, ROOT / "herdr-app")):
        raise ValueError("Invalid link in the Workbench root")
    if home.is_relative_to(ROOT) or info(ROOT) and home.samefile(ROOT):
        raise ValueError("Use a dedicated Workbench root")


def check_root():
    check_place()
    private_dir(ROOT)
    marker = record(MARKER, 1)
    if marker is None:
        raise ValueError("Missing Workbench root marker")
    if marker:
        raise ValueError("Invalid Workbench root marker")
    chosen_folder("projects")
    if info(ROOT / "tmp"):
        private_dir(ROOT / "tmp")
    if info(ACCOUNTS):
        private_dir(ACCOUNTS)


def make_root():
    """The first account can come before any other file of Workbench."""
    check_place()
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    if is_new():
        made = [ROOT / top / name for top, names in FROM_MODS.items() for name in ("", *names)]
        for folder in (ROOT, *made):
            if info(folder):
                folder.chmod(0o700)  # Another mod can make them with the umask of the terminal.
        MARKER.touch(mode=0o600)
    check_root()
    if APP != ROOT / "herdr-app":
        (ROOT / "herdr-app").mkdir(mode=0o700, exist_ok=True)  # The data parent stays in the same place.


def is_new():
    """If Accounts can take this folder: it is missing or empty, or has only what the other mods and the user make in it."""
    if info(MARKER):
        return False
    return not info(ROOT) or is_own(ROOT) and all(
        path.name in FROM_USER or path.name.startswith(".setup.json-") or path.name in FROM_MODS and is_own(path)
        and all(inside.name == ".DS_Store" or inside.name in FROM_MODS[path.name] and is_own(inside)
                for inside in path.iterdir())
        for path in ROOT.iterdir())


def is_own(folder):
    """If only you can write in it. A link is no folder."""
    data = folder.lstat()
    return stat.S_ISDIR(data.st_mode) and data.st_uid == os.geteuid() and not data.st_mode & 0o022


def chosen_folder(name):
    """The user's own folder for the projects or the profile, or None."""
    settings = read_json(ROOT / "setup.json")
    if not isinstance(settings, dict) or name not in settings:
        return None
    path = settings[name]
    if not isinstance(path, str) or not path.startswith("/") or CONTROL.search(path):
        raise ValueError(f"Invalid folder of the {name} in setup.json")
    return Path(path)


def check_writable(path):
    """See that a folder can be made or written, without making any part of it."""
    while not info(path):
        path = path.parent
    if path.is_symlink() or not path.is_dir() or not os.access(path, os.W_OK | os.X_OK):
        raise ValueError(f"Cannot write in {path}")


def state_folder(name, check=False):
    folder = ROOT
    for part in ("state", "workbench", name):
        folder /= part
        if check and not info(folder):
            break
        private_dir(folder, create=not check)
    if check:
        check_writable(folder)
    return folder
