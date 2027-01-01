"""The servers in the files of a repository, with what each account makes of them."""

from pathlib import Path

from workbench.tool_files import data, short, table
from workbench.tools import NAMES

from .accounts import claude_state
from .claude_rules import approval, refused
from .files import ODD, cursor, is_file, no_read
from .reader import CLAUDE_SWITCH, NO_SIGN_OUT, servers
from .shown import link

NO_COMMAND = {
    "codex": "Codex has no command for the servers of a repository. Edit the file.",
    "cursor": "Cursor has no account here. Edit the file.",
    "agy": "Antigravity has no command for the servers of a repository. Edit the file.",
}
# Each file with its owner, the tool that it is for.
FILES = ((".mcp.json", "claude", "mcpServers"), (".cursor/mcp.json", "cursor", "mcpServers"), (".codex/config.toml", "codex", "mcp_servers"),
         (".grok/config.toml", "grok", "mcp_servers"), (".agents/mcp_config.json", "agy", "mcpServers"))
MANY = 100  # servers in one file


def repository(reader, homes):
    files = []
    for name, owner, key in FILES:
        # Claude Code also reads the folders above the repository.
        for place in (*reversed(reader.top.parents), *reader.chain) if owner == "claude" else reader.chain:
            path = place / name
            there = is_file(path)
            if path in (Path.home() / ".cursor/mcp.json", Path.home() / ".codex/config.toml", Path.home() / ".grok/config.toml") or there is False:
                continue
            options = None if there is None else cursor(path) if owner == "cursor" else data(path)
            inside = path.is_relative_to(reader.top)
            entry = {"file": str(path.relative_to(reader.top)) if inside else short(path), "path": str(path), "tool": NAMES.get(owner, "Cursor"), "servers": [],
                     "error": "" if options is not None else no_read(path, "this file")}
            files.append(entry)
            if len(table(options, key)) > MANY:
                entry["error"] = f"This file has more than {MANY} servers, so the others do not show."
            try:
                entry["servers"] = shared(reader, owner, path, key, options, homes if inside else [home for home in homes if home[1] == "claude"])
            except ODD:
                entry["error"] = "Workbench cannot read the servers in this file. It has an unknown form."
    return files


def shared(reader, owner, path, key, options, homes):
    found = []
    for name, spec in list(servers(options, key).items())[:MANY]:
        item = reader.server(name, spec, path, key, NAMES.get(owner, "Cursor"), scope="project")
        if owner in NO_COMMAND and not item["managed"]:
            item["why"]["remove"] = NO_COMMAND[owner]
        item["uses"] = []
        for account, tool, config in homes:
            owners, use = USES[tool]
            entry = {"account": account, "on": True, "waits": False, "note": "", "auth": item["auth"], "why": {}}
            if owner in owners and use(reader, owner, config, name, spec, path, entry):
                item["uses"].append(entry)
        found.append(item)
    return found


# ---- How an account loads a server -----------------------------------------------
# Each function changes the entry, and says whether the account reads the file at all.


def claude_use(reader, _owner, config, name, spec, _path, entry):
    entry["why"]["switch"] = CLAUDE_SWITCH
    entry.update(approval(reader, config, data(claude_state(config)) or {}, name))
    if entry["auth"] == "unknown" and name in (data(config / "mcp-needs-auth-cache.json") or {}):
        entry["auth"] = "needed"
    if blocked := refused(data(config / "settings.json") or {}, name, spec):
        entry.update(on=False, waits=False, note=blocked)
    if not entry["on"]:
        entry["why"]["login"] = "Approve the server in a session first." if entry["waits"] else entry["note"] + "."
    return True


def codex_use(reader, _owner, config, name, spec, _path, entry):
    options = data(config / "config.toml") or {}
    entry["on"] = spec.get("enabled") is not False
    entry["why"]["switch"] = NO_COMMAND["codex"]
    reader.stores[config] = options.get("mcp_oauth_credentials_store")
    if not any(table(options, "projects", str(place)).get("trust_level") == "trusted" for place in (reader.top, reader.main)):
        entry.update(on=False, note="Codex ignores it until you trust this folder")
        entry["why"]["login"] = entry["note"] + "."
    elif entry["auth"] == "unknown":
        entry.update(reader.codex_login(config, name, link(spec)))
    return True


def agy_use(reader, _owner, config, name, spec, path, entry):
    found = reader.agy_server(config, name, spec, path, "", {})
    entry.update(on=found["on"], auth=found["auth"], why={"switch": NO_COMMAND["agy"], "login": NO_SIGN_OUT["agy"], "logout": NO_SIGN_OUT["agy"]})
    return True


def grok_use(reader, owner, config, name, spec, path, entry):
    options = data(config / "config.toml") or {}
    if owner == "cursor" and not table(options, "compat", "cursor").get("mcps", True):
        return False
    found = reader.grok_server(config / "config.toml", options, name, spec, path, "", "", scope="project")
    entry.update(on=found["on"], why=found["why"])
    if owner != "grok":  # its `remove` would take the server of this name from .grok/config.toml
        entry["why"]["remove"] = f"{path.name} belongs to another tool. Remove the server there."
    # Grok keeps its trust by the main checkout. A folder above or below it does not count.
    trusted = table(data(config / "trusted_folders.toml"), "folders", str(reader.main)).get("trusted") is True
    if not trusted and table(options, "folder_trust").get("enabled") is not False:
        entry.update(on=False, note="Grok ignores it until you trust this folder")
        entry["why"].update(switch=entry["note"] + ".", login=entry["note"] + ".")
    return True


# The owners of the files that each tool reads.
USES = {"claude": (("claude",), claude_use), "codex": (("codex",), codex_use), "agy": (("agy",), agy_use), "grok": (("grok", "claude", "cursor"), grok_use)}
