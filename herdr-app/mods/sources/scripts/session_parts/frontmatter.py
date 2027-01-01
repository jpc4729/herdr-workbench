"""The lines between --- at the top of a skill, a role or a rule."""

import re


def head(words):
    """These lines, or all of the file if they do not end, or "" if there are none."""
    return words.partition("\n---")[0] if words.startswith("---\n") else ""


def value(lines, key):
    """A value on one or several lines, with its quotes."""
    found = re.search(rf"^{key}:[ \t]*(.*(?:\n[ \t]+.*)*)", lines, re.MULTILINE)
    return re.sub(r"^[>|][+-]?\s+", "", " ".join((found[1] if found else "").split()))
