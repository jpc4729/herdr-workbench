"""The session that runs a command, which must be a main session, and how it hears of news."""

import os
import shlex
from pathlib import Path

from .failure import fail
from .hc import hc_json
from .names import TOOLS
from .terminals import check_fields, coordinator, events_snapshot, released, terminal_info

# hc types nothing into these coordinators: they wait with `herd.py wait`.
# Codex, or a tool that is not known, gets the notes of hc and the worker's send.
QUIET_APPS = {
    "claude-code": "claude",
    "claude": "claude",
    "grok": "grok",
    "agy": "agy",
    "antigravity": "agy",
    "antigravity-cli": "agy",
}
# How each quiet coordinator runs a command in the background.
WAIT_TOOLS = {
    "claude": "Bash and `run_in_background: true`",
    "grok": "your shell tool, in the background, and `block_until_ms: 0`",
    "agy": "`run_command`",
}
# The terminals above a caller that the main session check reads, at most.
ANCESTOR_LIMIT = 8
# The fields of the caller in `hc get` that the main session and mode checks read.
# Without labels or a parent, a worker would read as a main session.
GET_FIELDS = ("address", "labels", "state", "parent", "status")


def coordinator_terminal(address):
    """The caller's live hc terminal."""
    info = hc_json("get", address, "--json")
    check_fields(info, GET_FIELDS, "the hc get result")
    if info.get("state") != "live" or info.get("address") != address:
        fail(f"not a live coordinator: {address}")
    check_main(info)
    return info


def workbench_ancestor(info):
    """The nearest terminal above the caller with Workbench labels, or None.

    Fails closed when hc gives no snapshot or the chain is longer than
    ANCESTOR_LIMIT steps.
    """
    address = info.get("address")
    seen = {address}
    parent = info.get("parent")
    for _ in range(ANCESTOR_LIMIT):
        if not parent:
            return None
        if parent in seen:
            fail(f"the parent chain of {address} has a loop at {parent}")
        seen.add(parent)
        shown = [t for t in events_snapshot("--terminal", parent) if t.get("address") == parent]
        # A removed terminal is finished, and its children ended with it unless
        # they started with --outlive-parent. The Workbench limits only work when agents cooperate.
        if not shown:
            return None
        ancestor = shown[0]
        if "herd" in ancestor["labels"]:
            return parent
        parent = ancestor.get("parent")
    if not parent:
        return None
    fail(
        f"the parent chain of {address} has more than {ANCESTOR_LIMIT} terminals",
        "Start workers only from the main session.",
    )


def check_main(info):
    """Only a main session can start or resume agents, including handoffs."""
    # Only the start of a Workbench agent sets WORKBENCH_HERD_CONFIG.
    if {"HERD_WORKER", "WORKBENCH_HERD_CONFIG"} & os.environ.keys() or "herd" in info["labels"] or released(info):
        fail("a Workbench agent cannot start workers", "Only the main session can delegate.")
    ancestor = workbench_ancestor(info)
    if ancestor:
        fail(
            f"a terminal below the Workbench agent {ancestor} cannot start workers",
            "Only the main session can delegate.",
        )


def session_tool(info):
    """The tool in the coordinator's terminal, or None if nothing names it."""
    status = info.get("status")
    app = status.get("app") if isinstance(status, dict) else None
    argv = (info.get("foreground") or {}).get("argv") or [""]
    program = Path(argv[0]).name
    return QUIET_APPS.get(app) or next((name for name in (app, program) if name in TOOLS), None)


def quiet_tool(info):
    """The tool in the coordinator's terminal if hc types nothing into it, else None."""
    tool = session_tool(info)
    return tool if tool in WAIT_TOOLS else None


def report_mode(info):
    """quiet or send, from the tool that runs in the coordinator's terminal."""
    return "quiet" if quiet_tool(info) else "send"


def wait_step(info, run):
    """How this coordinator waits for the news of a run: only in its own mode
    and with its own tool."""
    tool = quiet_tool(info)
    if not tool:
        return "Start no wait. Go on or end the turn: the worker's line arrives by itself."
    how = WAIT_TOOLS[tool]
    return (
        f"If no wait runs, start herd.py wait --run {run} with {how}. Then go on or"
        " end the turn: the end of the wait wakes you."
    )


def caller_wait_step(folder):
    return wait_step(terminal_info(coordinator()), shlex.quote(str(folder)))
