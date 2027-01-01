"""What a request of the mod can hold. The history gets no more than this of a session, a repo or a terminal."""

import re

from workbench.tools import NAMES

from .failure import Failure
from .history import ID
from .tools import SLUG

PROMPT_CHARACTERS = 50_000
TOOL = re.compile("|".join(NAMES))
LINE = re.compile(r"[^\x00-\x1f]{1,200}")
FOLDER = re.compile(r"/[^\x00-\x1f]{1,1000}")
CHOICE = {"tool": TOOL, "model": SLUG, "effort": re.compile("[a-z]{0,20}"), "name": re.compile(r"(?s).{1,200}")}
# `path` is the common Git folder, the same in each worktree. `root` is the checkout.
PARTS = {
    "session": {"profile": re.compile(r"(claude|codex)-[a-z0-9][a-z0-9_-]{0,31}"),
                "id": re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"), "name": LINE},
    "repo": {"path": FOLDER, "root": FOLDER, "name": LINE},
}
DRAFT = {"terminal": re.compile(r"t[a-z0-9]{1,20}"), "tool": TOOL}


def fits(value, shapes):
    return isinstance(value, dict) and set(value) == set(shapes) and all(
        isinstance(value[name], str) and shape.fullmatch(value[name]) for name, shape in shapes.items())


def kept(entry):
    """The fields that stay in the history."""
    found = {name: entry.get(name) for name in ("id", "at", "prompt", *CHOICE, *PARTS, "thread")}
    for name, shapes in PARTS.items():
        if isinstance(found[name], dict):
            found[name] = {key: found[name].get(key) for key in shapes}
    return found


def check(entry):
    right = {name: fits({name: entry[name]}, {name: shape}) for name, shape in CHOICE.items()}
    right["prompt"] = 0 < len(entry["prompt"].strip()) <= PROMPT_CHARACTERS
    right.update({name: entry[name] is None or fits(entry[name], shapes) for name, shapes in PARTS.items()})
    right["thread"] = entry["thread"] is None or fits({"thread": entry["thread"]}, {"thread": ID})
    for name, fine in right.items():
        if not fine:
            raise Failure(f"The request has no valid {name}.")


def check_draft(draft):
    pid = draft.get("pid") if isinstance(draft, dict) else None
    if type(pid) is not int or pid < 2 or not fits({name: value for name, value in draft.items() if name != "pid"}, DRAFT):
        raise Failure("The request has no valid draft.")
