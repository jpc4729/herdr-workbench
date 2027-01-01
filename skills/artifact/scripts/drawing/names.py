"""What a document and its diagrams can both use, and how a message names the rest."""

import re

COLORS = {"quiet", "green", "red", "yellow"}


def short(name):
    """A name for a message, without what could be private text."""
    return name if re.fullmatch(r"[A-Za-z][\w:-]{0,30}", name) else "?"
