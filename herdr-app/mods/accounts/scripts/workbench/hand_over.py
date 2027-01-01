"""Start a session in any tool and account that reads what earlier ones said. They stay as they are."""

import os
import sys

from .account import account
from .handoff import save_handoff
from .handoff_start import start_handoff
from .handoff_text import Source, git_facts, one_session, origin, several_sessions
from .questions import accepts
from .session_text import read_session
from .start import check_start


def hand_over(key, owner, target, summary=False):
    """The new session gets the newest part of the transcript, or a summary that the account of the session writes."""
    check_accounts([owner], target)
    folder = os.getcwd()
    print("Reading the session…", flush=True)
    source = Source(key, owner, folder, read_session(owner, key, folder))
    facts = git_facts(folder)
    text = written_summary(source, facts) if summary else ""
    start_handoff(save_handoff(one_session(source, facts, text)), target)


def combine(target, asked):
    """`asked` has the key, the account and the folder of each session."""
    check_accounts([owner for _, owner, _ in asked], target)
    print(f"Reading {len(asked)} session{'' if len(asked) == 1 else 's'}…", flush=True)
    sources = []
    for source in (Source(*row, "") for row in asked):
        try:
            sources.append(source._replace(text=read_session(source.account, source.key, source.folder)))
        except ValueError as error:
            go_on_without(f"{origin(source)}: {error}", "Go on without this session?")
    if not sources:
        raise ValueError("No session was started: none of the sessions can be read")
    start_handoff(save_handoff(several_sessions(sources)), target)


def check_accounts(owners, target):
    for owner in owners:
        with account(owner):
            pass
    check_start(target)  # A summary uses quota, so first be sure that its reader can start.


def written_summary(source, facts):
    from .summary import summarize

    print(f"{source.account} writes the summary. This uses its quota and can take some minutes. Ctrl+C stops it.", flush=True)
    try:
        return summarize(source.account, source.text, facts)
    except ValueError as error:
        go_on_without(error, "Start with the transcript instead?")
    return ""


def go_on_without(reason, question):
    print(f"{reason}.", file=sys.stderr, flush=True)
    if not accepts(question):
        sys.exit("workbench: No session was started.")
