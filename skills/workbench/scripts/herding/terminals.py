"""What hc says of the terminals, and the checks of it."""

import json
import os
import re
import subprocess as sp
import threading

from .failure import fail
from .hc import SnapshotError, hc_env
from .names import NAME

SNAPSHOT_SECONDS = 15
# The labels of a worker that the coordinator gave to the user.
RELEASE_LABELS = ("handoff", "keep")
REPORT_CLIP = 300
STOPPED = ("done", "idle")
# The turn also ended here, for example after an API error or at a usage limit.
ERROR = "error"
# herd.py ends a worker only with hc kill.
OWN_STOP = "killed"
# The fields of a terminal in `hc events` that herd.py reads, with their types.
# hc always gives them. A missing one must not read as no label, no turn or no
# age: that would pass the limit, let clean delete a live run or hide a stall.
NULL = type(None)
SNAPSHOT_FIELDS = {
    "address": str,
    "labels": dict,
    "state": str,
    "parent": (str, NULL),
    "turn": int,
    # `hc ls` gives the status as a string, and turn_status reads both forms.
    "status": (dict, str, NULL),
    "status_ms": (int, NULL),
    "created_ms": int,
    "exit_code": (int, NULL),
    "reason": (str, NULL),
}


def coordinator():
    address = os.environ.get("HC_TERMINAL_ID")
    if not address:
        fail("HC_TERMINAL_ID is not set: run this in an hc terminal")
    return address


def check_fields(terminal, fields, source):
    """Fail if hc gave a terminal without a field that herd.py reads."""
    for field in fields:
        value = terminal.get(field)
        # JSON booleans are not turns, times or exit codes, even though bool subclasses int.
        valid = field in terminal and not isinstance(value, bool) and isinstance(value, SNAPSHOT_FIELDS[field])
        # A label that is no string would hide a worker from each check of its run.
        if valid and field == "labels":
            valid = all(isinstance(label, str) for label in value.values())
        if field == "status" and isinstance(value, dict):
            valid = isinstance(value.get("state"), str) and isinstance(value.get("msg"), (str, NULL))
        if not valid:
            raise SnapshotError(
                f"a terminal in {source} has no valid `{field}`:"
                f" {terminal.get('address')}. herd.py cannot use this hc."
            )


def terminal_info(address):
    """One terminal from hc events, which takes no news from the caller."""
    for terminal in events_snapshot("--terminal", address):
        if terminal.get("address") == address:
            return terminal
    raise SnapshotError(f"hc events has no terminal {address}")


def released(terminal):
    """`handoff` or `keep` if the coordinator gave the worker to the user, else None.

    The user owns such a worker. It takes no slot, and status, wait, send, stop
    and resume skip it.
    """
    return next((label for label in RELEASE_LABELS if label in terminal["labels"]), None)


def attempt_of(terminal):
    label = terminal["labels"].get("attempt", "")
    if not re.fullmatch(r"[0-9]+", label):
        raise SnapshotError("invalid attempt label in hc events snapshot")
    return int(label)


def events_snapshot(*filters):
    """The terminals, live and finished, that pass hc's filters, with their labels.

    `hc events` prints one line with all terminals and then never ends. It
    takes no news from the coordinator, which `hc get` and `hc read` do.
    """
    command = ["hc", "events", "--json", *filters]
    stream = sp.Popen(command, env=hc_env(), stdout=sp.PIPE, stderr=sp.PIPE, text=True)
    timer = threading.Timer(SNAPSHOT_SECONDS, stream.kill)
    timer.start()
    try:
        line = stream.stdout.readline()
    finally:
        timer.cancel()
        stream.kill()
        errors = stream.communicate()[1]
    try:
        terminals = json.loads(line)["terminals"]
    except (ValueError, KeyError, TypeError):
        detail = (errors.strip() or line.strip())[:1000]
        raise SnapshotError(f"hc events gave no snapshot: {detail}")
    if not isinstance(terminals, list):
        raise SnapshotError("hc events snapshot has no terminal list")
    for t in terminals:
        if not isinstance(t, dict):
            raise SnapshotError("invalid terminal in hc events snapshot")
        check_fields(t, SNAPSHOT_FIELDS, "the hc events snapshot")
    return terminals


def snapshot(folder):
    """The caller's children in this run, live and finished.

    Another coordinator can use the same folder, so also check the parent.
    """
    parent = coordinator()
    label = f"herd={folder}"
    workers = []
    for t in events_snapshot("--label", label, "--children-of", parent):
        if t["labels"].get("herd") != str(folder) or t["parent"] != parent:
            continue
        if not NAME.fullmatch(task_name(t) or ""):
            raise SnapshotError("invalid worker name in hc events snapshot")
        workers.append(t)
    return workers


def task_name(terminal):
    return terminal["labels"].get("name")


def turn_status(terminal):
    """The worker's status, such as working, blocked, done or idle."""
    status = terminal.get("status")
    return status.get("state") if isinstance(status, dict) else status


def status_message(terminal):
    """What the program says about its status, such as the error, if it does."""
    status = terminal.get("status")
    message = status.get("msg") if isinstance(status, dict) else None
    return message[:REPORT_CLIP] if message else None


def turn_ended(terminal):
    """Whether the turn of a terminal, or of its row, ended."""
    status = turn_status(terminal)
    # Direct launches can be idle before the first turn starts.
    return status == ERROR or (status in STOPPED and bool(terminal.get("turn")))
