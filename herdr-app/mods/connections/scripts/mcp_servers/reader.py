"""The servers of each account, from the files of its tool."""

import hashlib
import json
import re
import sys
from pathlib import Path

from workbench.tool_files import data, listed, parents, short, table
from workbench.tools import NAMES

from .accounts import claude_state
from .claude_rules import project_of, refused
from .files import cursor, needed, strings
from .managed import managed
from .programs import run
from .shown import address, command, link, plain, saved_icon, version

KEYS = ("headers", "http_headers", "env_http_headers", "bearer_token_env_var", "bearer_token_file", "headers_helper", "headersHelper",
        "http_headers_helper", "authProviderType")
NO_SIGN_OUT = {
    "agy": "Antigravity signs in and out only in its /mcp screen.",
    "grok": "Grok has no command that signs out. See its /mcps screen.",
}
PLUGIN = "It is part of a plugin. Change the plugin instead."
CLAUDE_SWITCH = "Claude Code turns a server on or off only in its /mcp screen."
# A connector has no address here, so these names give the website of a service that has no logo in the panel.
SITES = {
    r"amplitude\b": "amplitude.com", r"clinical ?trials\b": "clinicaltrials.gov", r"crunchbase\b": "crunchbase.com", r"fireflies\b": "fireflies.ai", r"gamma\b": "gamma.app",
    r"jotform\b": "jotform.com", r"monday\b": "monday.com", r"superwall\b": "superwall.com", r"ticket ?tailor\b": "tickettailor.com", r"typeform\b": "typeform.com", r"zoominfo\b": "zoominfo.com",
}


