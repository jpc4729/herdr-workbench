"""The starts of a task that failed, which stop the next one."""

from .failure import fail
from .run_files import FAILED_STARTS, Round, first_line, read_json, write_json
from .terminals import OWN_STOP, attempt_of, released, task_name

FAILED_START_LIMIT = 2
# hc or the host ended these terminals. The worker did not fail.
OUTSIDE_STOPS = ("server_stop", "stopped_by_restart", "host_shutdown")


def wrote_report(logs, terminal):
    """Whether the worker wrote a report in any round of its attempt."""
    current = Round.current(logs, terminal)
    return any(current.report(number).is_file() for number in range(1, current.number + 1))


def replaced(terminal, logs, terminals):
    """hc may retain the finished terminal after a successful or uncertain resume."""
    if terminal.get("state") != "finished":
        return False
    claim = logs / f"{task_name(terminal)}.a{attempt_of(terminal)}.resume"
    state = first_line(claim)
    if state == f"resumed from {terminal['address']}":
        return True
    # A lost hc reply is not evidence of a replacement. The snapshot can confirm one.
    return state == f"claimed from {terminal['address']}" and any(
        other["address"] != terminal["address"]
        and task_name(other) == task_name(terminal)
        and attempt_of(other) == attempt_of(terminal)
        for other in terminals
    )


def start_failed(terminal, logs, terminals):
    """Whether a worker's attempt ended before it wrote any report.

    A report, also Blocked or Waiting, is a result that the worker gives
    itself. A stop by herd.py, hc or the host is not a failure of the worker.
    A handoff or kept worker belongs to the user, who can end it at any time.
    """
    return (
        terminal.get("state") == "finished"
        and terminal.get("reason") not in (OWN_STOP, *OUTSIDE_STOPS)
        and not released(terminal)
        and not replaced(terminal, logs, terminals)
        and not wrote_report(logs, terminal)
    )


def failed_starts(path, name):
    """The ledger for the run and this task's failures by attempt."""
    data = read_json(path)
    entry = data.setdefault(name, {})
    if isinstance(entry, dict):
        return data, entry
    raise ValueError(f"invalid failed starts file: {path}")


def record_failed_start(logs, name, kind, key):
    """Record the failed start of an attempt once."""
    path = logs / FAILED_STARTS
    data, entry = failed_starts(path, name)
    if key not in entry:
        entry[key] = kind
        write_json(path, data)


def exit_failures(logs, terminals):
    """Yield the task, attempt key and failure for each failed start."""
    for terminal in terminals:
        if start_failed(terminal, logs, terminals):
            yield task_name(terminal), f"a{attempt_of(terminal)}", "exited_without_report"


def check_failed_starts(logs, name, terminals, record):
    """Refuse a task after two failed starts in this run, also after a restart."""
    found = {key: kind for _, key, kind in exit_failures(logs, terminals)}
    path = logs / FAILED_STARTS
    data, prior = failed_starts(path, name)
    if record and found.keys() - prior.keys():
        for key, kind in found.items():
            prior.setdefault(key, kind)
        write_json(path, data)
    failures = {**prior, **found}
    if len(failures) < FAILED_START_LIMIT:
        return
    kinds = ", ".join(sorted(set(failures.values())))
    fail(
        f"{name} failed to start {len(failures)} times in this run: {kinds}",
        f"Tell the user the reason. Do not start {name} again.",
        code="failed_starts",
        failed_starts=failures,
    )
