"""What a session loads and where each part comes from, for the panel."""

import hashlib
import sys
from pathlib import Path

from workbench.account import link_of
from workbench.root import ACCOUNTS, ROOT
from workbench.started import started
from workbench.tool_files import data, parents, short
from workbench.tools import NAMES, TOOLS

from .files import SETUP, SOURCES
from .parts import Groups, matter
from .profile import names
from .readers import READERS

MANIFEST = SETUP / "manifest.json"
WHERE = {"workbench": "Workbench", "profile": "your profile", "tool": "your tool folder", "shared": "your shared folders",
         "folder": "this folder", "managed": "the managed folder"}


def listing(tool, folder, pid=0):
    known = started([pid]).get(pid) if pid else None
    if known and not known[0].startswith(f"{tool}-"):
        known = None
    # Without a record, the user started the session, which has the user's own tool folder.
    name = known[0] if known else "" if pid else f"{tool}-default"
    place = folders(tool, name) if name else None
    config, home = place or (Path.home() / TOOLS[tool].folder, Path.home())
    manifest = data(MANIFEST) or {}
    state = state_of(manifest, pid, known)
    # In a folder of the user, Codex has the skills only as a list in the rules, which a worker does not get.
    linked = bool(place) and ROOT not in config.parents
    left_out = ("flow", "rules", "options", "branches", *(["skill"] if tool == "codex" and linked else [])) if state == "worker" else ()
    add = Groups()
    if manifest:
        setup(add, tool, manifest, left_out, bool(name) and (ACCOUNTS / name / "options.json").is_file())
    chain, repo = parents(folder)
    reader = READERS[tool](add, config, home, folder, chain)
    add.group("tool", f"Your {NAMES[tool]} folder", config)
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
    loads = state not in ("none", "not")
    groups = [group for group in add.groups if (group["items"] or group["id"] in ("workbench", "tool"))
              and (loads or tool != "claude" or group["id"] != "shared")]
    same_names([group for group in groups if loads or group["id"] not in ("workbench", "profile")], tool, linked)
    for group in groups:
        group["shown"] = short(Path(group["folder"]))
    return {"tool": tool, "account": name if known or place else "", "state": state,
            "stale": bool(manifest) and stale(manifest, tool), "groups": groups}


def folders(tool, name):
    """The tool folder of an account and the HOME that its sessions get, or None. Only to look, so this checks no login."""
    home = ACCOUNTS / name
    linked = link_of(home) if home.is_dir() else None
    if linked:
        return Path(linked), Path.home()
    config = home / TOOLS[tool].folder
    return (config, home if tool == "agy" else Path.home()) if config.is_dir() else None


def state_of(manifest, pid, known):
    if not manifest:
        return "none"
    if not pid:
        return "new"
    if not known:
        return "not"  # a session that Workbench did not start
    if known[1] == "worker":
        return "worker"
    return "old" if MANIFEST.stat().st_mtime > known[2] else "loaded"


def setup(add, tool, manifest, left_out, own):
    """What Workbench adds, from its own install and from the profile. `own`: the account has its own start options."""
    for origin, name in (("workbench", "Workbench"), ("profile", "Your profile")):
        if origin == "profile" and not manifest.get("profile"):
            continue
        add.group(origin, name, SOURCES if origin == "workbench" else manifest["profile"])
        for item in manifest["items"]:
            if item["origin"] != origin or tool not in item["tools"] or item["kind"] in left_out:
                continue
            path = Path(item["source"])
            note = "Replaces the one of Workbench" if item["replaces"] else ""
            unused = item["kind"] == "options" and own
            if unused:
                note = "Not used, because this account has its own options.json"
            add.add(item["kind"], item["name"], path, note if path.is_file() else "The file is missing",
                    matter(path, "description") if item["kind"] == "skill" else "",
                    on=item["on"] and not unused, switch=item["kind"] in ("skill", "flow", "rules"), missing=not path.is_file())


def same_names(groups, tool, linked):
    """Say which skills and roles a session has twice. A skill of a plugin has a second name."""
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
            if kind == "skill" and prefix and (tool == "claude" or tool == "codex" and not linked):
                item["note"] += f". This one is {prefix}:{name}"


def stale(manifest, tool):
    """Whether a source changed after the build. Only Antigravity has copies of the skills."""
    if manifest.get("profile") and manifest.get("listing") not in (None, names(Path(manifest["profile"]))):
        return True
    for path, digest in {**manifest.get("sources", {}), **manifest.get("copies", {}).get(tool, {})}.items():
        try:
            if hashlib.sha256(Path(path).read_bytes()).hexdigest() != digest:
                return True
        except OSError:
            return True
    return False
