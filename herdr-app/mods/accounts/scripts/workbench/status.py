"""What Workbench knows of an account without asking its tool: its state, who used it and how many sessions it has."""

from . import claude
from .history import transcript_count
from .ask import limits_env
from .records import CONTROL, info, record
from .saved_usage import saved_account

ANSWERS = ("keep", "delete")


def state(home):
    """The status, and the answer about the history of a removal that did not finish.

    .removing has that answer and the email, each on its line. .removed is an account that is logged out and keeps its
    history, with the email on its second line.
    """
    removing = record(home / ".removing")
    if removing is not None:
        answer = removing.decode().partition("\n")[0]
        if answer not in ANSWERS:
            raise ValueError(f"Invalid record {home / '.removing'}")
        return "removing", answer
    ready = info(home / ".ready")
    if info(home / ".pending") and not ready:
        return "pending", None
    if record(home / ".removed") is not None:
        return "removed", None
    return "ready" if ready else "pending", None


def email(found):
    """Of the login now, else what a removal kept, because a logout can delete it. Empty if nobody knows."""
    for read, place in ((current_email, found), (kept_email, found.home / ".removing"), (kept_email, found.home / ".removed")):
        try:
            text = CONTROL.sub("", read(place)).strip()
        except (OSError, ValueError, LookupError, TypeError, RecursionError, OverflowError):
            continue
        if text:
            return text
    return ""


def current_email(found):
    if found.tool == "claude":
        return claude.login(claude.state(found))["emailAddress"]
    return saved_account(found.tool, limits_env(found, check=True))["account"]


def kept_email(marker):
    return (record(marker) or b"").decode().split("\n")[1]


def sessions(found):
    return transcript_count(found.tool, found.config)
