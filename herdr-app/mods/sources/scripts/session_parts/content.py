"""The skills, roles and rules of the setup, from this install and the profile."""

import json
import re

from workbench.tools import TOOLS

from .files import SOURCES
from .frontmatter import head, value
from .profile import text

ROLES = ("worker", "reviewer")
NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,63}")


def skills(profile):
    """Each skill by name, with its folder and origin. The profile wins."""
    found = {}
    own = [("profile", profile / name) for name in ("skills", "ui")] if profile else []
    for origin, folder in (("workbench", SOURCES / "skills"), *own):
        if not folder.is_dir():
            continue
        for path in sorted(folder.iterdir()):
            if path.is_symlink() and not path.exists():
                raise ValueError(f"the skill link {path} leads to no folder")
            if not (path / "SKILL.md").is_file():
                continue
            if not NAME.fullmatch(path.name):
                raise ValueError(f"the skill folder {path} needs a name with a-z, 0-9 and -")
            replaces = found.get(path.name, {}).get("origin")
            if replaces == "profile":
                raise ValueError(f"the skill {path.name} is in both skills and ui of {profile}")
            found[path.name] = {"folder": path.resolve(), "origin": origin, "replaces": replaces}
    for skill in found.values():
        skill.update(metadata(skill["folder"] / "SKILL.md"))
    return found


def metadata(path):
    words = text(path)
    lines = head(words)
    if not lines or lines == words:
        raise ValueError(f"{path} has no frontmatter")
    about = value(lines, "description")
    if about[:1] == '"' == about[-1:]:
        try:
            about = json.loads(about)
        except ValueError:
            raise ValueError(f"{path} has a description that is not valid") from None
    if not about:
        raise ValueError(f"{path} has no description")
    user_only = re.search(r"^disable-model-invocation:[ \t]*true[ \t]*$", lines, re.MULTILINE)
    return {"description": about, "user_only": bool(user_only)}


def roles(profile):
    """The description and the instructions of each role."""
    limits = [text(SOURCES / "roles/limits.md"), text(profile / "roles.md") if profile else ""]
    found = {}
    for role in ROLES:
        path = SOURCES / f"roles/{role}.md"
        description, separator, body = text(path).partition("\n---\n")
        if not separator:
            raise ValueError(f"{path} is missing or has no description")
        found[role] = " ".join(description.split()), "\n\n".join(filter(None, (body.strip(), *limits)))
    return found


def rule_files(profile):
    """Each file with rules: the kind, the path, the tools and the words. The flow of Workbench is always the first."""
    flow = SOURCES / "rules/flow.md"
    if not text(flow):
        raise ValueError(f"{flow} is missing or empty")
    files = [("flow", flow, tuple(TOOLS))]
    if profile:
        files += [("rules", profile / "rules.md", tuple(TOOLS)), *(("rules", profile / f"rules.{tool}.md", (tool,)) for tool in TOOLS)]
    return [(kind, path, tools, words) for kind, path, tools in files if (words := text(path))]
