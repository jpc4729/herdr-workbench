"""What a terminal of Herdr shows and runs, and the keys for it."""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from workbench.root import ROOT
from workbench.terminal import core_socket

from .failure import Failure

# The first line of an input box in shell mode, under its border. The tools do not give the "!" to an editor.
# Claude Code has a no-break space after it.
SHELL_MODE = re.compile(r"(?:.*│)? ?!\s")
EDITOR = os.path.realpath(Path(__file__).parents[1] / "workbench-editor")
# A session from before the editor was in this mod has the other path until it ends.
EDITORS = (EDITOR, os.path.realpath(ROOT / "bin/workbench-editor"))
OPEN_EDITOR = re.compile(r"\bsh -c .*workbench-draft-editor /", re.DOTALL)  # see workbench-editor


def run(*command, env=None):
    return subprocess.run(command, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          encoding="utf-8", errors="surrogateescape", timeout=10, check=True).stdout


def core(*args):
    """The output of a command to the core of Herdr, which has the terminals."""
    env, socket = dict(os.environ), core_socket()
    if socket:
        env["HC_SOCKET"] = socket
    try:
        return run("hc", *args, env=env)
    except (OSError, subprocess.SubprocessError):
        raise Failure("Sharpen could not reach the terminal.") from None


def gives_draft(pid, tool):
    """If this process has the editor of Workbench. Else its editor would open in front of the user."""
    variable = "EDITOR=" if tool == "agy" else "VISUAL="  # as add_draft_editor() of Accounts sets it
    try:
        if sys.platform == "darwin":
            gap, shown = " ", run("/bin/ps", "-E", "-ww", "-o", "command=", "-p", str(pid))
        else:
            gap, shown = "\0", os.fsdecode(Path(f"/proc/{pid}/environ").read_bytes())
    except (OSError, subprocess.SubprocessError):
        return False
    editors = [word.strip().removeprefix(variable) for word in shown.split(gap) if word.startswith(variable)]
    name = os.path.basename(EDITOR)
    if name in editors:
        # The value is only the name if the root has a space, and another root has the same name.
        # The output of ps has no quotes, so there the PATH ends before the next variable.
        paths = re.findall(r"(?:^|[ \0])PATH=([^\0]*?)(?= [A-Za-z_]\w*=|\0|\s*$)", shown)
        editors += [shutil.which(name, path=path) or "" for path in paths]
    # A folder of the root can be a link.
    return any(os.path.realpath(editor) in EDITORS for editor in editors)


def user_edits(pid):
    """If the user has the draft of this process open in an editor. Keys would go to that editor."""
    try:
        listed = run("ps", "-ax", "-ww", "-o", "pid=,ppid=,command=")
    except (OSError, subprocess.SubprocessError):
        raise Failure("Sharpen could not check the programs in this terminal.") from None
    found = [line.split(None, 2) for line in listed.splitlines()]
    parents = {row[0]: row[1] for row in found if len(row) == 3}
    for key in (row[0] for row in found if len(row) == 3 and OPEN_EDITOR.search(row[2])):
        seen = set()
        while key in parents and key not in seen:
            seen.add(key)
            key = parents[key]
            if key == str(pid):
                return True
    return False


def shell_mode(lines):
    """If the input box takes a command. It is the last box, but a line of the tool can follow it."""
    borders = [i for i, line in enumerate(lines) if "───" in line]
    return any(SHELL_MODE.match(line) for i in borders[-3:] for line in lines[i + 1:i + 2])
