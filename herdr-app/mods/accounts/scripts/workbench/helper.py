"""What the other parts of Workbench do with the login of one account. A tool that runs replaces this process."""

import os
import sys

from .account import account
from .environment import environment
from .ask import login_code, refresh_usage
from .records import UUID
from .start import verify_login
from .tools import become

# Claude Code answers this itself and asks no model. The limits hold if that changes, and no MCP server starts.
# The caller adds the setting source.
CLAUDE_USAGE = ["-p", "/usage", "--output-format", "json", "--no-session-persistence", "--model", "haiku",
                "--max-turns", "1", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--setting-sources"]


def run_tool(chosen, args):
    become(chosen.tool, args, environment(chosen))


def ready(chosen, _):
    verify_login(chosen)


def status(chosen, _):
    """Exit 0 if the account is signed in, 3 if it is not and 2 if the tool does not say."""
    if chosen.tool == "agy":
        return verify_login(chosen)
    sys.exit(login_code(chosen))


def refresh(chosen, _):
    if chosen.tool == "claude":
        cache = chosen.home / ".cache/workbench"
        cache.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.chdir(cache)  # No project, so no hooks of a project.
        null = os.open(os.devnull, os.O_RDWR)
        os.dup2(null, 0)
        os.dup2(null, 1)
        run_tool(chosen, [*CLAUDE_USAGE, "project"])
    email = None
    if chosen.tool == "agy":
        from .agy import verified_login

        email = verified_login(chosen)
    refresh_usage(chosen, email)


def export(chosen, args):
    if len(args) != 1 or not UUID.fullmatch(args[0]):
        raise ValueError("Invalid session ID")
    os.chdir(chosen.home)
    run_tool(chosen, ["export", *args])


def mcp(chosen, args):
    run_tool(chosen, ["mcp", *args])


def app_server(chosen, _):
    run_tool(chosen, ["app-server"])


def sharpen(chosen, args):
    # The caller gives an empty working folder and the prompt on stdin.
    verify_login(chosen)
    run_tool(chosen, args)


# Each action, the tools that have it and whether it takes arguments.
ALL = ("claude", "codex", "agy", "grok")
ACTIONS = {
    "ready": (ready, ALL, False),
    "status": (status, ALL, False),
    "refresh": (refresh, ALL, False),
    "export": (export, ("grok",), True),
    "mcp": (mcp, ALL, True),
    "app-server": (app_server, ("codex",), False),
    "sharpen": (sharpen, ALL, True),
}


def run(action, name, args):
    act, tools, takes_args = ACTIONS[action]
    with account(name) as chosen:
        if chosen.tool not in tools or bool(args) != takes_args:
            raise ValueError(f"{action} is not possible with {name} and these arguments")
        act(chosen, args)
