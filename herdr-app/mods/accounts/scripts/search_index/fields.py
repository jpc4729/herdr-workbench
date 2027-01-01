"""Values that a tool or the window wrote, which can each have a wrong type."""

import json
import re

from workbench.records import CONTROL

# The Unix time in milliseconds of a date in SQL.
MILLISECONDS = "CAST(round((julianday({}) - 2440587.5) * 86400000) AS INTEGER)"


def row(line):
    """One record of a log. A line that is not JSON, such as one still being written, has no fields."""
    try:
        return mapping(json.loads(line.decode()))
    except (ValueError, RecursionError):
        return {}


def mapping(value):
    return value if isinstance(value, dict) else {}


def field(data, key):
    """The text in a field, else an empty one."""
    value = mapping(data).get(key)
    return value if isinstance(value, str) and is_text(value) else ""


def number(value, default=None, least=0):
    return value if type(value) is int and least <= value < 1 << 63 else default


def is_text(value):
    # JSON can spell a surrogate, which no other program accepts. In a file name of Linux it is a byte that is no UTF-8.
    return value.isascii() or not re.search("[\ud800-\udfff]", value)


def is_path(text):
    return is_folder(text) and not {"", "."}.intersection(text.split("/")[1:])


def is_folder(text):
    """Whether a tool can have worked in this folder. It need not exist."""
    return (isinstance(text, str) and text.startswith("/") and not CONTROL.search(text)
            and ".." not in text.split("/"))


def decoded_folder(encoded):
    """A folder that a tool wrote with % codes, or an empty text."""
    from urllib.parse import unquote

    if re.search("%(?![a-fA-F0-9]{2})", encoded):
        return ""
    try:
        path = unquote(encoded, errors="strict")
    except UnicodeError:
        return ""
    return path if is_folder(path) else ""
