"""Run a program with the umask of the user, and with a limit of time."""

import os
import signal
import subprocess

from workbench import shell


def start(argv, folder, **options):
    """In a group of its own, which `end` stops."""
    return subprocess.Popen(argv, cwd=folder, stdout=subprocess.PIPE, text=True, start_new_session=True, umask=shell.umask, **options)


def end(process):
    """Stop a program with all that it started, such as the servers of a check."""
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except OSError:  # all have ended
        pass


def run(argv, folder=None, *, timeout):
    """The finished program. `own` says why it did not run to its end."""

    def result(code, said="", wrong="", own=""):
        done = subprocess.CompletedProcess(argv, code, said, wrong)
        done.own = own
        return done

    try:
        process = start(argv, folder, stdin=subprocess.DEVNULL, stderr=subprocess.PIPE, errors="replace")
    except (OSError, ValueError):  # ValueError: an argument that no program can take
        return result(127, own="does not run here")
    try:
        said = process.communicate(timeout=timeout)
        return result(process.returncode, *said)
    except subprocess.TimeoutExpired:
        ended = process.poll()
        end(process)
        try:
            said = process.communicate(timeout=5)
        except subprocess.TimeoutExpired as late:
            said = ((late.stdout or b"").decode(errors="replace"), "")
        # A server that the program left behind can hold its output, although it finished.
        return result(ended, *said) if ended is not None else result(124, own=f"did not answer in {timeout} seconds")
