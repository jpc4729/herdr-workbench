"""A tool gets the umask and the variables of the terminal, and not those of the program that starts it."""

import json
import os
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import FOLDERS, SESSION, SIGNED_IN, Fixture
from signins import World

sys.path.append(str(Path(__file__).resolve().parents[5] / "herdr-app/mods/accounts/scripts"))
from workbench.shell import drop_shim

SHIM = "/usr/bin/python3"
ADDED = ("SDKROOT", "CPATH", "LIBRARY_PATH", "MANPATH")


def run(f, python, *args, **more):
    done = subprocess.run([python, "-ISB", f.script, *args], cwd=f.project, env={**f.env, **more}, stdin=subprocess.DEVNULL,
                          capture_output=True, text=True, timeout=60, check=False, umask=0o022)
    assert done.returncode == 0, (args, done.stderr)
    return done.stdout


def umasks(f):
    """What a tool makes in the user's repositories has the mode that it has without Workbench."""
    for tool in FOLDERS:
        (f.tools / tool).write_text(f'#!/bin/sh\nif [ "$1 $2" = "login --status" ]; then echo "{SIGNED_IN}"; exit 0; fi\numask\n')
        name = f"{tool}-default"
        f.add(name)
        for args in (("start", name), ("resume", name, SESSION), ("herd", name, "task"), ("mcp", name, "list")):
            found = run(f, sys.executable, *args)
            assert int(found, 8) == 0o022, (args, found)


def login(w):
    """The fake tool makes this file as it signs in."""
    os.umask(0o022)
    w.act("connect", "claude")
    os.umask(0o077)
    assert stat.S_IMODE((w.accounts / "claude-default/calls").stat().st_mode) == 0o644


def given(_):
    """What the SDK of the user gives stays, also if it is the one that the shim would take."""
    xcode, tools = "/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"
    for developer in (xcode, tools):
        program, sdk = f"{developer}/usr/bin/python3", f"{developer}/SDKs/MacOSX.sdk"
        man, include, lib = f"{sdk}/usr/share/man:{developer}/usr/share/man:", "/usr/local/include", "/usr/local/lib"
        by_shim = {"SDKROOT": sdk, "CPATH": include, "LIBRARY_PATH": lib, "MANPATH": man}
        for found, left in (
            (by_shim, {}),
            ({**by_shim, "MANPATH": man * 2}, {}),
            ({**by_shim, "CPATH": f"/my:{include}", "LIBRARY_PATH": f"/a:/b:{lib}", "MANPATH": f"{man}/my/man"},
             {"CPATH": "/my", "LIBRARY_PATH": "/a:/b", "MANPATH": "/my/man"}),
            ({"SDKROOT": sdk, "MANPATH": man}, {"SDKROOT": sdk}),
            ({"SDKROOT": sdk, "CPATH": "/my", "MANPATH": man}, {"SDKROOT": sdk, "CPATH": "/my"}),
            ({"SDKROOT": "/my.sdk", "CPATH": include, "LIBRARY_PATH": lib, "MANPATH": f"/my.sdk/usr/share/man:{man}"},
             {"SDKROOT": "/my.sdk", "CPATH": include, "LIBRARY_PATH": lib}),
            ({"SDKROOT": sdk, "MANPATH": "/my/man"}, {"SDKROOT": sdk, "MANPATH": "/my/man"}),
            ({"PATH": "/bin"}, {"PATH": "/bin"}),
        ):
            env = dict(found)
            drop_shim(env, program)
            assert env == left, (found, env)
    # A python3 that is no shim, as on Linux.
    for program in ("/usr/bin/python3", "/opt/homebrew/bin/python3", ""):
        env = dict(by_shim)
        drop_shim(env, program)
        assert env == by_shim, program


def shim(f):
    """/usr/bin/python3 of macOS adds four variables. Only their names go in a message."""
    f.add("claude-work")
    for own in ({}, {"CPATH": "/my/include", "LIBRARY_PATH": "/my/lib:/b", "MANPATH": "/my/man:"}):
        env = json.loads(run(f, SHIM, "start", "claude-work", **own))[3]
        wrong = [key for key in ADDED if env.get(key) != own.get(key)]
        assert not wrong, ("not as in the terminal", wrong)


if __name__ == "__main__":
    os.umask(0o077)
    failed = []
    for check in (umasks, login, given, *((shim,) if sys.platform == "darwin" else ())):
        with tempfile.TemporaryDirectory() as folder:
            try:
                check((World if check is login else Fixture)(Path(folder).resolve(), check is not login))
            except AssertionError as error:
                failed.append(f"{check.__name__}: {error}")
    sys.exit("\n".join(failed) or 0)
