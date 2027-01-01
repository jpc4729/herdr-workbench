"""Start a session of an account: a main session, a worker, or only the check that one can start."""

import os
from contextlib import contextmanager

from .account import account
from .environment import add_draft_editor, environment
from .root import state_folder
from .setup import add_setup, own_options, setup, with_settings
from .started import record_start
from .terminal import check_input
from .tools import TOOLS, become, find


def verify_login(chosen):
    """Only Antigravity can run with another login than that of its folder."""
    if chosen.tool == "agy":
        from .agy import verified_login

        verified_login(chosen)


@contextmanager
def main_session(name, check=False):
    """The account, the arguments and the environment. The account and the setup stay locked until the tool runs."""
    with account(name) as chosen:
        # Look on the user's own PATH, before the setup adds the bin folder of Workbench.
        find(chosen.tool, os.environ.get("PATH", ""))
        verify_login(chosen)
        env = environment(chosen, check)
        with setup(chosen.tool, check) as found:
            args = add_setup(env, chosen, found, check=check)
            add_draft_editor(env, chosen.tool)
            options = with_settings(own_options(chosen.home, found.options), found.settings)
            if chosen.tool == "codex":
                from .codex import session_args

                args += session_args(options)
            yield chosen, args + options, env


def check_start(name):
    """Start asks this before it makes a worktree. It writes nothing."""
    with main_session(name, check=True):
        state_folder("started", check=True)


def launch(name, resume=""):
    with main_session(name) as (chosen, args, env):
        if resume:
            args += [*TOOLS[chosen.tool].resume, resume]
        run_main(chosen, args, env, resume)


def run_main(chosen, args, env, key="", unasked=False):
    """Turn this process into the main session. `key` is the ID that it has, if known. Call it inside main_session().

    An `unasked` start is one that the user did not ask for now, so it must not take a line that they type.
    """
    record_start(chosen.name, "main")
    from .handoff import sweep_handoffs
    from .recovery import register

    sweep_handoffs()
    register(chosen.name, key, env)
    if unasked:
        check_input()  # again, because all before this can take seconds
    become(chosen.tool, args, env)


def launch_worker(name, args):
    """For the templates of Herdr Core. A worker can start one more from the same templates."""
    with account(name) as chosen:
        find(chosen.tool, os.environ.get("PATH", ""))
        verify_login(chosen)
        env = environment(chosen)
        if chosen.tool == "claude":
            env["HERD_WORKER"] = "1"
        with setup(chosen.tool) as found:
            args = add_setup(env, chosen, found, worker=True) + with_settings(args, found.settings)
            record_start(name, "worker")
            become(chosen.tool, args, env)
