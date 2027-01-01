"""The lists of connections.py: each server of each account and repository, its state, and no key."""

import json
import subprocess
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from world import FOLDERS, SECRET, module, put, test


def main(w):
    root, home, repo, tree, config = w.root, w.home, w.repo, w.tree, w.config
    ask, listing, calls = w.ask, w.listing, w.calls
    found, accounts, files = listing()
    assert list(accounts) == list(FOLDERS) and not any(accounts.values()) and not files and not found["repo"]["services"]

    # Claude Code: three scopes, a plugin and a connector. No key shows, wherever it is.
    w.claude()
    mine = listing()[1]["claude-default"]
    assert set(mine) == {"sentry", "keyed", "pkg", "odd", "denied", "line", "shapes", "local", "plugin:docs:docs", "claude.ai Slack", "claude.ai Superwall Editor", "claude.ai Superwallet"}
    assert (mine["sentry"]["target"], mine["sentry"]["auth"]) == ("mcp.sentry.dev/mcp/…", "needed")
    assert (mine["keyed"]["auth"], mine["keyed"]["on"], mine["keyed"]["note"]) == ("key", False, "Off in this repository")
    assert (mine["pkg"]["target"], mine["odd"]["target"], mine["local"]["target"]) == ("npx @scope/server@1.2.0", "npx", "node")
    assert (mine["line"]["target"], mine["shapes"]["target"]) == ("npx", "npx")
    assert (mine["pkg"]["copyable"], mine["sentry"]["copyable"], mine["claude.ai Slack"]["copyable"]) == (True, False, False)
    assert not mine["denied"]["on"] and "deniedMcpServers" in mine["denied"]["note"]
    assert (mine["local"]["scope"], mine["sentry"]["scope"]) == ("local", "user") and "/mcp" in mine["sentry"]["why"]["switch"]
    assert "plugin" in mine["plugin:docs:docs"]["why"]["remove"] and mine["claude.ai Slack"]["where"] == "Connector of claude.ai"
    assert [(mine[name]["site"], mine[name]["icon"]) for name in ("claude.ai Slack", "claude.ai Superwall Editor", "claude.ai Superwallet")] == [("", ""), ("superwall.com", ""), ("", "")]
    assert not listing(home)[1]["claude-default"].get("local"), "a local server is only in its repository"
    assert sum(server["name"] == "claude.ai Slack" for entry in ask("list", str(repo))["accounts"] if entry["id"] == "claude-default" for server in entry["servers"]) == 1
    settings = (home / ".claude/settings.json").read_text()
    for rule, stops in (("https://no.test", True), ("https://*", True), ("https://no.test:*", False), ("https://no.test/mcp", True), ("https://no.test/m", False), ("http://no.test/*", False)):
        put(home / ".claude/settings.json", {"deniedMcpServers": [{"serverUrl": rule}]})
        assert listing()[1]["claude-default"]["denied"]["on"] is not stops, rule
        put(home / ".claude/settings.json", {"allowedMcpServers": [{"serverUrl": rule}]})
        assert listing()[1]["claude-default"]["denied"]["on"] is stops, rule
    put(home / ".claude/settings.json", settings)
    # The other account has its own file, and a worktree has the servers of its main checkout.
    w.worktree()
    accounts = listing(tree)[1]
    assert set(accounts["claude-work"]) == {"work"} and "local" in accounts["claude-default"]

    # Codex: the switch, the saved sign-ins, a plugin and servers that chezmoi owns by an overlay.
    w.codex()
    mine = listing()[1]["codex-default"]
    assert {name: server["auth"] for name, server in mine.items()} == {"tv": "saved" if sys.platform == "darwin" else "unknown", "cx": "none", "off": "unknown", "filed": "saved", "draw": "unknown"}
    assert not mine["off"]["on"] and mine["draw"]["why"]["switch"] and mine["draw"]["where"] == "Plugin draw@m"
    assert mine["tv"]["managed"] == str(home / "source/overlays/codex.toml.in") and not mine["cx"]["managed"]
    assert "add it again" in mine["tv"]["why"]["remove"] and "switch" not in mine["tv"]["why"], "the source does not set `enabled`, so a switch lasts"
    assert mine["draw"]["why"]["remove"] and not mine["cx"]["why"]
    assert (mine["filed"].get("shared"), mine["tv"].get("shared")) == (None, True if sys.platform == "darwin" else None)

    # Antigravity and Grok. chezmoi owns the whole file of one Grok account.
    w.grok_and_agy()
    found, accounts, _ = listing()
    assert (accounts["agy-default"]["ag"]["auth"], accounts["agy-default"]["own"]["on"]) == ("saved", False) and accounts["agy-default"]["own"]["managed"]
    assert accounts["grok-default"]["far"]["auth"] == "key" and set(accounts["grok-default"]) == {"gk", "far"}
    assert accounts["grok-1"]["sentry"]["where"] == "From Claude Code" and accounts["grok-1"]["sentry"]["why"]["remove"]
    assert not accounts["grok-1"]["gk"]["on"] and accounts["grok-1"]["gk"]["managed"] == str(home / "source/whole.toml")
    assert [entry["id"] for entry in found["accounts"] if entry["add"]] == ["grok-1"]

    # The files of the repository, and what each account makes of them.
    w.files()
    found, _, files = listing(repo / "deep")
    assert set(files) == {".mcp.json", "deep/.mcp.json", ".cursor/mcp.json", ".codex/config.toml", ".grok/config.toml", ".agents/mcp_config.json"}
    assert [entry["file"] for entry in found["repo"]["files"] if entry["error"]] == [".agents/mcp_config.json"]

    def uses(file, name):
        return {use["account"]: (use["on"], "waits" if use["waits"] else use["note"]) for use in files[file][name]["uses"]}

    assert uses(".mcp.json", "shared") == {"claude-default": (True, ""), "claude-work": (False, "waits"), "grok-default": (False, "Grok ignores it until you trust this folder"), "grok-1": (False, "Grok ignores it until you trust this folder")}
    w.trust()
    files = listing()[2]
    assert uses(".mcp.json", "shared")["grok-1"] == (True, "") and "Grok turns servers on and off" in files[".mcp.json"]["shared"]["uses"][-1]["why"]["switch"], "chezmoi owns the list of this account"
    assert "switch" not in files[".mcp.json"]["shared"]["uses"][-2]["why"]
    assert set(uses(".cursor/mcp.json", "cur")) == {"grok-default", "grok-1"} and files[".cursor/mcp.json"]["cur"]["why"]["remove"]
    assert uses(".codex/config.toml", "here") == {"codex-default": (True, "")} and "Edit the file" in files[".codex/config.toml"]["here"]["why"]["remove"]
    put(repo / ".claude/settings.local.json", {"disabledMcpjsonServers": ["shared"]})
    config.write_text(config.read_text().replace("trusted", "untrusted"))
    files = listing()[2]
    assert uses(".mcp.json", "shared")["claude-default"] == (False, "Rejected") and not uses(".codex/config.toml", "here")["codex-default"][0]
    config.write_text(config.read_text().replace("untrusted", "trusted"))
    # A repository can approve its own servers only after the user trusts it. Claude Code also reads the folders above it.
    put(repo / ".claude/settings.json", {"enableAllProjectMcpServers": True})
    put(home / "code/.mcp.json", {"mcpServers": {"above": {"command": "node"}}})
    files = listing()[2]
    assert uses(".mcp.json", "far") == {"claude-default": (True, ""), "claude-work": (False, "waits"), "grok-default": (True, ""), "grok-1": (True, "")}
    assert set(uses("~/code/.mcp.json", "above")) == {"claude-default", "claude-work"}
    # A worktree has the trust and the local settings of its main checkout.
    put(tree / ".mcp.json", {"mcpServers": {"far": {"command": "node"}}})
    before = (home / ".claude.json").read_text()
    put(repo / ".claude/settings.local.json", {"enabledMcpjsonServers": ["far"]})
    files = listing(tree)[2]
    assert uses(".mcp.json", "far")["claude-default"] == (True, "")
    state = json.loads(before)
    state["projects"][str(tree)] = {"hasTrustDialogAccepted": state["projects"][str(repo)].pop("hasTrustDialogAccepted")}
    put(home / ".claude.json", state)
    files = listing(tree)[2]
    assert uses(".mcp.json", "far")["claude-default"][0] is False
    put(home / ".claude.json", before)
    put(repo / ".claude/settings.local.json", {"disabledMcpjsonServers": ["shared"]})
    (home / "code/.mcp.json").unlink()
    (repo / ".claude/settings.json").unlink()
    put(home / ".claude-work/settings.json", {"allowedMcpServers": [{"serverName": "far"}, {"serverCommand": ["other"]}], "enableAllProjectMcpServers": True})
    found, accounts, files = listing()
    assert "allowedMcpServers" in accounts["claude-work"]["work"]["note"] and uses(".mcp.json", "far")["claude-work"] == (True, "")
    put(home / ".claude-work/settings.json", {"deniedMcpServers": [{"serverName": "far"}]})
    files = listing()[2]
    assert uses(".mcp.json", "far")["claude-work"] == (False, "Blocked by deniedMcpServers in your settings"), "an approval would not help"
    (home / ".claude-work/settings.json").unlink()
    assert not calls(), "a list runs no tool of a provider"

    def once():
        """A list reads each file once and changes nothing that it keeps. The next one reads the files again."""
        read, work, files, listing = [], home / ".claude-work/.claude.json", sys.modules["workbench.tool_files"], module("listing").listing
        text, files.text = files.text, lambda path: read.append(path) or text(path)
        listing(repo)
        assert work in read and len(read) == len(set(read)), read
        assert [files.data(path) for path in read] == [files.data.__wrapped__(path) for path in [*read]]
        before = work.read_text()
        put(work, {"mcpServers": {"new": {"command": "node"}}})
        assert [server["name"] for entry in listing(repo)["accounts"] if entry["id"] == "claude-work" for server in entry["servers"]] == ["new"]
        put(work, before)

    done = w.run(once)
    assert not done.returncode, done.stderr

    # Cursor allows comments. A file or folder without permission is an error of its own, and stops nothing else.
    put(repo / ".cursor/mcp.json", '{"mcpServers": {"cur": {"url": "https://cur.test/mcp"},}, /* one */ } // two')
    (repo / "pgdata").mkdir()
    private = home / ".claude-work/.claude.json"
    for path in (repo / "pgdata", repo / ".agents", private):
        path.chmod(0)
    found, accounts, files = listing()
    assert "cur" in files[".cursor/mcp.json"] and [(entry["file"], entry["error"]) for entry in found["repo"]["files"] if entry["error"]] == [(".agents/mcp_config.json", "Workbench cannot read this file. Check the text of the file and its permissions.")]
    assert [entry["error"] for entry in found["accounts"] if entry["error"]] == ["Workbench cannot read ~/.claude-work/.claude.json. Check the text of the file and its permissions."] and accounts["claude-default"]
    ask("change", "claude-work", str(repo), "add", "n", "user", "node", error="cannot read")
    for path in (repo / "pgdata", repo / ".agents"):
        path.chmod(0o700)
    private.chmod(0o600)
    # A repository can have a number without an end, a link to a device, far too many servers and names with hidden characters.
    before = (repo / ".mcp.json").read_text()
    put(repo / ".mcp.json", '{"mcpServers": {"a": {"command": "node", "timeout": ' + "9" * 3000000 + "}}}")
    (repo / ".claude/settings.json").symlink_to("/dev/stdin")
    kept = {path: path.read_text() for path in (private, repo / ".agents/mcp_config.json")}
    for path in kept:
        put(path, {"a": "x" * (1 << 22)})
    found = listing()[0]
    assert [entry["error"] for entry in found["repo"]["files"] if entry["error"]] == ["Workbench cannot read this file. Check the text of the file and its permissions.", "Workbench cannot read this file, because it is larger than 4 MB."]
    assert [entry["error"] for entry in found["accounts"] if entry["error"]] == ["Workbench cannot read ~/.claude-work/.claude.json, because it is larger than 4 MB."]
    for path, words in kept.items():
        put(path, words)
    (repo / ".claude/settings.json").unlink()
    put(repo / ".mcp.json", {"mcpServers": {"a\x9b31m\u202e": {"command": "node"}, **{f"n{i}": {"command": "node"} for i in range(150)}}})
    found, _, files = listing()
    assert "more than 100 servers" in found["repo"]["files"][0]["error"] and len(files[".mcp.json"]) == 100 and "a\ufffd31m\ufffd" in files[".mcp.json"]
    ask("change", "claude-default", str(repo), "remove", "a\x9b31m", error="Control characters")
    put(repo / ".mcp.json", before)
    # The Keychain is asked only for a folder that the user trusts, and not if Codex keeps its sign-ins in a file.
    kept = config.read_text()
    config.write_text(f'[projects."{repo}"]\ntrust_level = "untrusted"\n')
    (home / "calls.log").unlink()
    assert not listing()[2][".codex/config.toml"]["here"]["uses"][0]["on"] and '"security"' not in (home / "calls.log").read_text()
    config.write_text('mcp_oauth_credentials_store = "file"\n[mcp_servers.tv]\nurl = "https://tv.test/mcp"\n')
    mine = listing()[1]["codex-default"]["tv"]
    assert mine["auth"] == "unknown" and "shared" not in mine
    config.write_text(kept)
    # A program can have a space in its folder.
    spaced = put(home / "Application Support/run-it")
    twice = json.loads((home / ".claude.json").read_text())
    before = twice["mcpServers"]["pkg"]["command"]
    old = listing()[1]["claude-default"]
    twice["mcpServers"]["pkg"]["command"] = str(spaced)
    twice["mcpServers"]["keyed"]["headers"]["Authorization"] += "x"
    put(home / ".claude.json", twice)
    new = listing()[1]["claude-default"]
    assert new["pkg"]["target"] == "run-it" and new["keyed"]["version"] != old["keyed"]["version"] and new["sentry"]["version"] == old["sentry"]["version"], "a new key ends an old check"
    twice["mcpServers"]["pkg"]["command"] = before
    put(home / ".claude.json", twice)
    calls()

    # The services: the linked project, and the account that each CLI names.
    put(repo / "apps/web/.vercel/project.json", {"projectId": "prj_1", "projectName": "web", "orgId": "team_1"})
    put(repo / ".sentryclirc", f"[auth]\ntoken={SECRET}\n[defaults]\norg=acme\nproject=api\n")
    put(repo / "workers/a/wrangler.jsonc", '{\n  // the name\n  "name": "edge", /* x */ "url": "https://a//b",\n}')
    put(repo / "workers/b/wrangler.toml", 'name = "jobs"\n')
    put(repo / "supabase/config.toml", 'project_id = "x"\n')
    put(repo / "supabase/.temp/project-ref").unlink()
    (repo / "supabase/.temp/project-ref").symlink_to(put(home / "private-key", SECRET))
    put(repo / "node_modules/x/wrangler.toml", 'name = "no"\n')
    put(home / ".railway/config.json", {"projects": {str(repo): {"name": "rail", "project": "id"}, "/else": {"name": "no"}}, "user": {"token": SECRET}})
    services = {(entry["name"], entry["project"], entry["shown"]) for entry in listing()[0]["repo"]["services"]}
    assert services == {("Vercel", "web", "apps/web/.vercel/project.json"), ("Sentry", "acme/api", ".sentryclirc"), ("Cloudflare", "edge", "workers/a/wrangler.jsonc"),
                        ("Cloudflare", "jobs", "workers/b/wrangler.toml"), ("Supabase", "", "supabase/config.toml"), ("Railway", "rail", "~/.railway/config.json")}, services
    (home / "calls.log").unlink(missing_ok=True)
    who = ask("services", str(repo))
    assert {row[1] for row in map(json.loads, (home / "calls.log").read_text().splitlines()) if row[0] in ("vercel", "sentry", "wrangler")} == {str(home)}, "no repository can change a CLI"
    assert who["vercel"] == {"account": "me@example.com · acme", "note": ""} and who["sentry"]["note"] == "Not signed in"
    assert "stopped with an error" in who["cloudflare"]["note"] and "not installed" in who["railway"]["note"]

    # A folder that is no repository can have private ones, and a comment that never closes takes no time.
    put(home / "plain/web/wrangler.toml", 'name = "no"\n')
    assert not listing(home / "plain")[0]["repo"]["services"]
    put(repo / "workers/a/wrangler.jsonc", "/*x" * 80000)
    # An odd shape stops only its own file or account.
    put(repo / ".mcp.json", '{"a":' * 5000)
    put(home / ".claude-work/.claude.json", '{"projects": [1], "mcpServers": {"a\\u0000b": {"command": ["node"]}}}')
    found, accounts, _ = listing()
    assert [entry["file"] for entry in found["repo"]["files"] if entry["error"]] == [".mcp.json", ".agents/mcp_config.json"] and list(accounts["claude-work"]) == ["a\ufffdb"]

    put(repo / ".mcp.json", '{"mcpServers": {"half\\ud800": {"url": "https://a.test/\\ud800"}, "whole": {"command": "\\ud800"}}}')
    assert list(listing()[2][".mcp.json"]) == ["half\ufffd", "whole"]

    # A file that is broken names itself and stops only its own account.
    config.write_text(f'key = "{SECRET}\n')
    found = listing()[0]
    assert [entry["error"] for entry in found["accounts"] if entry["error"]] == ["Workbench cannot read ~/.codex/config.toml. Check the text of the file and its permissions."]

    # A saved icon shows with its server. The mode takes only names of hosts.
    config.write_text('[mcp_servers.acme]\nurl = "https://mcp.acme.com/mcp"\n')
    assert listing()[1]["codex-default"]["acme"]["icon"] == ""
    put(root / "herdr-app/data/workbench-connections/mcp.acme.com.png")
    assert listing()[1]["codex-default"]["acme"]["icon"] == "data/workbench-connections/mcp.acme.com.png"
    for host in ("localhost", "127.0.0.1", "../a.com", "a.com/x", "me@a.com", "A.com", "-a.com", "a.com:80", ""):
        ask("icons", "acme.com", host, error="usage:")
    ask("icons", error="usage:")
    ask("icons", *(f"a{i}.test.com" for i in range(21)), error="usage:")

    # A program of its own, as the panel starts it, also without the mod that knows the accounts.
    def start():
        return subprocess.run([sys.executable, "-ISB", w.script, "list", str(repo)], env=w.env, capture_output=True, text=True, timeout=60, check=False)

    done = start()
    assert not done.stderr and json.loads(done.stdout) == listing()[0]
    # An account that is not safe, or not signed in, is not there.
    (root / "accounts/claude-work/.ready").unlink()
    (root / "accounts/codex-default/.ready").chmod(0o644)
    assert set(listing()[1]) == set(FOLDERS) - {"claude-work", "codex-default"}
    root.chmod(0o755)
    assert ask("list", str(repo), error="") == {"error": "Workbench could not list the accounts. Open Accounts to see them.", "unlisted": True}
    root.chmod(0o700)
    w.script.parents[2].joinpath("workbench-accounts").rename(w.tmp / "away")
    done = start()
    assert done.returncode == 1 and not done.stdout and done.stderr == "The Accounts mod of Workbench is missing. Connections needs it to find your accounts.\n", done


if __name__ == "__main__":
    test(main)
    print("Connections list: servers, states, trust, odd files and services pass.")
