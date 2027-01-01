"""Fake tools for the readers."""

import os
import shlex
import sys

PYTHON = [sys.executable, "-ISB"]


def starts(path, *command):
    """Make a program that starts this command, with the arguments of the program after it."""
    path.write_text(f'#!/bin/sh\nexec {shlex.join(map(str, command))} "$@"\n')
    path.chmod(0o700)


def gone(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False
