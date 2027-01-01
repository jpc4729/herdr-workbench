"""Where a normal Herdr home reads existing Workbench data."""

import fcntl
import json
import os
import stat
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[2] / "herdr-app/mods/accounts/scripts"))
from workbench.records import CONTROL, Fields, info, read_json

DATA = Path(".local/share/herdr-workbench")
APP = Path(".config/herdr-app")


def folder(home, relative, *, create=False):
    """Check each step below the home. Do not write through a link or a folder that others can change."""
    path = home
    for name in ("", *relative.parts):
        path /= name
        if create and name:
            path.mkdir(mode=0o700, exist_ok=True)
        entry = info(path)
        if entry is None:
            return False
        if not stat.S_ISDIR(entry.st_mode) or entry.st_uid != os.geteuid() or entry.st_mode & 0o022:
            raise ValueError(f"Unsafe folder: {path}")
    return True


def choices(home):
    """What the user chose in setup.json, such as the folder of the projects and that of the profile."""
    setup = read_json(home / DATA / "setup.json", Fields([])) if folder(home, DATA) else {}
    if not isinstance(setup, dict) or getattr(setup, "repeated", False):
        raise ValueError("Invalid setup.json")
    for name in ("projects", "profile"):
        if name in setup:
            check(name, setup[name])
    return setup


def choose(home, folders):
    """The choices of the user with the folders that they gave now."""
    setup = dict(choices(home))
    for name, path in folders.items():
        if path:
            check(name, str(path))
            if not path.is_dir():
                raise ValueError(f"The folder of the {name} does not exist: {path}")
            setup[name] = str(path)
    return setup


def save(home, folders):
    """Each program of Workbench reads the choices here."""
    setup = choose(home, folders)
    if setup == choices(home):
        return
    folder(home, DATA, create=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=home / DATA, prefix=".setup.json-", delete=False) as part:
        part.write(json.dumps(setup, ensure_ascii=False, indent=2) + "\n")
    os.replace(part.name, home / DATA / "setup.json")


def hold(path):
    """Wait for the other programs that hold this file or folder, and keep it until this program ends."""
    fcntl.flock(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), fcntl.LOCK_EX)


def check(name, path):
    if not isinstance(path, str) or not path.startswith("/") or CONTROL.search(path):
        raise ValueError(f"Invalid {name} folder in setup.json")
