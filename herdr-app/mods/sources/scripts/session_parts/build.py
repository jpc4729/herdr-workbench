"""Build <root>/setup, the rules, skills and roles that each Workbench session loads.

The sources are the flow, skills and roles of this install and, if setup.json names one, the profile folder of the user.
~/.agents/skills, which several tools share, is not a source: Codex, Grok and Antigravity read it by themselves.
Claude Code does not, so its setup has a link to that folder.

A start checks the inputs of the last build. A change in Rules & skills starts a build at once.
"""

import hashlib
import shutil
import tempfile
from pathlib import Path

from workbench.records import locked, private_dir, read_json, record
from workbench.root import ROOT, make_root
from workbench.tools import TOOLS

from . import content, profile, templates
from .current import inputs
from .files import SETUP, SOURCES, write
from .starts import Parts, starts


def make(*change):
    """The setup, after a change such as "off", "skill", "artifact". It gives one line for the user."""
    make_root()  # the user can build it before the first account
    with locked(ROOT / ".setup-lock"):  # a start holds it too, until the tool runs
        choices = profile.choices()
        if change:
            if change[1] == "skill" and change[2] not in content.skills(profile.profile_folder(choices)):
                raise ValueError(f"no skill has the name {change[2]}")
            choices = profile.switch(choices, *change)
        items = replace(choices, bool(change))
    return summary(items)


def replace(choices, changed):
    """All or nothing: a mistake in a file leaves the last setup and the last choices."""
    clean()
    if SETUP.is_symlink() or SETUP.exists():
        check_setup(SETUP)
    folder = Path(tempfile.mkdtemp(prefix=".setup.", dir=ROOT))
    try:
        (folder / ".workbench-build").touch(mode=0o600)
        items = build(folder / "new", choices)
        if changed:
            write(folder / "setup.json", choices)
        # Sessions read the setup only when they start. Keep the gap short.
        if SETUP.exists():
            SETUP.rename(folder / "old")
        (folder / "new").rename(SETUP)
        if changed:
            (folder / "setup.json").replace(profile.CHOICES)
    finally:
        clean()
    return items


def check_setup(folder):
    private_dir(folder)
    manifest = read_json(folder / "manifest.json")
    if not (isinstance(manifest, dict) and isinstance(manifest.get("items"), list) and isinstance(manifest.get("sources"), dict)):
        raise ValueError(f"{folder} is not a setup that Workbench made")


def clean():
    """If a build stopped between the two renames, put the last setup back. Only our own folders can go."""
    for folder in ROOT.glob(".setup." + "?" * 8):
        if folder.is_symlink() or not folder.is_dir():
            continue
        old = folder / "old"
        if old.exists() and not SETUP.exists() and not SETUP.is_symlink():
            check_setup(old)
            old.rename(SETUP)
            if not any(folder.iterdir()):  # A build from before the marker.
                folder.rmdir()
                continue
        if record(folder / ".workbench-build", 1) == b"":
            private_dir(folder)
            shutil.rmtree(folder)


def build(new, choices):
    """Write the setup in this folder, and give what is in it for the panel."""
    own = profile.profile_folder(choices)
    models = profile.load(own / "roles.json") if own else {}
    options = profile.start_options(own)
    theme = profile.theme_choice(own)
    branches = profile.branch_rule(own)
    off = profile.switched_off(choices)
    skills = content.skills(own)
    # A name that no skill has any more must not stop the build.
    active = {name: skill for name, skill in skills.items() if name not in off.get("skills", [])}
    roles = content.roles(own)
    files = content.rule_files(own)
    rules = {tool: "\n\n".join(words for kind, _, tools, words in files if tool in tools and not off.get(kind)) for tool in TOOLS}

    if new is None:  # Check a start before it makes a worktree. Do not write anything.
        for tool in TOOLS:
            for role in roles:
                for key in ("model", "effort"):
                    profile.role_choice(models, tool, role, key)
        return options

    items = [item("skill", skill["folder"] / "SKILL.md", name=name, origin=skill["origin"], replaces=skill["replaces"], on=name in active)
             for name, skill in skills.items()]
    items += [item("role", SOURCES / f"roles/{role}.md", name=role) for role in roles]
    sources = [SOURCES / "roles/limits.md", *(SOURCES / f"roles/{role}.md" for role in roles)]
    for name, kind, tools in (("roles.md", "role", TOOLS), ("roles.json", "role", TOOLS), ("options.json", "options", options),
                              ("theme.json", "theme", ("claude", "codex", "grok")), ("branches.json", "branches", TOOLS)):
        if own and (own / name).is_file():
            sources.append(own / name)
            if tools:  # Track an empty options.json too, so the panel notices an edit.
                items.append(item(kind, own / name, origin="profile", tools=tools))
    for kind, path, tools, _ in files:
        sources.append(path)
        items.append(item(kind, path, origin="workbench" if kind == "flow" else "profile", tools=tools, on=not off.get(kind)))

    skill_files = [skill["folder"] / "SKILL.md" for skill in active.values()]
    for tool, start in starts(new, Parts(active, roles, rules, models, theme)).items():
        start["needs"].extend(map(str, skill_files))
        write(new / f"{tool}.json", {**start, "options": options.get(tool, [])})
    write(new / "models.json", {role: profile.role_choice(models, "codex", role, "model") for role in roles})
    if branches:
        write(new / "branches.json", branches)
    listing = profile.names(own) if own else []
    write(new / "manifest.json", {
        "profile": str(own) if own else None,
        "listing": listing,
        "items": items,
        "sources": {str(path): digest(path) for path in sources},
        "copies": {"agy": {str(path): digest(path) for path in skill_files}},
    })
    templates.install()
    write(new / "inputs.json", inputs(choices, own, listing, skills))
    return items


def item(kind, path, *, name=None, origin="workbench", tools=TOOLS, replaces=None, on=True):
    return {"kind": kind, "name": name or path.name, "origin": origin, "replaces": replaces, "tools": list(tools), "source": str(path), "on": on}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def summary(items):
    count = {kind: sum(item["kind"] == kind and item["on"] for item in items) for kind in ("flow", "rules", "skill")}
    parts = [f"{count['skill']} skills", "the worker and reviewer roles", *(["the flow"] if count["flow"] else []),
             *(["your rules"] if count["rules"] else [])]
    return f"Workbench sessions load {', '.join(parts[:-1])} and {parts[-1]}." + ("" if count["rules"] else " No profile gives rules.")
