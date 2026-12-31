"""List what a session loads and where each part comes from, for the Sources panel.

usage: workbench-sources.py TOOL FOLDER [PID]
       workbench-sources.py accounts PID...

PID is the running tool. Without it, the list is for a new session in FOLDER.
`accounts` gives {PID: {"account", "role"}} for each of these that Workbench started.
This reads names, descriptions and paths. It changes nothing except old records
of ended sessions, and it prints no other text of a file.
"""

import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "setup/manifest.json"
STARTED = ROOT / "state/workbench/started"
TOOLS = {"claude": ("Claude Code", ".claude"), "codex": ("Codex", ".codex"), "agy": ("Antigravity", ".gemini"),
         "grok": ("Grok", ".grok")}
PARTS = ("Agents.md", "Claude.md", "CLAUDE.md", "CLAUDE.local.md", "AGENT.md", "AGENTS.md")  # that Grok reads
WHERE = {"workbench": "Workbench", "profile": "your profile", "tool": "your tool folder", "shared": "your shared folders",
         "folder": "this folder", "managed": "the managed folder"}
MOST = 200  # of one kind in one folder


def text(path, most=65536):
    try:
        with path.open(encoding="utf-8", errors="replace") as file:
            return file.read(most)
    except OSError:
        return ""


def data(path):
    """A JSON or TOML file, or None if it cannot be read."""
    words = text(path, 1 << 22)
    if not words:
        return {}
    try:
        if path.suffix == ".json":
            found = json.loads(words)
        else:
            found = toml(path, words)
    except (OSError, RecursionError, ValueError):
        return None
    return found if isinstance(found, dict) else None


def toml(path, words):
    try:
        import tomllib
    except ImportError:  # before Python 3.11
        done = subprocess.run([str(ROOT / "bin/workbench-core"), "--toml", str(path)], capture_output=True, text=True, timeout=10, check=False)
        return json.loads(done.stdout)
    return tomllib.loads(words)


def table(value, *keys):
    for key in keys:
        value = value.get(key) if isinstance(value, dict) else None
    return value if isinstance(value, dict) else {}


def matter(path, key):
    """A value of the frontmatter, on one or several lines."""
    head = text(path)
    if not head.startswith("---\n"):
        return ""
    found = re.search(rf"^{key}:[ \t]*(.*(?:\n[ \t]+.*)*)", head.split("\n---", 1)[0], re.MULTILINE)
    words = re.sub(r"^[>|][+-]?\s+", "", " ".join((found[1] if found else "").split()))
    return words[1:-1] if len(words) > 1 and words[0] == words[-1] and words[0] in "\"'" else words


def listed(folder, pattern):
    try:
        return sorted(folder.glob(pattern))[:MOST]
    except OSError:
        return []


class Sources:
    """The parts of each origin, in the order that the panel shows them."""

    def __init__(self):
        self.groups = []
        self.seen = set()

    def group(self, key, name, folder):
        self.items = []
        self.groups.append({"id": key, "name": name, "folder": str(folder), "items": self.items})

    def add(self, kind, name, path, note="", about="", **more):
        self.items.append({"kind": kind, "name": name, "source": str(path), "note": note, "about": about[:300], **more})

    def file(self, kind, path, name=None, note="", about=""):
        """Add a file once, although a tool can reach it by two names."""
        try:
            info = path.stat()
        except OSError:
            if path.is_symlink():
                self.add(kind, name or path.name, path, "The link leads to no file", missing=True)
            return False
        if (info.st_dev, info.st_ino) in self.seen or not info.st_size:
            return False
        self.seen.add((info.st_dev, info.st_ino))
        self.add(kind, name or path.name, path, note, about)
        return True

    def rules(self, folder, pattern="*.md"):
        for path in listed(folder, pattern):
            # Claude Code reads such a rule when it opens a matching file.
            note = "Only for some files" if matter(path, "paths") else ""
            self.file("rules", path, str(path.relative_to(folder)), note)

    def skills(self, folder, inside=None):
        for path in listed(folder, "*"):
            file = path / "SKILL.md"
            if inside and file.is_file() and inside.resolve() not in file.resolve().parents:
                self.add("skill", path.name, file, "Not loaded: the link leaves this folder", missing=True)
            elif file.is_file():
                self.add("skill", path.name, file, "", matter(file, "description"))
            elif path.is_symlink() and not path.exists():
                self.add("skill", path.name, path, "The link leads to no folder", missing=True)

    def roles(self, folder, pattern="*.md"):
        for path in listed(folder, pattern):
            found = (data(path) or {}) if path.suffix == ".toml" else None
            name = (found.get("name") if found is not None else matter(path, "name")) or path.stem
            about = found.get("description", "") if found is not None else matter(path, "description")
            self.add("role", str(name), path, "", str(about))


