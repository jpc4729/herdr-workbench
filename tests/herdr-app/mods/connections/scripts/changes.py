"""The checks and changes of the Connections panel: each runs the right command of the tool, in the right folder."""

import json
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from world import put, test


def main(w):
    home, repo, config = w.home, w.repo, w.config
    ask, listing, calls = w.ask, w.listing, w.calls
    w.everything()

    # The checks run in the repository.
    twice = json.loads((home / ".claude.json").read_text())
    twice["mcpServers"].update(far={"command": "node"}, down={"type": "http", "url": "http://127.0.0.1:9/"})
    put(home / ".claude.json", twice)
    kept = json.loads((repo / ".mcp.json").read_text())
    put(repo / ".mcp.json", {"mcpServers": {**kept["mcpServers"], "sentry: x (HTTP) - ✔ Connected": {"command": "node"}}})
    assert ask("check", "claude-default", str(repo))["states"] == {"local": "unchecked", "sentry": "needed", "plugin:docs:docs": "connected", "shared": "pending", "down": "failed", "sentry: x (HTTP) - ✔ Connected": "failed"}
    put(repo / ".mcp.json", kept)
    assert ask("check", "codex-default", str(repo))["states"] == {"tv": "saved", "cx": "off", "new": "needed", "keyed": "unknown"}
    assert ask("check", "grok-default", str(repo))["states"] == {"gk": "connected", "ask": "needed", "mine": "untrusted"}
    ask("check", "agy-default", str(repo), error="no command that checks")
    assert [call[:4] for call in calls()] == [["claude", str(repo), "mcp", "list"], ["codex", str(repo), "mcp", "list"], ["grok", str(repo), "mcp", "doctor"]]

    # Changes use the commands of each tool, in the right folder, and must show in the file.
    def change(account, *args, **more):
        return ask("change", account, str(repo / "deep"), *args, **more)

    (home / "calls.log").unlink(missing_ok=True)
    change("claude-default", "add", "web", "user", "https://web.test/mcp")
    rows = [json.loads(line) for line in (home / "calls.log").read_text().splitlines()]
    assert [row[2] for row in rows if row[0] == "chezmoi"] == ["source-path", "managed"], "one change asks chezmoi once"
    assert (home / "calls.log").stat().st_mode & 0o777 == 0o644, "a tool makes its files as it does in a terminal"
    change("claude-default", "add", "run", "project", "npx -y 'a b' --flag")
    change("claude-default", "remove", "run", "project")
    change("claude-default", "remove", "below", "project")
    change("claude-default", "remove", "web", "user")
    change("claude-default", "logout", "sentry", "user")
    top, deep = str(repo), str(repo / "deep")
    assert calls() == [
        ["claude", deep, "mcp", "add", "--scope", "user", "--transport", "http", "web", "https://web.test/mcp"],
        ["claude", top, "mcp", "add", "--scope", "project", "run", "--", "npx", "-y", "a b", "--flag"],
        ["claude", top, "mcp", "remove", "--scope", "project", "run"],
        ["claude", deep, "mcp", "remove", "--scope", "project", "below"],
        ["claude", deep, "mcp", "remove", "--scope", "user", "web"],
        ["claude", deep, "mcp", "logout", "sentry"],
    ]
    # Claude Code can know a server that is only for this repository by the folder of the command.
    for folder in (top, deep):
        ask("change", "claude-default", folder, "add", "here", "local", "node")
        ask("change", "claude-default", folder, "remove", "here", "local")
    assert calls() == [["claude", top, "mcp", "add", "--scope", "local", "here", "--", "node"], ["claude", top, "mcp", "remove", "--scope", "local", "here"]] * 2
    change("codex-default", "off", "cx", "user")
    assert "# keep" in config.read_text() and not listing()[1]["codex-default"]["cx"]["on"]
    change("codex-default", "on", "cx", "user")
    change("agy-default", "add", "extra", "user", "https://extra.test/mcp")
    change("agy-default", "off", "extra", "user")
    change("agy-default", "remove", "extra", "user")
    change("grok-default", "off", "cur", "project")
    assert calls()[-1] == ["grok", top, "mcp", "disable", "cur"]

    # The panel gives the file, because two of them can have the same server.
    for place in (repo, repo / "deep"):
        put(place / ".mcp.json", {"mcpServers": {"same": {"command": "node"}}})
    change("claude-default", "remove", "same", "project", deep + "/.mcp.json")
    assert calls()[-1][1] == deep and "same" in (repo / ".mcp.json").read_text() and "same" not in (repo / "deep/.mcp.json").read_text()
    # A sign-in runs in a terminal, with the name only. Codex also adds an address there.
    done = w.terminal("grok-default", deep, "login", "far", "user")
    assert done.returncode == 0 and "Grok, account grok-default: sign in to far" in done.stdout and "Signed in" in done.stdout, done
    for args, words in ((("codex-default", deep, "login", "off", "user"), "This did not finish. Press Enter"), (("codex-default", deep, "add", "new", "user", "https://new.test/mcp"), "add new"),
                        (("claude-default", deep, "login", "pkg", "user"), "no sign-in")):
        done = w.terminal(*args)
        assert words in done.stdout, done
    assert calls() == [["grok", deep, "mcp", "login", "far"], ["codex", deep, "mcp", "login", "off"], ["codex", deep, "mcp", "add", "new", "--url", "https://new.test/mcp"]]
    # A repository can have a dot in its own name, and the folder above it the same server.
    dots = home / ".dots"
    (dots / ".git").mkdir(parents=True)
    for place in (home, dots):
        put(place / ".mcp.json", {"mcpServers": {"same": {"command": "node"}}})
    ask("change", "claude-default", str(dots), "remove", "same", "project", str(dots / ".mcp.json"))
    assert "same" in (home / ".mcp.json").read_text() and "same" not in (dots / ".mcp.json").read_text()
    ask("change", "claude-default", str(dots), "add", "same", "project", "node")
    ask("change", "claude-default", str(dots), "add", "same", "project", "node", error="already exists")
    (home / ".mcp.json").unlink()
    change("codex-default", "off", "tv", "user")
    assert not listing()[1]["codex-default"]["tv"]["on"]
    change("codex-default", "on", "tv", "user")
    calls()


if __name__ == "__main__":
    test(main)
    print("Connections changes: checks, commands, folders and sign-ins pass.")
