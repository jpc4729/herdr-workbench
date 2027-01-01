"""What is different for each tool."""

import os
import signal
from collections import namedtuple

from . import shell

# The folder in the account, the variable that names it to the tool, the arguments before the ID of a session
# to resume, and the editor variable that the tool reads first.
Tool = namedtuple("Tool", "folder variable resume editor")
TOOLS = {
    "claude": Tool(".claude", "CLAUDE_CONFIG_DIR", ["--resume"], "VISUAL"),
    "codex": Tool(".codex", "CODEX_HOME", ["resume"], "VISUAL"),
    "agy": Tool(".gemini", "GEMINI_HOME", ["--conversation"], "EDITOR"),
    "grok": Tool(".grok", "GROK_HOME", ["--resume"], "VISUAL"),
}
NAMES = {"claude": "Claude Code", "codex": "Codex", "agy": "Antigravity", "grok": "Grok"}


def find(tool, search):
    """A relative folder, such as node_modules/.bin, could give the login of an account to a program of the project."""
    for folder in search.split(os.pathsep):
        program = os.path.join(folder, tool)
        if os.path.isabs(folder) and os.path.isfile(program) and os.access(program, os.X_OK):
            return program
    raise ValueError(f"Install {tool} and put it on PATH before starting")


def become(tool, args, env):
    """The tool replaces this process and keeps its ID."""
    program = find(tool, env.get("PATH", ""))
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)  # Python ignores it, and the tool would inherit that.
    os.umask(shell.umask)
    os.execve(program, [tool, *args], env)
