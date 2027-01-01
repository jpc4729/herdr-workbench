"""Start a session again in its terminal after Herdr Core lost that terminal, such as at a restart of the Mac.

Only the Core knows if a program ended by itself or was lost. So each start leaves a command with it, which it runs after
a loss: session.py restore ACCOUNT PROCESS. Which session the process had then is the label of the terminal. Spaces keeps
the ID in it right, because a tool can change its session without a new process.
"""

import json
import os
from contextlib import suppress

from .records import reason
from .root import SCRIPTS
from .terminal import check_input, kept_terminal, name_session, other_sessions, run_after_loss, session_of
from .tools import TOOLS

PYTHON = "/usr/bin/python3"  # sys.executable can move with an update of the developer tools.
GO_ON = "If the session is saved, resume it with “Resume a session…” in the menu of its repository or folder"


def register(name, key, env):
    """This process becomes the tool next. Where its session cannot come back, it only starts."""
    with suppress(OSError, ValueError, LookupError):
        if kept_terminal():
            name_session(name, key)
            run_after_loss([*command(), "restore", name, str(os.getpid())])
            # A tool can leave a command of its own instead, but that one would not know the account.
            del env["OSC7577_TOKEN"]


def command():
    """session.py, under foreground.zsh if this start is."""
    if os.environ.get("WORKBENCH_FOREGROUND") == str(os.getppid()):
        return ["/bin/zsh", "-dfim", str(SCRIPTS / "foreground.zsh"), PYTHON]
    return [PYTHON, "-ISB", str(SCRIPTS / "session.py")]


def restore(name, process):
    """What the Core runs. Each refusal says why, and how to go on."""
    from .start import main_session, run_main

    try:
        with main_session(name) as (chosen, args, env):
            key = lost_session(name, process)
            env["PWD"] = go_to_folder(f"{name}:{key}")
            check_input()
            run_main(chosen, [*args, *TOOLS[chosen.tool].resume, key], env, key, unasked=True)
    except (OSError, ValueError, LookupError) as error:
        raise ValueError(f"The session that ran here did not come back. {reason(error)}. {GO_ON}") from None


def lost_session(name, process):
    row = kept_terminal()
    found = session_of(row) if row else None
    if not found or found.group(1, 3) != (name, process) or not found[2]:
        raise ValueError("Workbench cannot tell which one it was. A new one has an ID only after its first message")
    if any(other.group(1, 2) == found.group(1, 2) for other in other_sessions()):
        raise ValueError("Another terminal had it too")
    return found[2]


def go_to_folder(key):
    """Enter the folder of a saved session that no program has open."""
    ended = {"op": "ended", "keys": [key], "lost": True}
    rows = search(ended).get("rows")
    if not rows:  # The index can be older than the session.
        search({"op": "refresh", "stage": "main"})
        rows = search(ended).get("rows")
    if not rows:
        raise ValueError("Another program has it open, or Workbench cannot read it")
    folder = rows[0]["cwd"]
    if not os.path.isdir(folder) or os.path.realpath(folder) != folder:
        raise ValueError(f"Its folder {folder} is gone. Make it again first")
    os.chdir(folder)
    return folder


def search(request):
    """Ask search.py as the mods do."""
    import subprocess

    done = subprocess.run([PYTHON, "-ISB", str(SCRIPTS / "search.py"), json.dumps(request)],
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, check=False)
    return json.loads(done.stdout)