class Reader:
    def __init__(self, folder):
        self.folder = folder
        self.chain, self.repo = parents(folder)
        self.top = self.chain[0]
        self.main = main_checkout(self.top) if self.repo else folder
        self.managed = managed()
        self.keychain, self.stores = {}, {}
        self.links = {"": 0}

    def server(self, name, spec, path, key, where, **more):
        url = link(spec)
        remote = bool(url) or "url" in spec or "serverUrl" in spec
        target, copyable = address(url) if remote else command(spec)
        managed, why = self.managed.server(path, key, name)
        found = {
            "name": name, "remote": remote, "target": target, "copyable": copyable, "icon": saved_icon(url) if remote else "",
            "source": str(path), "shown": short(Path(path)), "where": where, "version": version(spec),
            "managed": managed, "on": True, "note": "", "scope": "",
            # The shown address leaves parts out, such as the project. This number is the same only for the same whole address.
            "link": self.links.setdefault(url, len(self.links)),
            # none: a local program. key: a header or a variable of the file. The rest is what the tool saved.
            "auth": "none" if not remote else "key" if any(spec.get(key) for key in KEYS) else "unknown",
        }
        return {**found, **more, "why": {**why, **more.get("why", {})}}

    def claude(self, config):
        path = claude_state(config)
        state = needed(path)
        settings = data(config / "settings.json") or {}
        project = project_of(self, state)
        waits = data(config / "mcp-needs-auth-cache.json") or {}
        off = strings(project.get("disabledMcpServers"))
        found = []

        def add(name, spec, source, where, key="mcpServers", **more):
            entry = self.server(name, spec, source, key, where, **more)
            entry["why"]["switch"] = CLAUDE_SWITCH
            if name in off:
                entry.update(on=False, note="Off in this repository")
            if entry["auth"] == "unknown" and name in waits:
                entry["auth"] = "needed"
            if blocked := refused(settings, name, spec):
                entry.update(on=False, note=blocked)
            found.append(entry)

        for name, spec in servers(project, "mcpServers").items():
            add(name, spec, path, "Only this repository", key="", scope="local")  # an overlay owns only the servers at the top
        for name, spec in servers(state, "mcpServers").items():
            add(name, spec, path, "All repositories", scope="user")
        installed = table(data(config / "plugins/installed_plugins.json"), "plugins")
        for plugin, on in table(settings, "enabledPlugins").items():
            entry = installed.get(plugin)
            if on and isinstance(entry, list) and entry and isinstance(entry[0], dict) and entry[0].get("installPath"):
                for name, spec, source in plugin_servers(Path(entry[0]["installPath"]), ".claude-plugin"):
                    add(f"plugin:{plugin.split('@')[0]}:{name}", spec, source, f"Plugin {plugin}", why={"remove": PLUGIN})
        for name in dict.fromkeys(name if name.startswith("claude.ai ") else f"claude.ai {name}" for name in strings(state.get("claudeAiMcpEverConnected"))):
            site = next((site for known, site in SITES.items() if re.match(known, name[len("claude.ai "):], re.IGNORECASE)), "")
            entry = self.server(name, {"url": "https://claude.ai"}, path, "", "Connector of claude.ai", copyable=False, managed="", site=site, icon=saved_icon(f"https://{site}/") if site else "")
            entry["why"] = {"switch": CLAUDE_SWITCH, "remove": "You can remove a connector only at claude.ai.", "logout": "You can sign out of a connector only at claude.ai."}
            if name in off:
                entry.update(on=False, note="Off in this repository")
            if name in waits:
                entry["auth"] = "needed"
            found.append(entry)
        return found

    def codex(self, config):
        path = config / "config.toml"
        options = needed(path)
        self.stores[config] = options.get("mcp_oauth_credentials_store")
        found = [self.codex_server(config, name, spec, path, "All repositories", scope="user") for name, spec in servers(options, "mcp_servers").items()]
        for plugin, choice in table(options, "plugins").items():
            if not table(choice).get("enabled"):
                continue
            short_name, _, market = plugin.partition("@")
            versions = sorted((config / "plugins/cache" / market / short_name).glob("*/"), key=lambda entry: entry.stat().st_mtime) if market else []
            for name, spec, source in plugin_servers(versions[-1], ".codex-plugin") if versions else ():
                spec = {**spec, **table(choice, "mcp_servers", name)}
                found.append(self.codex_server(config, name, spec, source, f"Plugin {plugin}", why={"remove": PLUGIN, "switch": PLUGIN}))
        return found

    def codex_server(self, config, name, spec, path, where, **more):
        entry = self.server(name, spec, path, "mcp_servers", where, **more)
        entry["on"] = spec.get("enabled") is not False
        if entry["auth"] == "unknown":
            entry.update(self.codex_login(config, name, link(spec)))
        return entry

    def codex_login(self, config, name, url):
        """Whether Codex saved a sign-in, and whether its accounts share it. This asks only for the entry, never for its secret.

        The Keychain entry has the name and address of the server, but not the account."""
        words = json.dumps({"type": "http", "url": url, "headers": {}}, separators=(",", ":"), ensure_ascii=False)
        key = f"{name}|" + hashlib.sha256(words.encode(errors="replace")).hexdigest()[:16]
        if key in (data(config / ".credentials.json") or {}):
            return {"auth": "saved"}
        if sys.platform != "darwin" or self.stores.get(config) == "file":
            return {}
        if key not in self.keychain:
            self.keychain[key] = run(["security", "find-generic-password", "-s", "Codex MCP Credentials", "-a", key], timeout=5).returncode == 0
        return {"shared": True, **({"auth": "saved"} if self.keychain[key] else {})}

    def agy(self, config):
        path = config / "config/mcp_config.json"
        options = needed(path)
        entries = [(name, spec, path, "All repositories", {}) for name, spec in servers(options, "mcpServers").items()]
        for plugin in listed(config / "config/plugins", "*/"):
            for name, spec in servers(data(plugin / "mcp_config.json"), "mcpServers").items():
                entries.append((name, spec, plugin / "mcp_config.json", f"Plugin {plugin.name}", {"remove": PLUGIN, "switch": PLUGIN}))
        return [self.agy_server(config, *entry, scope="user") for entry in entries]

    def agy_server(self, config, name, spec, path, where, why, **more):
        entry = self.server(name, spec, path, "mcpServers", where, why={**why, "login": NO_SIGN_OUT["agy"], "logout": NO_SIGN_OUT["agy"]}, **more)
        entry["on"] = not spec.get("disabled")
        if entry["auth"] == "unknown":
            places = (config / name / "mcp_oauth_tokens.json" for name in ("antigravity-cli", "antigravity"))
            entry["auth"] = "saved" if any(link(spec) in (data(path) or {}) for path in places) else "unknown"
        return entry

    def grok(self, config):
        path = config / "config.toml"
        options = needed(path)
        entries = [(name, spec, path, "mcp_servers", "All repositories", "user") for name, spec in servers(options, "mcp_servers").items()]
        for vendor, place in (("claude", ".claude.json"), ("cursor", ".cursor/mcp.json")):
            if table(options, "compat", vendor).get("mcps", True):
                known = {entry[0] for entry in entries}
                entries += [(name, spec, Path.home() / place, "mcpServers", f"From {NAMES.get(vendor, 'Cursor')}", "")
                            for name, spec in servers(cursor(Path.home() / place), "mcpServers").items() if name not in known]
        return [self.grok_server(path, options, name, spec, source, key, where, scope=scope) for name, spec, source, key, where, scope in entries]

    def grok_server(self, config, options, name, spec, path, key, where, **more):
        entry = self.server(name, spec, path, key, where, why={"logout": NO_SIGN_OUT["grok"]}, **more)
        if switch := self.managed.grok_switch(config):
            entry["why"]["switch"] = switch
        entry["on"] = spec.get("enabled") is not False and name not in strings(options.get("disabled_mcp_servers"))
        if not entry["scope"]:
            entry["why"]["remove"] = f"{short(path)} belongs to another tool. Remove the server there."
        return entry


def servers(value, key):
    return {plain(str(name)): spec for name, spec in table(value, key).items() if isinstance(spec, dict)}


def plugin_servers(folder, manifest):
    """The servers of an installed plugin: name, options and file."""
    path = folder / ".mcp.json"
    inline = (data(folder / manifest / "plugin.json") or {}).get("mcpServers")
    if isinstance(inline, dict):
        return [(name, spec, folder / manifest / "plugin.json") for name, spec in servers({"all": inline}, "all").items()]
    if isinstance(inline, str):
        path = folder / inline
    if folder.resolve() not in path.resolve().parents:
        return []
    found = data(path) or {}
    return [(name, spec, path) for name, spec in (servers(found, "mcpServers") if "mcpServers" in found else servers({"all": found}, "all")).items()]


def main_checkout(top):
    """The main checkout of a worktree, by which Claude Code and Codex know the repository."""
    link_file = top / ".git"
    if not link_file.is_file():
        return top
    try:
        folder = (top / link_file.read_text(encoding="utf-8").partition("gitdir:")[2].strip()).resolve()
        common = (folder / (folder / "commondir").read_text(encoding="utf-8").strip()).resolve()
    except (OSError, ValueError, RuntimeError):  # a NUL character, or in old Python a link to itself
        return top
    return common.parent if common.name == ".git" else top
