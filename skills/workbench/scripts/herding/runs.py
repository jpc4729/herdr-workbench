"""The command runs."""

import shlex
from pathlib import Path

from .failure import outcome
from .names import RUN_NAME, RUN_ROOTS
from .run_files import has_ledger, holds
from .slots import holds_slot
from .status import age_s, now_ms
from .terminals import coordinator, events_snapshot, released, task_name, turn_status


def run_row(run, children):
    logs = Path(run) / "logs"
    workers = [
        {
            "name": task_name(child),
            "terminal": child.get("address"),
            "state": child.get("state"),
            "status": turn_status(child),
            "released": released(child),
        }
        for child in children
    ]
    return {
        "run": run,
        "folder_exists": logs.is_dir(),
        "ledger": has_ledger(Path(run)),
        "live": sum(holds_slot(child) for child in children),
        "workers": workers,
    }


def idle_folders(terminals, now):
    """The scratch run folders that no live worker of any coordinator uses.

    A stop removes its workers from hc, and a session can end before its
    cleanup. Then only the folder shows that a run was not cleaned.
    """
    used = [
        t["labels"]["herd"]
        for t in terminals
        if t["state"] != "finished" and "herd" in t["labels"]
    ]
    rows = []
    for given in sorted(RUN_ROOTS[0].glob("*/*/herd-*")):
        logs = given / "logs"
        if given.is_symlink() or not RUN_NAME.fullmatch(given.name) or not logs.is_dir():
            continue
        folder = given.resolve()
        if any(holds(folder, run) for run in used):
            continue
        ledger = has_ledger(folder)
        next_step = "herd.py clean requires the run's own logs/run.md. Tell the user the folder."
        if ledger:
            next_step = f"herd.py clean --run {shlex.quote(str(given))}"
        try:
            age = age_s(int(logs.stat().st_mtime * 1000), now)
        except OSError:
            age = None
        rows.append({"run": str(given), "ledger": ledger, "age_s": age, "next": next_step})
    return rows


def runs(args):
    """The runs of the caller's Workbench children that hc still shows, live
    and finished, and the run folders that no live worker uses. Takes no lock
    and changes nothing."""
    address = coordinator()
    terminals = events_snapshot()
    found = {}
    for child in terminals:
        run = child["labels"].get("herd")
        if child["parent"] == address and run is not None:
            found.setdefault(run, []).append(child)
    rows = [run_row(run, children) for run, children in sorted(found.items())]
    next_step = (
        "Run herd.py status --run <run> for each run with a live worker. Before"
        " you restart the task of a finished worker, read the git diff of its"
        " owned files. Clean a run without a live worker with herd.py clean."
        " Each folder in `idle_folders` has no live worker of any coordinator,"
        " but another session can still read its reports. Run its `next` step"
        " only for a run of this session, or when the user tells you to."
    )
    return outcome(next_step, "none", runs=rows, idle_folders=idle_folders(terminals, now_ms())), 0
