"""One run of a CLI, with nothing left of it."""

import json
import os
import signal
import subprocess
import tempfile
import time
from uuid import UUID, uuid4

from workbench.records import private_dir
from workbench.root import ROOT
from workbench.tools import NAMES

from .accounts import environment, program
from .failure import Failure
from .tools import answer, command, reason
from .transcripts import objects


def work_folder():
    """Where a run keeps its files. A CLI gets an empty folder of its own in it."""
    private_dir(ROOT / "tmp", create=True)
    return ROOT / "tmp"


def call(tool, text, stopped, model="", effort="", profile="", private=False):
    """The reply. `stopped` gives the reason to end the run early, or "". `private` is for reason()."""
    session, base = str(uuid4()), work_folder()
    if tool == "agy":
        text = json.dumps({"event": "user", "message": {"content": text}}) + "\n"
    args = [*program(tool, profile), *command(tool, model, effort, session)]
    # Unnamed files hold the input and output, so the folder of the run stays empty.
    with tempfile.TemporaryDirectory(prefix="sharpen-", dir=base) as cwd, tempfile.TemporaryFile(dir=base) as source, \
            tempfile.TemporaryFile(dir=base) as output, tempfile.TemporaryFile(dir=base) as errors:
        source.write(text.encode("utf-8", "replace"))
        source.seek(0)
        why = ""
        process = subprocess.Popen(args, cwd=cwd, env=environment(), stdin=source, stdout=output, stderr=errors, start_new_session=True)
        try:
            while process.poll() is None and not (why := stopped()):
                time.sleep(0.1)
        finally:
            finish(process)
            output.seek(0)
            printed = output.read().decode(errors="replace")
            forget(tool, session, printed, cwd, profile)
        if why:
            raise Failure(why)
        errors.seek(0)
        try:
            reply, error = answer(tool, printed)
        except (KeyError, TypeError, AttributeError):
            raise Failure(f"{NAMES[tool]} gave a reply that Workbench cannot read.") from None
        if error or process.returncode or not reply.strip():
            raise Failure(reason(tool, error or errors.read().decode(errors="replace"), private))
        return reply


def finish(process):
    """End the CLI and its children. They are in a process group that only this run made."""
    for number in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(process.pid, number)
        except (ProcessLookupError, PermissionError):
            break  # Nothing is left in the group, or only a process that has ended.
        until = time.monotonic() + 3
        while process.poll() is None and time.monotonic() < until:
            time.sleep(0.05)
    process.wait()


def forget(tool, session, output, cwd, profile):
    """Delete the session that this run made, by its exact ID. With no exact ID, delete nothing."""
    if tool == "grok":
        args = ["sessions", "delete", session]
    elif tool == "agy" and (key := conversation(output)):
        args = ["conversations", "clean", "--yes", key]
    else:
        return
    try:
        subprocess.run([*program(tool, profile), *args], cwd=cwd, env=environment(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=20, check=False, start_new_session=True)  # Ctrl+C must not end it
    except (Failure, OSError, subprocess.SubprocessError):
        pass  # The result is worth more than the cleanup.


def conversation(output):
    """The only ID that Antigravity gave for its session, or None."""
    try:
        (key,) = {row.get("conversation_id") or (row.get("result") or {}).get("conversation_id")
                  for row in objects(output) if row.get("event") in ("init", "result")} - {None}
        return key if str(UUID(key)) == key else None
    except (ValueError, TypeError, AttributeError):
        return None
