"""Which session saves, and where it works."""

import json
import os
import re
from pathlib import Path

from . import ACCOUNTS
from .common import NoSession, parsed, program

TOOLS = ("claude", "codex")


def ancestors():
    parents = dict(line.split() for line in program("ps", "-axo", "pid=,ppid=").splitlines())
    pid, found = str(os.getpid()), set()
    while pid in parents and pid not in found:
        found.add(pid)
        pid = parents[pid]
    return found


def terminal():
    """The agent that this Herdr terminal shows, as the session reader wants it."""
    address = os.environ.get("HC_TERMINAL_ID")
    if not address or not re.fullmatch(r"t[a-z0-9]+", address):
        raise NoSession("this is no Herdr terminal.")
    pane = parsed(program("hc", "get", address, "--json", seconds=5))
    if pane.get("address") != address or pane.get("machine"):
        raise NoSession("Herdr does not know this terminal.")
    shown = pane.get("foreground")
    if not shown:
        raise NoSession("Herdr does not know this terminal.")
    # `claude` names its process after its version.
    names = [Path(name).name for name in (*(shown.get("argv") or [])[:1], shown["name"])]
    tool = next((name for name in names if name in TOOLS), None)
    if not tool:
        raise NoSession("the terminal shows no session that the window can read.")
    # The daemon of `codex` can keep the address of a terminal that now shows another session.
    if str(shown["pid"]) not in ancestors():
        raise NoSession("the terminal shows another session than this one.")
    return {"tool": tool, "pid": shown["pid"], "cwd": shown["cwd"]}


def ask_accounts(script, *args, **options):
    """The answer of a program of the Accounts mod, or {} if it fails."""
    return parsed(program("/usr/bin/python3", "-ISB", f"{ACCOUNTS}/{script}", *args, **options))


def identify(live):
    (found,) = ask_accounts("search.py", json.dumps({"op": "identify", "live": [live]})).get("live") or [{}]
    if not found.get("id") or not found.get("profile"):
        raise NoSession("the session reader of Herdr could not identify this session.")
    return {name: found[name] for name in ("tool", "profile", "id")}


def owns(owner, record):
    return isinstance(record, dict) and all(record.get(name) == value for name, value in owner.items())


def git(*args):
    return program("git", *args).strip() or None


def place():
    top, _, common = (git("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir") or "").partition("\n")
    return {"repo": common or None, "checkout": top or None,
            "branch": git("symbolic-ref", "--quiet", "--short", "HEAD"),
            "commit": git("rev-parse", "--quiet", "--verify", "HEAD")}
