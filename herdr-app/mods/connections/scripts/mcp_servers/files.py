"""What only the servers need of the files of the tools: comments, and errors for the user."""

import json
import os
import re
import stat

from workbench.tool_files import LARGE, data, short, text


class Failed(Exception):
    """Its text is for the user, and `more` says what the panel can offer, because the panel reads no text."""

    def __init__(self, text, **more):
        super().__init__(text)
        self.more = more


# What a file with an odd shape can raise. It stops only its own account or file.
ODD = (AttributeError, KeyError, OSError, RecursionError, TypeError, ValueError)


def is_file(path):
    """None if a folder above it is closed. Python raises an error for that."""
    try:
        return stat.S_ISREG(os.stat(path).st_mode)
    except PermissionError:
        return None
    except (OSError, ValueError):
        return False


def jsonc(path):
    """The same for JSON with comments and with commas at the end, as Cursor and Wrangler allow."""
    # A comment or string that does not close goes to the end, so that the time stays linear.
    words = re.sub(r'("(?:\\.|[^"\\])*(?:"|\\?\Z))|//[^\n]*|/\*.*?(?:\*/|\Z)', lambda found: found[1] or "", text(path) or "", flags=re.DOTALL)
    try:
        found = json.loads(re.sub(r'("(?:\\.|[^"\\])*(?:"|\\?\Z))|,(?=\s*[}\]])', lambda found: found[1] or "", words, flags=re.DOTALL))
    except (ValueError, RecursionError):
        return None
    return found if isinstance(found, dict) else None


def no_read(path, name=""):
    """What to say of a file for which `data` gives None."""
    try:
        large = os.stat(path).st_size > LARGE
    except (OSError, ValueError):
        large = False
    return f"Workbench cannot read {name or short(path)}{', because it is larger than 4 MB.' if large else '. Check the text of the file and its permissions.'}"


def needed(path):
    """A JSON or TOML file without which there is no answer."""
    found = data(path)
    if found is None:
        raise Failed(no_read(path))
    return found


def cursor(path):
    found = data(path)
    return jsonc(path) if found is None else found


def strings(value):
    return [entry for entry in value if isinstance(entry, str)] if isinstance(value, list) else []
