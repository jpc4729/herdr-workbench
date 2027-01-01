"""Which servers Claude Code loads, by the settings and the answers of the user."""

import fnmatch
import re

from workbench.tool_files import data, table

from .files import strings
from .shown import link


def project_of(reader, state):
    """What Claude Code keeps of this repository. A worktree has what its main checkout has."""
    return {**table(state, "projects", str(reader.top)), **table(state, "projects", str(reader.main))}


def approval(reader, config, state, name):
    """Claude Code asks once for each server of a .mcp.json, unless a settings file answers.

    Until the user trusts the repository, only the settings of the user can answer yes."""
    project, user = project_of(reader, state), data(config / "settings.json") or {}
    paths = dict.fromkeys((reader.folder / ".claude/settings.json", *(place / ".claude/settings.local.json" for place in (reader.folder, reader.top, reader.main))))
    files = [user, project, *(data(path) or {} for path in paths)]
    if name in strings(project.get("disabledMcpServers")):
        return {"on": False, "note": "Off in this repository"}
    if any(name in strings(file.get("disabledMcpjsonServers")) for file in files):
        return {"on": False, "note": "Rejected"}
    # The trust of a worktree is that of its main checkout.
    trusted = files if table(state, "projects", str(reader.main)).get("hasTrustDialogAccepted") is True else [user]
    if any(name in strings(file.get("enabledMcpjsonServers")) or file.get("enableAllProjectMcpServers") is True for file in trusted):
        return {"on": True, "note": ""}
    return {"on": False, "waits": True}


def refused(settings, name, spec):
    """Why the user's deniedMcpServers or allowedMcpServers setting of Claude Code stops this server, or ""."""

    def rules(key):
        found = settings.get(key)
        return [rule for rule in found if isinstance(rule, dict)] if isinstance(found, list) else []

    def halves(url):
        found = re.match(r"([A-Za-z][\w+.-]*://[^/?#]*)(.*)", url, re.DOTALL)
        return (found[1].lower(), found[2]) if found else ("", url)

    def reaches(rule):
        """A rule without a path is for each path of the host. The query of the address does not count, unless the rule has one."""
        (host, path), (rule_host, rule_path) = halves(link(spec)), halves(rule)
        if not rule_path:
            return fnmatch.fnmatchcase(host, rule_host)
        return any(fnmatch.fnmatchcase(host + (part or "/"), rule_host + rule_path) for part in (path, path.partition("?")[0]))

    def fits(rule, part):
        if part == "serverUrl":
            return isinstance(rule.get(part), str) and bool(link(spec)) and reaches(rule[part])
        return part in rule and rule[part] == (name if part == "serverName" else [spec.get("command"), *strings(spec.get("args"))])

    if any(fits(rule, part) for rule in rules("deniedMcpServers") for part in ("serverName", "serverUrl", "serverCommand")):
        return "Blocked by deniedMcpServers in your settings"
    if isinstance(settings.get("allowedMcpServers"), list):
        # One rule for a command or an address makes the names count no more for that kind.
        allowed, part = rules("allowedMcpServers"), "serverUrl" if link(spec) else "serverCommand"
        part = part if any(part in rule for rule in allowed) else "serverName"
        if not any(fits(rule, part) for rule in allowed):
            return "Not in allowedMcpServers in your settings"
    return ""