def parents(folder):
    """The folders from the root of the repository down to this one, and if it is one."""
    chain = [folder, *folder.parents]
    top = next((i for i, path in enumerate(chain) if (path / ".git").exists()), None)
    return (list(reversed(chain[:top + 1])), True) if top is not None else ([folder], False)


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
        return [name for name in PARTS if name in found]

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


def short(path):
    home = Path.home()
    if path == home:
        return "~"
    return f"~/{path.relative_to(home)}" if path.is_relative_to(home) else str(path)


def account(tool, name):
    """The tool folder of an account and the HOME that its sessions get."""
    folder = ROOT / "accounts" / name
    link = text(folder / ".linked").rstrip("\n")
    if link:
        return Path(link), Path.home()
    if (folder / TOOLS[tool][1]).is_dir():
        return folder / TOOLS[tool][1], folder if tool == "agy" else Path.home()
    return None


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    return True


def begun(pids):
    """When each process started, in seconds, and the leader of its group."""
    if not pids:
        return {}
    done = subprocess.run(["ps", "-o", "pid=,pgid=,etime=", "-p", ",".join(map(str, pids))], capture_output=True, text=True, check=False)
    now, times = time.time(), {}
    for line in done.stdout.splitlines():
        found = re.fullmatch(r"\s*(\d+)\s+(\d+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)\s*", line)
        if found:
            pid, leader, days, hours, minutes, seconds = (int(part or 0) for part in found.groups())
            times[pid] = now - (((days * 24 + hours) * 60 + minutes) * 60 + seconds), leader
    return times


def started(pids):
    """The records that the launcher made for these processes: the account, its role and when."""
    records = {}
    for path in STARTED.glob("*"):  # not listed(), which stops after some
        if not path.name.isdecimal():
            continue
        if not alive(int(path.name)):
            path.unlink(missing_ok=True)
            continue
        name, _, role = text(path).strip().partition(" ")
        if name.partition("-")[0] in TOOLS:
            records[int(path.name)] = (name, role, path.stat().st_mtime)
    # The system can use the ID of an ended process again.
    times = begun(records)
    records = {pid: record for pid, record in records.items() if pid in times and times[pid][0] <= record[2] + 2}
    found = {}
    for pid in pids:
        # Herdr names the leader of the group in front. For a new worktree that is wt, and the session is one of its children.
        near = [record for other, record in records.items() if times[other][1] == pid]
        if pid in records:
            found[pid] = records[pid]
        elif len({record[:2] for record in near}) == 1:
            found[pid] = near[0]
    return found


def setup(add, tool, manifest, worker, own):
    """What Workbench adds, from its own install and from the profile."""
    for origin, name in (("workbench", "Workbench"), ("profile", "Your profile")):
        if origin == "profile" and not manifest.get("profile"):
            continue
        add.group(origin, name, ROOT if origin == "workbench" else manifest["profile"])
        for item in manifest["items"]:
            # A worker gets the skills, the roles and the theme, and no flow or rules.
            if item["origin"] != origin or tool not in item["tools"] or (worker and item["kind"] in ("flow", "rules", "options", "branches")):
                continue
            path = Path(item["source"])
            note = "Replaces the one of Workbench" if item["replaces"] else ""
            # The launcher takes the options of the account in place of these.
            unused = item["kind"] == "options" and own
            if unused:
                note = "Not used, because this account has its own options.json"
            add.add(item["kind"], item["name"], path, note if path.is_file() else "The file is missing",
                    matter(path, "description") if item["kind"] == "skill" else "",
                    on=item["on"] and not unused, switch=item["kind"] in ("skill", "flow", "rules"), missing=not path.is_file())


