"""Which rules, skills, roles and plugins each tool reads from its own folder, the shared folders and the folder of the session.

Each reader adds what it finds to the group of the moment, and yields when the next group starts: first the folder of the
tool, then the shared folders, then the repository or folder. `chain` has the folders from the root of the repository down.
"""

from pathlib import Path

from workbench.tool_files import data, listed, short, table

from .parts import matter

GROK = ("Agents.md", "Claude.md", "CLAUDE.md", "CLAUDE.local.md", "AGENT.md", "AGENTS.md")  # the rules that it knows


def claude(add, config, home, folder, chain):
    add.file("rules", config / "CLAUDE.md")
    add.rules(config / "rules", "**/*.md")
    add.skills(config / "skills")
    add.roles(config / "agents", "**/*.md")
    found = data(config / "plugins/installed_plugins.json")
    for name, on in table(data(config / "settings.json"), "enabledPlugins").items():
        entry = table(found, "plugins").get(name)
        if on and isinstance(entry, list) and entry and isinstance(entry[0], dict):
            add.add("plugin", name, entry[0].get("installPath", config / "plugins"))
    known = {Path(item["source"]).resolve() for item in add.items if item["kind"] == "skill"}
    yield
    # Only the setup of Workbench gives Claude Code this folder. It loads a skill once that ~/.claude/skills links to.
    add.skills(home / ".agents/skills")
    add.items[:] = [item for item in add.items if Path(item["source"]).resolve() not in known]
    yield
    dirs = [path for path in reversed([folder, *folder.parents]) if path != Path(path.anchor)]
    names = ("CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md")
    # It never reads ~/.claude as the folder of a project.
    own = (config, home / ".claude")
    files = [path / name for path in dirs for name in names if (path / name).parent not in own]
    # It reads AGENTS.md only if there is none of the others.
    if not any(path.is_file() for path in files):
        files = [path / name for path in dirs for name in ("AGENTS.md", ".claude/AGENTS.md")]
    for path in files:
        add.file("rules", path, shown(path, chain[0]))
    for path in dirs:
        if path / ".claude" not in own:
            add.rules(path / ".claude/rules", "**/*.md")
    for path in chain:
        if path / ".claude" not in own:
            add.skills(path / ".claude/skills")
            add.roles(path / ".claude/agents", "**/*.md")


def codex(add, config, home, folder, chain):
    names = ("AGENTS.override.md", "AGENTS.md")
    any(add.file("rules", config / name) for name in names)
    options = data(config / "config.toml")
    if options is None:
        add.add("rules", "config.toml", config / "config.toml", "Workbench cannot read this file", missing=True)
        options = {}
    if str(options.get("developer_instructions", "")).strip():
        add.add("rules", "developer_instructions", config / "config.toml")
    add.skills(config / "skills")
    add.roles(config / "agents", "*.toml")
    for name, plugin in table(options, "plugins").items():
        if table(plugin).get("enabled"):
            short, _, market = name.partition("@")
            add.add("plugin", name, config / "plugins/cache" / market / short)
    yield
    add.skills(home / ".agents/skills")
    yield
    more = options.get("project_doc_fallback_filenames")
    names += tuple(name for name in more if isinstance(name, str)) if isinstance(more, list) else ()
    for path in chain:
        any(add.file("rules", path / name, shown(path / name, chain[0])) for name in names)
        add.skills(path / ".agents/skills")
        add.roles(path / ".codex/agents", "*.toml")


def agy(add, config, home, folder, chain):
    def roles(path):
        add.roles(path / "agents")
        for file in listed(path / "agents", "*/agent.md"):
            add.add("role", matter(file, "name") or file.parent.name, file, "", matter(file, "description"))

    for name in ("AGENTS.md", "GEMINI.md"):
        add.file("rules", config / name)
    add.rules(config / "config/rules")
    for path in ("antigravity-cli/skills", "skills", "config/skills"):
        add.skills(config / path)
    roles(config / "config")
    for path in listed(config / "config/plugins", "*/"):
        add.add("plugin", path.name, path)
    yield
    add.skills(home / ".agents/skills")
    yield
    for path in chain:
        for name in ("AGENTS.md", "GEMINI.md"):
            add.file("rules", path / name, shown(path / name, chain[0]))
        add.rules(path / ".agents/rules")
        add.skills(path / ".agents/skills", chain[0])
        roles(path / ".agents")


def grok(add, config, home, folder, chain):
    options = data(config / "config.toml") or {}

    def reads(vendor, cell):
        return table(options, "compat", vendor).get(cell, True)

    def names(path):
        """Its rule files by their real names, because macOS ignores the case."""
        found = {file.name for file in listed(path, "*.md")}
        return [name for name in GROK if name in found]

    def part(path, own=False):
        if own or path.name == ".grok":
            add.rules(path / "rules")
            add.roles(path / "agents")
            add.skills(path / "skills")
            return
        if path.name == ".agents":
            add.skills(path / "skills")
            return
        vendor = path.name[1:]
        if reads(vendor, "rules"):
            add.rules(path / "rules")
        if reads(vendor, "skills"):
            add.skills(path / "skills")

    for name in names(config):
        add.file("rules", config / name)
    part(config, own=True)
    yield
    if reads("claude", "rules"):
        for name in names(home / ".claude"):
            add.file("rules", home / ".claude" / name)
    for name in (".agents", ".claude", ".cursor"):
        part(home / name)
    yield
    for path in chain:
        for name in names(path):
            add.file("rules", path / name, shown(path / name, chain[0]))
        for name in (".grok", ".agents", ".claude", ".cursor"):
            if path / name not in (config, home / name):
                part(path / name)


def shown(path, top):
    return str(path.relative_to(top)) if path.is_relative_to(top) else short(path)


READERS = {"claude": claude, "codex": codex, "agy": agy, "grok": grok}
