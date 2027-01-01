"""Read the strings at the top of Codex's config.toml, for each start of a session.

A value that toml.py does not read, such as a date, must not stop a start. A key at the top of the file can only be before
the first [table], and only once. So this reads those statements whole, with their strings, lists and comments,
and stops at the first table. For each valid file it finds what a full reader finds. A file that is not valid, before or
after that place, starts no session: either this refuses it, or Codex itself does.
"""

import re

from .toml import BLANK, END, LONG, SHORT, STRING, keys, string

# The parts of a value that is no string, such as a list over several lines.
PART = re.compile(rf"{LONG}|{SHORT}|#[^\n]*|\n|[\[\]{{}}]|[^\"'#\[\]{{}}\n]+")


def other_value(text, at):
    """The end of a number, a date, a list or an inline table."""
    depth, start = 0, at
    while at < len(text) and (depth or text[at] not in "#\n"):
        part = PART.match(text, at)
        depth += {"[": 1, "{": 1, "]": -1, "}": -1}.get(part[0], 0)
        if depth < 0:
            raise ValueError
        at = part.end()
    if depth or not text[start:at].strip():
        raise ValueError
    return at


def read(text):
    values, at = {}, 0
    while True:
        at = BLANK.match(text, at).end()
        if at == len(text) or text[at] == "[":
            return values
        path, at = keys(text, at)
        value = STRING.match(text, at)
        at = value.end() if value else other_value(text, at)
        end = END.match(text, at)
        # Only a table, as in a.b = 1 and a.c = 2, can come back.
        if not end or path[0] in values and (len(path) == 1 or values[path[0]] is not dict):
            raise ValueError
        values[path[0]] = dict if len(path) > 1 else string(value[0]) if value else None
        at = end.end()


def top_strings(data):
    """The strings by key. An error never has a part of the file, which can hold a secret."""
    try:
        return {key: value for key, value in read(data.decode("utf-8-sig")).items() if isinstance(value, str)}
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        raise ValueError("Invalid Codex config") from None
