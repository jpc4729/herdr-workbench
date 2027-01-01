"""Go on from a saved session of a tool: fork it into a new one, which leaves it as it is, or continue it in another account.

A tool does this only for its own sessions, in the account that has them. For Claude Code, a copy of the transcript in
another account is enough.
"""

from .account import account
from .start import main_session, run_main
from .tools import TOOLS


def continue_session(key, owner, target):
    """In its own account, start.launch() resumes a session."""
    if owner == target:
        raise ValueError(f"The session is already in {owner}. Resume it there")
    if not are_claude(owner, target):
        raise ValueError(f"Only Claude Code can continue a session in another account. Fork it into {target}")
    from .transcripts import saved_here, transfer

    # Nothing goes to another account before all checks of the start.
    with main_session(target) as (chosen, args, env), account(owner) as found:
        transfer(found, chosen, saved_here(found, key))
        run_main(chosen, [*args, *TOOLS[chosen.tool].resume, key], env, key)


def fork(key, owner, target):
    if owner != target and not are_claude(owner, target):
        from .hand_over import hand_over

        return hand_over(key, owner, target)
    # Nothing goes to another account, and no tool makes a copy, before all checks of the start.
    with main_session(target) as (chosen, args, env), account(owner) as found:
        if owner != target:
            from .transcripts import has_other, newest, transfer

            path = newest(found, key)
            if has_other(chosen, found, path):
                raise ValueError(f"{target} has its own copy of this session. Fork that one, or start with a summary")
            transfer(found, chosen, path)
        run_main(chosen, args + fork_args(chosen, key), env)


def are_claude(*names):
    return all(name.startswith("claude-") for name in names)


def fork_args(chosen, key):
    if chosen.tool == "codex":
        return ["fork", key]
    if chosen.tool == "agy":
        from .agy_fork import copy_session

        return [*TOOLS["agy"].resume, copy_session(chosen, key)]
    return [*TOOLS[chosen.tool].resume, key, "--fork-session"]
