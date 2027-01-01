"""The tool folders that the user already has. An account can use one where it is, or start with a copy of its history."""

import json
import os
import stat
from collections import defaultdict
from pathlib import Path

from .account import checked, has_login_file, tool_of
from .agy import signed_in
from .creation import fill, new_home, publish
from .history import copy_history
from .ask import login_code
from .records import info, save
from .root import ACCOUNTS
from .template import choose
from .tools import TOOLS, find


def sources():
    """The folder of each source. A source has the name of the account that it gives, if no other gives the same."""
    home = Path(os.environ["HOME"])
    # macOS ignores capitals in a name.
    taken = {name.lower() for name in os.listdir(ACCOUNTS)} if info(ACCOUNTS) else set()
    names = defaultdict(list)
    for folder in subfolders(home):
        name = personal_account(folder)
        if name and name not in taken:
            names[name].append(folder)
    found = {}
    for name, folders in names.items():
        for folder in folders:
            found[name if len(folders) == 1 else f"{folder.name}/{name}"] = folder
    # Sideflow is an earlier name of Workbench, from before its first public version.
    for label in ("workbench", "sideflow"):
        accounts = home / f".local/share/herdr-{label}/accounts"
        if accounts == ACCOUNTS or not accounts.is_dir() or accounts.resolve() != accounts:
            continue
        for folder in subfolders(accounts):
            tool = account_tool(folder.name)
            if tool and folder.name not in taken:
                found[f"{label}/{folder.name}"] = folder / TOOLS[tool].folder
    return found


def subfolders(folder):
    return [path for path in folder.iterdir() if path.is_dir() and not path.is_symlink()]


def account_tool(name):
    try:
        return tool_of(name)
    except ValueError:
        return None


def personal_account(folder):
    """The account that a folder such as ~/.claude or ~/.codex-work gives, or None."""
    tool, dash, suffix = folder.name[1:].partition("-")
    if tool == "gemini":
        # Other programs of Google use this folder too.
        inside = info(folder / "antigravity-cli")
        tool = "agy" if inside and stat.S_ISDIR(inside.st_mode) else ""
    name = f"{tool}-{suffix if dash else 'default'}"
    return name if folder.name.startswith(".") and account_tool(name) else None


def folders():
    """For the window. Only a folder in the home of the user can stay where it is."""
    home = Path(os.environ["HOME"])
    return [{"source": source, "id": account_of(source), "folder": str(folder), "use": folder.parent == home}
            for source, folder in sorted(sources().items())]


def account_of(source):
    return source.rpartition("/")[2]


def find_source(source):
    folder = sources().get(source)
    if not folder:
        raise ValueError("Unknown folder, or one whose account exists already")
    data = info(folder)
    if not data or not stat.S_ISDIR(data.st_mode) or data.st_uid != os.geteuid():
        raise ValueError(f"Unsafe folder {folder}")
    return folder


def import_history(source):
    folder = find_source(source)
    name = account_of(source)
    tool = tool_of(name)
    template = choose(tool)
    with new_home() as home:
        config = fill(home, tool, template)
        copy_history(tool, folder, config)
        if tool == "claude":
            keep_days(folder, config)
        publish(home, [name])
    print(f"Imported {name}. Sign in to it in Accounts.")


def keep_days(folder, config):
    """Claude Code deletes old transcripts at a start, after 30 days if its settings do not say another time."""
    try:
        days = json.loads((folder / "settings.json").read_bytes())["cleanupPeriodDays"]
        settings = json.loads((config / "settings.json").read_bytes())
    except (OSError, ValueError, LookupError, TypeError, RecursionError):
        return
    if type(days) is int and days > 0 and isinstance(settings, dict):
        save(config / "settings.json", json.dumps({"cleanupPeriodDays": days, **settings}, indent=2) + "\n")


def use(source):
    """Record the folder as an account, and change nothing in it."""
    folder = find_source(source)
    if folder.parent != Path(os.environ["HOME"]):
        raise ValueError("Workbench can use only a folder in your home. Import this one")
    name = account_of(source)
    with new_home() as home:
        (home / ".linked").write_text(f"{folder}\n")
        found = checked(name, home)
        find(found.tool, os.environ.get("PATH", ""))
        email = signed_in(found) if found.tool == "agy" else ""
        if email is None or not has_login_file(found) or found.tool != "agy" and login_code(found):
            raise ValueError(f"{folder} has no login. Sign in with {found.tool} first")
        save(home / ".ready", email)
        publish(home, [name])
    return {"id": name, "folder": str(folder)}
