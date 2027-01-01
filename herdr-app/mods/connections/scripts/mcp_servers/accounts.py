"""The accounts of the Accounts mod: where the tool of each one keeps its servers, and its `mcp` commands."""

import re
import shlex
import sys
from pathlib import Path

from workbench.account import ready
from workbench.root import ACCOUNTS, SCRIPTS, check_root, is_new
from workbench.tool_files import short
from workbench.tools import NAMES

from .files import Failed
from .programs import run
from .shown import plain

SESSION = SCRIPTS / "session.py"
PLAIN = re.compile(r"[\w@%+=:,./-]+", re.ASCII)


def accounts():
    """The accounts that can start a session: ID, tool and tool folder."""
    try:
        if is_new():
            return []
        check_root()
        return [(found.name, found.tool, found.config) for found in ready()]
    except (OSError, ValueError):
        raise Failed("Workbench could not list the accounts. Open Accounts to see them.", unlisted=True) from None


def claude_state(config):
    """Claude Code keeps the state of its default folder beside it."""
    beside = config.name == ".claude" and ACCOUNTS not in config.parents
    return config.with_name(".claude.json") if beside else config / ".claude.json"


def written(config, tool, scope, top):
    """The file to which a tool adds a server."""
    if scope == "project":
        return top / (".mcp.json" if tool == "claude" else ".grok/config.toml")
    return {"claude": claude_state(config), "codex": config / "config.toml", "agy": config / "config/mcp_config.json", "grok": config / "config.toml"}[tool]


def session(action, name, *args):
    """The command that runs the tool of an account with its login."""
    return [sys.executable, "-ISB", str(SESSION), action, name, *args]


def mcp(name, folder, *args):
    return run(session("mcp", name, *args), folder, timeout=90)


def stopped(done, name, folder, *words):
    """The error of a tool. Its own text can quote the config, with the keys in it. So this gives the command, if each word is safe to copy."""
    tool = NAMES[name.split("-", 1)[0]]
    if done.own:
        return Failed(f"{tool} {done.own}.")
    said = f"{tool} stopped with an error."
    if not all(PLAIN.fullmatch(word) for word in words):
        return Failed(said)
    command = f"python3 -ISB {quoted(SESSION)} mcp {name} {' '.join(words)}"
    if plain(str(folder)) != str(folder):
        return Failed(f"{said} To read it, run: {command}", command=command)
    place = quoted(Path(folder))
    return Failed(f"{said} To read it, go to {place} in a terminal and run: {command}", command=f"cd {place} && {command}")


def quoted(path):
    """A path that a shell takes only as a path."""
    return short(path) if PLAIN.fullmatch(short(path).removeprefix("~/")) else shlex.quote(str(path))
