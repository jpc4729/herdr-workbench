"""What the user chose: <root>/setup.json, and the files of the profile folder that it names.

rules.md            rules for each tool
rules.<tool>.md     more rules for claude, codex, agy or grok
roles.md            more limits for the worker and the reviewer
roles.json          {"claude": {"worker": {"model": "…", "effort": "…"}}, "codex": {…}}
options.json        {"claude": ["--permission-mode", "auto"]}, start options for each tool
theme.json          {"theme": "dark-2026"}, the colors of Claude Code, Codex and Grok. Sources has the themes.
branches.json       {"pattern": "…", "help": "…"}, the names that a new branch can have
skills/<name>/      more skills. One with the name of an installed skill replaces it.
ui/<name>/          the same, for skills about interfaces. A name can be in only one of the two.

setup.json can also turn things off: {"off": {"skills": ["artifact"], "flow": true, "rules": true}}.
The settings in accounts/<tool>/ are only for a new account, and template.py of the Accounts mod copies them.
"""

import json
import os
import re
from pathlib import Path

from workbench.records import read_json
from workbench.root import ROOT
from workbench.tools import TOOLS

from .files import SOURCES

CHOICES = ROOT / "setup.json"
CHOICE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/\[\]-]*")
COUNTED = ("rules*.md", "roles.*", "options.json", "theme.json", "branches.json", "skills/*/SKILL.md", "ui/*/SKILL.md")


def text(path):
    try:
        return path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    except UnicodeDecodeError:
        raise ValueError(f"{path} is not UTF-8 text") from None


def load(path):
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, RecursionError):
        raise ValueError(f"{path} is not JSON") from None
    if not isinstance(data, dict):
        raise ValueError(f"{path} must hold a JSON object")
    return data


def choices():
    settings = read_json(CHOICES, {})
    if not isinstance(settings, dict):
        raise ValueError("setup.json must hold a JSON object")
    return settings


def profile_folder(choices):
    folder = choices.get("profile")
    if folder is None:
        return None
    if not isinstance(folder, str) or not os.path.isabs(folder) or not Path(folder).is_dir():
        raise ValueError(f"the profile folder {folder} in {CHOICES} does not exist")
    return Path(folder)


def names(profile):
    """The files that count in a profile, to see later that one is new or gone."""
    return sorted(str(path.relative_to(profile)) for pattern in COUNTED for path in profile.glob(pattern))


def switched_off(choices):
    off = choices.get("off") or {}
    if not isinstance(off, dict) or not isinstance(off.get("skills", []), list):
        raise ValueError(f"off in {CHOICES} is not valid")
    return off


def switch(choices, state, kind, name=None):
    """The choices with one skill, the flow or the rules on or off."""
    off = choices.get("off")
    off = dict(off) if isinstance(off, dict) else {}
    if kind != "skill":
        off[kind] = state == "off"
    else:
        skills = off.get("skills", [])
        skills = [known for known in skills if known != name] if isinstance(skills, list) else []
        off["skills"] = sorted([*skills, name]) if state == "off" else skills
    return {**choices, "off": {key: value for key, value in off.items() if value}}


def start_options(profile):
    """The options that each account of a tool gets at a start, unless it has its own."""
    found = load(profile / "options.json") if profile else {}
    for tool, options in found.items():
        if tool not in TOOLS or not isinstance(options, list) or not all(
                isinstance(option, str) and option and option.isprintable() for option in options):
            raise ValueError(f"{profile}/options.json takes a list of options for {', '.join(TOOLS)}")
    return found


def theme_choice(profile):
    """The theme that the profile chooses for each session, or None. Then each tool keeps its own."""
    path = profile and profile / "theme.json"
    if not path or not path.is_file():
        return None
    known = sorted(theme.stem for theme in (SOURCES / "themes/claude").glob("*.json"))
    found = load(path)
    if set(found) != {"theme"} or found["theme"] not in known:
        raise ValueError(f"{path} takes a theme, which is one of {', '.join(known)}")
    return found["theme"]


def branch_rule(profile):
    """The rule for the name of a new branch. The dialogs of the app test the pattern, which JavaScript reads."""
    path = profile and profile / "branches.json"
    if not path or not os.path.lexists(path):
        return None
    found = {} if path.is_dir() else load(path)  # a folder and a link that leads nowhere are mistakes, not a free choice
    if set(found) != {"pattern", "help"} or not all(
            isinstance(value, str) and value.strip() and value.isprintable() and len(value) <= 500 for value in found.values()):
        raise ValueError(f"{path} takes a pattern and a help text, each on one line of at most 500 characters")
    return found


def role_choice(options, tool, role, key):
    """The model or effort of a role in roles.json, from its own entry or that of the tool."""
    entry = options.get(tool) or {}
    if not isinstance(entry, dict):
        raise ValueError(f"{tool} in roles.json must hold an object")
    own = entry.get(role) or {}
    value = own.get(key, entry.get(key)) if isinstance(own, dict) else None
    if value is not None and not (isinstance(value, str) and CHOICE.fullmatch(value)):
        raise ValueError(f"the {key} of the {tool} {role} in roles.json is not valid")
    return value