def same_names(groups, tool):
    """Say which skills and roles a session has twice."""
    found = {}
    for group in groups:
        for item in group["items"]:
            if item["kind"] in ("skill", "role") and item.get("on", True) and not item.get("missing"):
                found.setdefault((item["kind"], item["name"]), []).append((group, item))
    for (kind, name), places in found.items():
        for group, item in places:
            others = [WHERE[other["id"]] if other is not group else "this list again" for other, twin in places if twin is not item]
            if not others or item["note"]:
                continue
            item["note"] = f"Also in {' and '.join(dict.fromkeys(others))}"
            prefix = {"workbench": "workbench", "profile": "workbench", "shared": "agents" if tool == "claude" else ""}.get(group["id"])
            if tool in ("claude", "codex") and kind == "skill" and prefix:
                item["note"] += f". This one is {prefix}:{name}"


def stale(manifest, tool):
    """Whether a source changed after the build. Only Antigravity has copies of the skills."""
    if manifest.get("profile") and "listing" in manifest:
        profile = Path(manifest["profile"])
        if manifest["listing"] != sorted(str(path.relative_to(profile)) for pattern in ("rules*.md", "roles.*", "options.json", "theme.json", "branches.json", "skills/*/SKILL.md", "ui/*/SKILL.md")
                                         for path in profile.glob(pattern)):
            return True
    for path, digest in {**manifest.get("sources", {}), **manifest.get("copies", {}).get(tool, {})}.items():
        try:
            if hashlib.sha256(Path(path).read_bytes()).hexdigest() != digest:
                return True
        except OSError:
            return True
    return False


def sources(tool, folder, pid):
    record = started([pid]).get(pid) if pid else None
    if record and not record[0].startswith(f"{tool}-"):
        record = None
    # Without a record, the user started the session, which has the user's own tool folder.
    name = record[0] if record else "" if pid else f"{tool}-default"
    place = account(tool, name) if name else None
    config, home = place or (Path.home() / TOOLS[tool][1], Path.home())
    manifest = data(MANIFEST) or {}
    # not: a session that Workbench did not start. old: from before the last build.
    state = "none" if not manifest else "new" if not pid else "not" if not record \
        else "old" if MANIFEST.stat().st_mtime > record[2] else "loaded"
    if record and record[1] == "worker":
        state = "worker"
    add = Sources()
    if manifest:
        setup(add, tool, manifest, state == "worker", bool(name) and (ROOT / "accounts" / name / "options.json").is_file())
    chain, repo = parents(folder)
    reader = {"claude": claude, "codex": codex, "agy": agy, "grok": grok}[tool](add, config, home, folder, chain)
    add.group("tool", f"Your {TOOLS[tool][0]} folder", config)
    next(reader)
    add.group("shared", "Your shared folders", home)
    next(reader)
    add.group("folder", "This repository" if repo else "This folder", chain[0])
    next(reader, None)
    if tool == "claude":
        managed = Path("/Library/Application Support/ClaudeCode" if sys.platform == "darwin" else "/etc/claude-code")
        add.group("managed", "Managed for this computer", managed)
        add.file("rules", managed / "CLAUDE.md")
        add.skills(managed / ".claude/skills")
    loads = state in ("new", "loaded", "old", "worker")
    groups = [group for group in add.groups if (group["items"] or group["id"] in ("workbench", "tool"))
              and (loads or tool != "claude" or group["id"] != "shared")]
    same_names([group for group in groups if loads or group["id"] not in ("workbench", "profile")], tool)
    for group in groups:
        group["shown"] = short(Path(group["folder"]))
    return {"tool": tool, "account": name if record or place else "", "state": state,
            "stale": bool(manifest) and stale(manifest, tool), "groups": groups}


def main(args):
    if args[:1] == ["accounts"] and args[1:] and all(arg.isdecimal() for arg in args[1:]):
        records = started({int(arg) for arg in args[1:]})
        print(json.dumps({pid: {"account": name, "role": role} for pid, (name, role, _) in records.items()}))
        return
    if not 2 <= len(args) <= 3 or args[0] not in TOOLS or not os.path.isabs(args[1]) or not all(arg.isdecimal() for arg in args[2:]):
        sys.exit("usage: workbench-sources.py claude|codex|agy|grok FOLDER [PID] | accounts PID...")
    print(json.dumps(sources(args[0], Path(args[1]), int(args[2]) if args[2:] else 0), ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv[1:])
