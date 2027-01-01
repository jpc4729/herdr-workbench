"""What a handoff uses of the Sharpen mod: its reader of transcripts, and its one run of a tool that only answers."""

import sys
from functools import cache
from types import SimpleNamespace

from .root import SCRIPTS

# scripts/pack-layout names the folder of a mod workbench-NAME.
FOLDER = SCRIPTS.parents[1] / SCRIPTS.parent.name.replace("accounts", "sharpen") / SCRIPTS.name


@cache
def sharpen():
    if not FOLDER.is_dir():
        raise ValueError("The Sharpen mod of Workbench is missing. Install Workbench again")
    sys.path.append(str(FOLDER))
    from sharpening import accounts, call, failure, session, tools, transcripts, turns

    return SimpleNamespace(Failure=failure.Failure, NAMES=tools.NAMES, call=call.call, context=session.context,
                           environment=accounts.environment, objects=transcripts.objects, turns=turns)


def reader():
    return sharpen().turns


def tool_name(account):
    return sharpen().NAMES[account.partition("-")[0]]


def masked(text):
    """The text without the common shapes of a password or a key."""
    return reader().masked(text)
