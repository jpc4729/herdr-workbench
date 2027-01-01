"""The parts of a plan: what they wait for, and which can run at the same time."""

import re
from pathlib import Path


def places(part):
    """The folders and files of a part, with a pattern cut to its folder."""
    names = [name.strip(" `") for name in part["fields"].get("Files", "").split(",")]
    # `[` is part of a real folder name in some web frameworks.
    return [Path(re.split(r"[*?{]", name)[0].rpartition("/")[0] if re.search(r"[*?{]", name) else name) for name in names if name]


def share(one, two):
    a, b = places(one), places(two)
    # A part that names no file can change any file.
    return not a or not b or any(x == y or x in y.parents or y in x.parents for x in a for y in b)


def together(parts):
    chosen = []
    for part in parts:
        if not any(share(part, other) for other in chosen):
            chosen.append(part)
    return chosen


def names_of(parts):
    return ", ".join(part["id"] for part in parts)


def one_line(part, plan):
    waits = plan.waits(part)
    state = "done" if part["done"] else f"waits for {', '.join(waits)}" if waits else "ready"
    return f"- {part['id']} ({state}): {part['title']}"


def result(part):
    lines = part["lines"]
    start = next((i for i, line in enumerate(lines) if line.strip().startswith("Result:")), len(lines))
    return lines[start:] if part["done"] else []
