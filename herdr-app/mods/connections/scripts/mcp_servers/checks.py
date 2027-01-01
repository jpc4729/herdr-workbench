"""The checks of the tools, which connect to the servers. An answer has only states, because a tool can quote its config."""

import json
import re
from collections import Counter

from workbench.tool_files import table

from .accounts import mcp, stopped
from .files import Failed
from .listing import listing, loaded
from .reader import KEYS
from .shown import plain

STATES = (("connected", r"Connected\b"), ("needed", r"Needs authentication"), ("failed", r"Failed to connect|Connection error"), ("pending", r"Pending approval"),
          ("rejected", r"Rejected"), ("off", r"Disabled"), ("unchecked", r"Not checked"))


def check(account, tool, folder):
    """The state of each server by the tool's own check: {name: state}."""
    names = Counter(server["name"] for server in loaded(listing(folder), account))
    states = CHECKS[tool](account, folder, names)
    # The answer has only names, so it cannot say which of two servers with one name it means.
    return {name: state for name, state in states.items() if names[name] < 2}


def claude_check(account, folder, names):
    done = mcp(account, folder, "list")
    found, known, lines = {}, sorted(names, key=len, reverse=True), Counter()
    for line in map(plain, done.stdout.splitlines()):
        # A name of a repository can have ": " and the words of a state in it, so the longest name counts.
        name = next((name for name in known if line.startswith(f"{name}: ")), "")
        lines[name] += 1
        # An argument can have the words of a state too, so the last one in the line counts.
        states = [(match.start(), code) for code, pattern in STATES for match in re.finditer(rf" - \W{{0,4}}(?:{pattern})", line[len(name) + 2:])]
        if name and states:
            found[name] = max(states)[1]
    if done.returncode or (not found and names and "No MCP servers" not in done.stdout):
        raise stopped(done, account, folder, "list")
    # The list does not have all names of a very long file, so another line can begin with this name.
    return {name: code for name, code in found.items() if lines[name] == 1}


def codex_check(account, folder, _names):
    done = mcp(account, folder, "list", "--json")
    codes = {"o_auth": "saved", "oauth": "saved", "not_logged_in": "needed", "bearer_token": "key", "unsupported": "none"}
    states = {}
    try:
        for row in json.loads(done.stdout):
            code = codes.get(row.get("auth_status"), "unknown")
            # Codex asks only if the address has a sign-in. It does not count a key in another header.
            if code == "needed" and any(table(row, "transport").get(part) for part in KEYS):
                code = "unknown"
            states[row["name"]] = code if row.get("enabled") else "off"
    except (ValueError, KeyError, TypeError, AttributeError):
        raise stopped(done, account, folder, "list", "--json") from None
    return states


def grok_check(account, folder, _names):
    done = mcp(account, folder, "doctor", "--json")
    try:
        return {row["name"]: grok_state(row) for row in json.loads(done.stdout)["servers"]}
    except (ValueError, KeyError, TypeError, AttributeError):
        raise stopped(done, account, folder, "doctor") from None


def agy_check(_account, _folder, _names):
    raise Failed("Antigravity has no command that checks a connection.")


CHECKS = {"claude": claude_check, "codex": codex_check, "grok": grok_check, "agy": agy_check}


def grok_state(row):
    labels = {entry.get("label", ""): entry.get("passed") for entry in row.get("checks", []) if isinstance(entry, dict)}
    for label, code in (("disabled in config", "off"), ("folder untrusted", "untrusted"), ("needs sign-in", "needed")):
        if labels.get(label) is False:
            return code
    # An empty list of tools is no failure of the connection.
    return "connected" if row.get("healthy") or labels.get("handshake OK") else "failed"
