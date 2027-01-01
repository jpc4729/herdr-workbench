"""What the terminal of the user gave this program: its umask and its variables. Each tool gets them back."""

import os
import sys

umask = 0o077  # until enter() reads that of the terminal


def enter():
    """Call this first in a program that starts tools. From here each new file is private."""
    global umask
    umask = os.umask(0o077)
    drop_shim(os.environ, sys.executable)


def drop_shim(env, program):
    """Take out what /usr/bin/python3 of macOS adds for its SDK, which changes the compilers and man pages of a tool.

    It puts its folders before the MANPATH of the user. It adds the others, each at the end, only if the user has no SDK.
    """
    developer, found, _ = program.partition("/usr/bin/python3")
    pages, sdk = env.get("MANPATH", "").split(":"), env.get("SDKROOT", "")
    shim = (f"{developer}/", f"{sdk or developer}/")
    if not (developer and found and pages[0].startswith(shim)):
        return
    while pages and pages[0].startswith(shim):
        pages.pop(0)
    put(env, "MANPATH", pages)
    paths = {key: env.get(key, "").split(":") for key in ("CPATH", "LIBRARY_PATH")}
    if sdk.startswith(shim[0]) and paths["CPATH"][-1] == "/usr/local/include" and paths["LIBRARY_PATH"][-1] == "/usr/local/lib":
        del env["SDKROOT"]
        for key, folders in paths.items():
            put(env, key, folders[:-1])


def put(env, key, folders):
    env[key] = ":".join(folders)
    if not env[key]:
        del env[key]
