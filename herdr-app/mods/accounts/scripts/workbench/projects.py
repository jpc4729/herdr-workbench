"""The accounts of a project: the one that comes first for each tool in a repository.

They are defaults, so the user can start any other account. An ID can later belong to another login, so each record also
has the login that it was made for. If one of them cannot start, the window asks before it starts another one.
"""

import json
import os
import subprocess
from pathlib import Path

from . import claude
from .account import account, login_marker, tool_of
from .records import CONTROL, Fields, locked, parse_json, reason, record, save
from .root import ROOT, chosen_folder
from .tools import TOOLS, find

FILE = ROOT / "project-accounts.json"
LOCK_SECONDS = 2


def project(folder):
    """The account of each tool, with the reason why it cannot start, or None."""
    try:
        records = records_of(Path(folder))
    except (OSError, ValueError) as error:
        raise ValueError(f"Cannot read the account of this project: {error}") from None
    return [{"tool": tool, "id": chosen["id"], "problem": problem(chosen)} for tool, chosen in sorted(records.items())]


def problem(chosen):
    try:
        with account(chosen["id"]) as found:
            if login_of(found) == chosen["login"]:
                return None
    except (OSError, ValueError) as error:
        return reason(error)
    return "Another person or team is signed in to it"


def use(folder, name):
    with account(name) as found:
        login = login_of(found)
    change(folder, found.tool, {"id": name, "login": login})


def clear(folder, tool):
    if tool not in TOOLS:
        raise ValueError("clear takes claude, codex, agy or grok")
    change(folder, tool, None)


def login_of(found):
    """Who pays: IDs that the tool keeps beside its login, because one email can have a personal and a team bill. No token."""
    try:
        login = LOGINS[found.tool](found)
    except (OSError, ValueError, LookupError, TypeError, AttributeError, RecursionError, OverflowError):
        login = None
    if not isinstance(login, str) or not login:
        raise ValueError(f"{found.tool} does not tell who is signed in to {found.name}")
    return login


def claude_login(found):
    login = claude.login(claude.state(found))
    return login["accountUuid"] and f"{login['accountUuid']} {login.get('organizationUuid') or ''}"


def auth(found):
    return parse_json((found.config / "auth.json").read_bytes().decode())


def grok_login(found):
    logins = [login for login in auth(found).values() if isinstance(login, dict) and login.get("user_id")]
    return " ".join(sorted(f"{login['user_id']} {login.get('team_id') or ''}" for login in logins))


LOGINS = {
    "claude": claude_login,
    "codex": lambda found: auth(found)["tokens"]["account_id"],
    # A start checks this email against the login itself.
    "agy": lambda found: login_marker(found).decode(),
    "grok": grok_login,
}


def records_of(folder):
    """The records of this folder by tool."""
    store = read()
    # Most users have no such account. Then a problem of Git does not count.
    if not store:
        return {}
    folder = folder.resolve(strict=True)
    first, *others = [store.get(key, {}) for key in keys(folder)]
    if any(other != first for other in others):
        raise ValueError(f"The checkouts in {folder} are separate clones with different accounts")
    return first


def read():
    """The records by project and tool. Another version of Workbench can have more fields, so then this changes nothing."""
    data = record(FILE)
    if data is None:
        return {}
    try:
        store = parse_json(data.decode())
        if not plain(store, {"projects"}) or not isinstance(store["projects"], Fields) or store["projects"].repeated:
            raise ValueError
        for records in store["projects"].values():
            if records.repeated:
                raise ValueError
            for tool, chosen in records.items():
                if not plain(chosen, {"id", "login"}) or not isinstance(chosen["login"], str) or tool_of(chosen["id"]) != tool:
                    raise ValueError
    except (ValueError, AttributeError, TypeError, RecursionError, OverflowError):
        raise ValueError(f"{FILE} is not valid") from None
    return store["projects"]


def plain(value, fields):
    return isinstance(value, Fields) and not value.repeated and value.keys() == fields


def change(folder, tool, chosen):
    changed = keys(Path(folder).resolve(strict=True))
    # Each change replaces the file, so the lock is on another one.
    busy = "Another program changes the accounts of the projects. Try again"
    with locked(FILE.with_name(f"{FILE.name}.lock"), seconds=LOCK_SECONDS, busy=busy):
        store = read()
        for key in changed:
            records = store.setdefault(key, {})
            records.pop(tool, None)
            if chosen:
                records[tool] = chosen
        store = {key: records for key, records in store.items() if records}
        save(FILE, json.dumps({"projects": store}, ensure_ascii=False, indent=2, sort_keys=True) + "\n")


def keys(folder):
    """The project of this folder, or of each checkout below it.

    PROJECTS/OWNER/REPO is the folder above the checkouts of a repository, or a checkout itself.
    """
    projects = chosen_folder("projects") or ROOT / "projects"
    if folder.parent.parent == projects.resolve() and not (folder / ".git").exists():
        # As in Spaces, a link or a hidden folder is no checkout. It can be another repository.
        checkouts = sorted({key_of(path) for path in folder.iterdir()
                            if path.name[0] != "." and not path.is_symlink() and (path / ".git").exists()})
        if checkouts:
            return checkouts
    return [key_of(folder)]


def key_of(folder):
    """The Git folder that all worktrees of a repository share, or the folder itself without Git."""
    # Inside a Git hook, these variables lead to the repository of the hook.
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    done = subprocess.run([find("git", os.environ.get("PATH", "")), "-C", str(folder), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                          env={**env, "LC_ALL": "C"}, stdin=subprocess.DEVNULL, capture_output=True, check=False)
    key, error = done.stdout.decode().rstrip("\n"), done.stderr.decode(errors="replace")
    if done.returncode:
        # A worktree without its repository has another text after "repository".
        if not error.startswith("fatal: not a git repository (or any"):
            raise ValueError(f"Git cannot read {folder}: {(error.splitlines() or ['no reason'])[0].strip()}")
        key = str(folder)
    if CONTROL.search(key):
        raise ValueError("The path of the project is not plain text")
    return key
