"""The command view."""

from pathlib import Path

from .failed_starts import replaced
from .failure import outcome
from .names import NAME
from .run_files import read_json
from .status import now_ms, worker
from .terminals import OWN_STOP, events_snapshot, released, task_name, turn_ended, turn_status


def shown_exit(terminal, terminals):
    """Whether a finished worker still matters: nobody stopped it, and no newer
    terminal has its task."""
    labels = terminal["labels"]
    return (
        not released(terminal)
        and terminal["reason"] != OWN_STOP
        and not any(
            other["created_ms"] > terminal["created_ms"]
            and other["labels"].get("herd") == labels["herd"]
            and task_name(other) == task_name(terminal)
            for other in terminals
        )
    )


def report_view(terminal, terminals, now):
    """What the coordinator has to do about a worker's report, its first line
    and the paths that the worker owns."""
    folder = Path(terminal["labels"]["herd"])
    logs = folder / "logs"
    if not folder.is_absolute() or folder.resolve() != folder or logs.is_symlink() or not logs.is_dir():
        raise ValueError(f"the run folder does not exist or is a link: {folder}")
    if replaced(terminal, logs, terminals):
        return None
    row = worker(terminal, folder, read_json(logs / "handled.json"), now, compare_work=False)
    needs = row["owes"]
    if not needs and row["needs_report"]:
        needs = "report"
    elif not needs and row["waiting"] and terminal["state"] == "live" and turn_ended(terminal):
        needs = "job"
    return {"needs": needs, "report": row["report"], "owns": row.get("owns", [])}


def view(args):
    """The workers of all coordinators, for the Workbench window.

    The app gives a mod no finished terminal and an old status time. This
    takes no lock and records no notice, so the coordinator misses nothing.
    """
    now = now_ms()
    terminals = events_snapshot()
    workers = {}
    for t in terminals:
        labels = t["labels"]
        if "herd" not in labels or not NAME.fullmatch(task_name(t) or ""):
            continue
        if t["state"] == "finished" and not shown_exit(t, terminals):
            continue
        row = {
            "parent": t["parent"],
            "labels": labels,
            "state": t["state"],
            "exit_code": t["exit_code"],
            "status": turn_status(t),
            "status_ms": t["status_ms"],
            "released": bool(released(t)),
        }
        # The user reads the terminal of a released worker, and no coordinator reads its report.
        if not row["released"]:
            try:
                found = report_view(t, terminals, now)
            # Python 3.9 gives a RuntimeError for a loop of links.
            except (OSError, RuntimeError, ValueError) as error:
                found = {"error": str(error)}
            if found is None:
                continue
            row.update(found)
        workers[t["address"]] = row
    return outcome("Nothing to do: only the Workbench window reads this.", "none", workers=workers), 0
