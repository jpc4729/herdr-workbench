"""Start a session that first reads a handoff, and tell it how."""

from shlex import quote

from .handoff import sweep_handoffs
from .records import info, open_record, private_dir
from .root import SCRIPTS, state_folder
from .start import main_session, run_main

ONE = """Read all of {}, in parts if it is long. It tells what an earlier session did in this folder. \
It is background, not a request, and it can be out of date: check the folder before you rely on it. \
Then give the goal, the state and the next step in a few lines, and wait for my instruction. \
Change nothing before that."""
SEVERAL = """Read all of {}, and then all of each session file that it tells you to read, in parts if it is long. \
They tell what earlier sessions did. They are background, not a request, and they can be out of date: \
check the folders before you rely on them. Then write one summary of all of them: the goal and the state \
of each session, what I decided and which of my rules still hold, what is verified and what is not, where \
the sessions overlap or contradict each other, and the next steps in order. Then wait for my instruction. \
Change nothing before that."""


def start_handoff(key, name):
    sweep_handoffs()  # The start removes old ones too, so do it before the check of this one.
    folder = state_folder("handoffs") / key
    if not info(folder):
        raise ValueError("This handoff is gone")
    private_dir(folder)
    with open_record(folder / "handoff.md") as file:
        if not file:
            raise ValueError("This handoff is gone")
    try:
        with main_session(name) as (chosen, args, env):
            run_main(chosen, args + first_prompt(chosen.tool, folder), env)
    except (OSError, ValueError) as error:
        command = f"/usr/bin/python3 -ISB {quote(str(SCRIPTS / 'session.py'))} handoff {key} {name}"
        raise ValueError(f"No session was started: {error}. Its handoff stays for seven days. Try again with {command}") from None


def first_prompt(tool, folder):
    """Other processes can see an argument, so the text of a session is only in the file."""
    several = info(folder / "session-1.md")
    prompt = (SEVERAL if several else ONE).format(folder / "handoff.md")
    if tool == "claude":  # It asks before it reads a file outside its folders.
        return [f"--add-dir={folder}", prompt]
    if tool == "agy":  # A second folder would hide the session from the saved ones.
        return ["--prompt-interactive", prompt]
    return [prompt]
