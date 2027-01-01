"""A saved session of Claude Code or Codex as one text, for a reader that cannot ask for more. Nothing here writes."""

import subprocess

from workbench.account import account
from workbench.records import UUID
from workbench.tools import NAMES

from . import claude, codex
from .failure import Failure
from .turns import Turns, newest, one_line


class NoReply(Failure):
    """The session is new, so the window asks again after its first reply."""


READERS = {"claude": claude, "codex": codex}
LAST_CHARS = 80


def files(name, key, folder=""):
    """The module that reads the tool of this account, the files of the session and the last prompt of the user."""
    reader = READERS.get(name.partition("-")[0])
    try:
        if not reader or not UUID.fullmatch(key):
            raise ValueError
        with account(name) as chosen:
            home = chosen.config
    except (OSError, ValueError):
        raise Failure("This session is not in a connected Claude Code or Codex account.") from None
    found = reader.files(home, key, folder)
    replied, last = reader.state(found)
    if not replied:
        raise NoReply("This session has no reply to continue yet.")
    return reader, found, last


def context(name, key, folder=""):
    """The newest part. In Claude Code, the copy of this folder comes first if there is one."""
    turns = Turns(whole=False)
    try:
        reader, found, _ = files(name, key, folder)
        reader.read(found, turns)
    except (OSError, subprocess.SubprocessError):
        raise Failure("The transcript of this session cannot be read.") from None
    head = [f"Session: {key} in {NAMES[name.partition('-')[0]]}", *turns.about(),
            ("Not shown: thinking, injected context, the steps inside subagents and what the user went back from."
             " If the user went back and wrote nothing since, a Claude Code transcript does not say so."),
            "Long output, reports and pasted text are clipped, and edits show only the path. Common secret shapes are masked.", *turns.doubts()]
    return "\n".join(head) + "\n\n" + "\n\n".join(newest(turns.body))


def readable(name, key):
    """If a run can read this session, and else why. For the window, which shows the last prompt to tell two sessions apart."""
    try:
        last = one_line(files(name, key)[2])
    except Failure as failure:
        return {"readable": False, "new": isinstance(failure, NoReply), "reason": str(failure), "last": ""}
    except (OSError, subprocess.SubprocessError):
        return {"readable": False, "new": False, "reason": "The transcript of this session cannot be read.", "last": ""}
    return {"readable": True, "new": False, "reason": "", "last": last if len(last) <= LAST_CHARS else last[:LAST_CHARS].rstrip() + "…"}
