"""The files of the saved sessions. Only a regular file of the user counts, with no link on the way to it."""

import json
from contextlib import suppress
from pathlib import Path

from search_index.files import Inventory, open_folder
from workbench.root import ROOT

BAD_SHAPE = (AttributeError, KeyError, TypeError)


def saved(home, depth, *folders):
    """Each transcript in these folders of a tool, and what the system says of it."""
    found = Inventory()
    with open_folder(str(home)) as parent:
        for folder in folders:
            found.tree(parent, str(home), folder, depth, (".jsonl", ".jsonl.zst"))
    for path in map(Path, found.marks):
        with suppress(FileNotFoundError):  # deleted during the scan
            yield path, path.lstat()


def display(path):
    return str(path).replace(f"{ROOT}/", "<root>/", 1)


def objects(text):
    """The JSON objects of a text with one on each line. The other lines are notices, or a write that is not complete."""
    for line in text.split("\n"):  # splitlines() also cuts at U+2028, which JSON allows in a string
        if (row := record(line)) is not None:
            yield row


def record(line):
    try:
        row = json.loads(line)
    except ValueError:
        return None
    return row if isinstance(row, dict) else None


def text_of(content):
    """The text of a string or of a list of content blocks."""
    if isinstance(content, str):
        return content
    parts = []
    for block in content if isinstance(content, list) else ():
        if isinstance(block, dict):
            text = block.get("text")
            if isinstance(text, str) and text:
                parts.append(text)
            elif block.get("type") == "image":
                parts.append("[image]")
    return "\n".join(parts)
