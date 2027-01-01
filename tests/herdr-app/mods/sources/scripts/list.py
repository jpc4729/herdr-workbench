"""sources.py list: what each tool loads from fake homes, for new, running and ended sessions."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from install import put, skill, with_install


def lists(f):
    root, home, tmp, repo = f.root, f.home, f.home.parent, f.home / "code/repo"
    (repo / ".git").mkdir(parents=True)
    deep = repo / "a/b"
    deep.mkdir(parents=True)

    def read(tool, folder=deep, pid=None):
        found = json.loads(f.sources("list", tool, folder, *([pid] if pid else [])))
        groups = {group["id"]: {(item["kind"], item["name"]): item for item in group["items"]} for group in found["groups"]}
        return found, groups

    # With no install, no account and no files, the lists are empty.
    for tool in ("claude", "codex", "agy", "grok"):
        found, groups = read(tool)
        assert (found["state"], found["account"], found["stale"]) == ("none", "", False)
        assert groups == {"tool": {}}, groups

    # Claude Code
    claude = home / ".claude"
    put(claude / "CLAUDE.md")
    put(claude / "rules/go/style.md", "---\npaths: ['*.go']\n---\n")
    skill(claude / "skills", "demo", '"Mine: all."')
    (claude / "skills/broken").symlink_to(tmp / "gone")
    put(claude / "agents/helper.md", "---\nname: real-name\ndescription: Helps.\n---\n")
    put(claude / "settings.json", '{"enabledPlugins": {"on@market": true, "off@market": false}}')
    put(claude / "plugins/installed_plugins.json", '{"plugins": {"on@market": [{"installPath": "/cache/on"}], "off@market": [{"installPath": "/cache/off"}]}}')
    put(repo / "AGENTS.md")
    put(deep / "AGENTS.md")
    put(home / "code/.claude/rules/above.md")
    skill(repo / ".claude/skills", "deploy")
    _, groups = read("claude")
    mine, here = groups["tool"], groups["folder"]
    assert set(mine) == {("rules", "CLAUDE.md"), ("rules", "go/style.md"), ("skill", "demo"), ("skill", "broken"), ("role", "real-name"), ("plugin", "on@market")}
    assert mine["rules", "go/style.md"]["note"] == "Only for some files" and mine["skill", "demo"]["about"] == "Mine: all."
    assert mine["skill", "broken"]["missing"] and mine["plugin", "on@market"]["source"] == "/cache/on"
    assert set(here) == {("rules", "AGENTS.md"), ("rules", "a/b/AGENTS.md"), ("rules", "above.md"), ("skill", "deploy")}
    # A CLAUDE.md, also of a folder above the repository, replaces each AGENTS.md. The one in ~/.claude does not.
    put(home / "code/CLAUDE.md")
    assert {name for kind, name in read("claude")[1]["folder"] if kind == "rules"} == {"~/code/CLAUDE.md", "above.md"}
    (home / "code/CLAUDE.md").unlink()

    # Codex reads one file in each folder, and the first one that is not empty.
    codex = home / ".codex"
    put(codex / "AGENTS.md")
    put(codex / "AGENTS.override.md", "")
    put(codex / "config.toml", 'developer_instructions = "x"\nproject_doc_fallback_filenames = ["TEAM.md"]\n[plugins."on@m"]\nenabled = true\n[plugins."off@m"]\nenabled = false\n')
    put(codex / "agents/any.toml", 'name = "scout"\ndescription = "Looks."\n')
    skill(home / ".agents/skills", "shared")
    skill(repo / ".agents/skills", "shared")
    put(repo / "AGENTS.override.md")
    put(repo / "a/TEAM.md")
    _, groups = read("codex")
    assert set(groups["tool"]) == {("rules", "AGENTS.md"), ("rules", "developer_instructions"), ("role", "scout"), ("plugin", "on@m")}
    assert set(groups["folder"]) == {("rules", "AGENTS.override.md"), ("rules", "a/TEAM.md"), ("rules", "a/b/AGENTS.md"), ("skill", "shared")}
    assert groups["shared"]["skill", "shared"]["note"] == "Also in this folder"
    assert groups["folder"]["skill", "shared"]["note"] == "Also in your shared folders"
    put(codex / "config.toml", "not = [toml")
    assert read("codex")[1]["tool"]["rules", "config.toml"]["missing"]
    # A repository can have a pipe with the name of a file, which nobody writes.
    (codex / "config.toml").unlink()
    os.mkfifo(codex / "config.toml")
    assert read("codex")[1]["tool"]["rules", "config.toml"]["missing"]
    (codex / "config.toml").unlink()

    # Antigravity and Grok. Grok also reads the files of Claude Code, unless its settings say no.
    put(home / ".gemini/GEMINI.md")
    put(home / ".gemini/config/agents/scout/agent.md", "---\nname: scout\n---\n")
    skill(home / ".gemini/config/skills", "global")
    put(repo / ".agents/rules/r.md")
    (repo / ".agents/skills").mkdir(parents=True, exist_ok=True)
    (repo / ".agents/skills/away").symlink_to(home / ".gemini/config/skills/global")
    _, groups = read("agy")
    assert set(groups["tool"]) == {("rules", "GEMINI.md"), ("role", "scout"), ("skill", "global")}
    assert ("rules", "r.md") in groups["folder"] and ("rules", "AGENTS.md") in groups["folder"]
    assert groups["folder"]["skill", "away"]["missing"]
    (repo / ".agents/skills/away").unlink()
    put(home / ".grok/AGENTS.md")
    _, groups = read("grok")
    assert set(groups["tool"]) == {("rules", "AGENTS.md")}
    assert {("rules", "CLAUDE.md"), ("skill", "demo"), ("skill", "shared")} <= set(groups["shared"])
    assert ("skill", "deploy") in groups["folder"]
    put(home / ".grok/config.toml", "[compat.claude]\nrules = false\nskills = false\n")
    _, groups = read("grok")
    assert not {("rules", "CLAUDE.md"), ("skill", "demo")} & set(groups["shared"]) and ("skill", "deploy") not in groups["folder"]

    # Only the setup of Workbench gives Claude Code the shared skills.
    assert "shared" not in read("claude")[1]

    # The setup, its state, and a linked and a connected account.
    source = skill(root / "skills", "demo")
    rules = put(tmp / "profile/rules.md")
    item = {"replaces": None, "tools": ["claude", "codex"], "on": True}
    manifest = put(root / "setup/manifest.json", json.dumps({"profile": str(rules.parent), "sources": {str(rules): hashlib.sha256(rules.read_bytes()).hexdigest()}, "items": [
        {**item, "kind": "skill", "name": "demo", "origin": "workbench", "source": str(source)},
        {**item, "kind": "role", "name": "worker", "origin": "workbench", "source": str(root / "roles/worker.md")},
        {**item, "kind": "flow", "name": "flow.md", "origin": "workbench", "source": str(put(root / "rules/flow.md"))},
        {**item, "kind": "rules", "name": "rules.md", "origin": "profile", "source": str(rules)},
        {**item, "kind": "rules", "name": "rules.codex.md", "origin": "profile", "source": str(rules), "tools": ["codex"]}]}))
    found, groups = read("claude")
    assert (found["state"], found["stale"]) == ("new", False)
    assert groups["workbench"]["skill", "demo"]["note"] == "Also in your tool folder. This one is workbench:demo"
    assert groups["workbench"]["skill", "demo"]["switch"] and groups["workbench"]["flow", "flow.md"]["switch"] and not groups["workbench"]["role", "worker"]["switch"]
    assert groups["workbench"]["role", "worker"]["missing"] and set(groups["profile"]) == {("rules", "rules.md")}
    assert groups["shared"]["skill", "shared"]["note"] == "" and not groups["shared"]["skill", "shared"].get("switch")
    twin = skill(home / ".agents/skills", "demo")
    assert read("claude")[1]["shared"]["skill", "demo"]["note"] == "Also in Workbench and your tool folder. This one is agents:demo"
    # Claude Code loads a skill once that its own folder only links to.
    (claude / "skills/twin").symlink_to(twin.parent)
    assert set(read("claude")[1]["shared"]) == {("skill", "shared")} and ("skill", "demo") in read("codex")[1]["shared"]
    (claude / "skills/twin").unlink()
    shutil.rmtree(twin.parent)
    changed = json.loads(manifest.read_text())
    # An account with its own start options does not use those of the profile.
    shared = {**item, "kind": "options", "name": "options.json", "origin": "profile", "source": str(put(rules.parent / "options.json", "{}"))}
    manifest.write_text(json.dumps({**changed, "items": [shared]}))
    mine = root / "accounts/claude-default/options.json"
    for own in (False, True):
        if own:
            put(mine, "[]")
        entry = read("claude")[1]["profile"]["options", "options.json"]
        assert (entry["on"], "its own options.json" in entry["note"]) == (not own, own)
    assert read("codex")[1]["profile"]["options", "options.json"]["on"]
    # Its own options do not replace the theme.
    look = {**shared, "kind": "theme", "name": "theme.json", "source": str(put(rules.parent / "theme.json", "{}"))}
    manifest.write_text(json.dumps({**changed, "items": [shared, look]}))
    assert read("claude")[1]["profile"]["theme", "theme.json"]["on"]
    (rules.parent / "theme.json").unlink()
    mine.unlink()
    (rules.parent / "options.json").unlink()
    manifest.write_text(json.dumps({**changed, "listing": ["rules.md"]}))
    assert not read("claude")[0]["stale"]
    put(rules.parent / "rules.codex.md")
    assert read("claude")[0]["stale"]
    (rules.parent / "rules.codex.md").unlink()
    put(rules.parent / "branches.json", "{}")
    assert read("claude")[0]["stale"]
    (rules.parent / "branches.json").unlink()
    manifest.write_text(json.dumps({**changed, "copies": {"agy": {str(source): "old"}}}))
    assert read("agy")[0]["stale"] and not read("claude")[0]["stale"]
    rules.write_text("edited")
    assert read("claude")[0]["stale"]
    put(root / "accounts/claude-default/.linked", f"{claude}\n")
    assert read("claude")[0]["account"] == "claude-default"
    put(root / "accounts/claude-work/.claude/CLAUDE.md")

    session = subprocess.Popen(["sleep", "60"], start_new_session=True)
    try:
        found, groups = read("claude", pid=session.pid)
        assert found["state"] == "not" and "shared" not in groups
        record = put(root / f"state/workbench/started/{session.pid}", "claude-work main\n")
        found, groups = read("claude", pid=session.pid)
        assert (found["state"], found["account"]) == ("loaded", "claude-work")
        # An account with its own folder does not read ~/.claude.
        assert set(groups["tool"]) == {("rules", "CLAUDE.md")} and found["groups"][2]["folder"] == str(root / "accounts/claude-work/.claude")
        assert ("rules", "AGENTS.md") in groups["folder"]
        assert read("codex", pid=session.pid)[0]["state"] == "not"
        later = time.time() + 5
        os.utime(manifest, (later, later))
        assert read("claude", pid=session.pid)[0]["state"] == "old"
        record.write_text("claude-work worker\n")
        assert read("claude", pid=session.pid)[0]["state"] == "worker"
        # The ID now belongs to a later process than the record.
        os.utime(record, (1, 1))
        assert read("claude", pid=session.pid)[0]["state"] == "not"
    finally:
        session.kill()
        session.wait()

    # Codex has the skills of the setup as a plugin. In a folder of the user they are a list in the rules, which a worker does not get.
    session = subprocess.Popen(["sleep", "60"], start_new_session=True)
    try:
        for name, linked, role, about in (("codex-work", None, "main", "This one is workbench:demo"), ("codex-own", codex, "main", "folder"),
                                          ("codex-work", None, "worker", "This one is workbench:demo"), ("codex-own", codex, "worker", None)):
            f.add(name, linked=linked)
            skill(codex / "skills", "demo")
            skill(root / "accounts/codex-work/.codex/skills", "demo")
            put(root / f"state/workbench/started/{session.pid}", f"{name} {role}\n")
            found = read("codex", pid=session.pid)[1]["workbench"].get(("skill", "demo"))
            assert found["note"].endswith(about) if about else found is None, (name, role, found)
    finally:
        session.kill()
        session.wait()

    for args in (("list",), ("list", "claude"), ("list", "other", "/"), ("list", "claude", "relative"), ("list", "claude", "/", "x"), ("list", "claude", "/", "1", "2")):
        assert "Expected list TOOL" in f.sources(*args, error=True)
    shutil.rmtree(f.scripts("accounts"))
    assert f.sources("list", "claude", "/", error=True) == "The Accounts mod of Workbench is missing. Rules & skills needs it to find your accounts.\n"


if __name__ == "__main__":
    with_install(lists)
