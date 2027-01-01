"""How many workers can be open at once."""

import shlex
from pathlib import Path

from .caller import check_main, wait_step
from .failed_starts import check_failed_starts
from .failure import fail, outcome
from .hc import SnapshotError
from .run_files import read_json
from .status import now_ms, worker
from .terminals import coordinator, events_snapshot, released, task_name, terminal_info, turn_status

SLOT_LIMIT = 3


def workbench_children(address):
    """Direct Workbench children across runs, live and finished."""
    return [
        child
        for child in events_snapshot("--children-of", address)
        if child["parent"] == address and "herd" in child["labels"]
    ]


def holds_slot(child):
    """Only a finished terminal or a worker of the user frees a slot."""
    return child.get("state") != "finished" and not released(child)


def slot_holders(children):
    """Each slot holder in any run, the reclaimable ones first."""
    now = now_ms()
    holders = []
    for child in children:
        folder = Path(child["labels"]["herd"])
        try:
            # A slot needs only `reclaimable`, so no owned folder is read.
            row = worker(
                child, folder, read_json(folder / "logs/handled.json"), now, compare_work=False
            )
            reclaimable = row["reclaimable"]
        except SnapshotError:
            # A bad hc record is an error of the command, not a busy worker.
            raise
        except (OSError, ValueError):
            reclaimable = False
        name = task_name(child)
        holder = {
            "name": name,
            "run": str(folder),
            "status": turn_status(child),
            "terminal": child.get("address"),
            "reclaimable": reclaimable,
        }
        if reclaimable:
            holder["next"] = f"herd.py stop --run {shlex.quote(str(folder))} {name}"
        holders.append(holder)
    return sorted(holders, key=lambda holder: not holder["reclaimable"])


def slots_next(free, holders, info):
    if free:
        return "Start a worker with herd.py start."
    reclaimable = [holder for holder in holders if holder["reclaimable"]]
    if reclaimable:
        return (
            f"Read the report of a reclaimable worker, then stop it with"
            f" {reclaimable[0]['next']}. Then start the next worker."
        )
    run = shlex.quote(holders[0]["run"])
    return (
        "Keep the task queued until a slot is free. Do not stop a worker that still"
        f" works. Do not use hc run. {wait_step(info, run)}"
    )


def check_start(info, folder, name, record, limited):
    address = info["address"]
    children = workbench_children(address)
    own = [
        t for t in children if t["labels"]["herd"] == str(folder) and task_name(t) == name
    ]
    # hc names are unique among live terminals, also a worker of the user.
    if any(t.get("state") != "finished" for t in own):
        fail(f"{name} is already active in this run")
    check_failed_starts(folder / "logs", name, own, record)
    if limited:
        check_limit(info, children)


def check_limit(info, children):
    live = [child for child in children if holds_slot(child)]
    if len(live) >= SLOT_LIMIT:
        holders = slot_holders(live)
        fail(
            f"{info['address']} reached its Workbench limit of {SLOT_LIMIT} across all runs."
            " This is not a failed start.",
            slots_next(0, holders, info),
            code="workbench_limit",
            holders=holders,
        )


def slots(args):
    """Used and free slots of the caller across all runs. Takes no lock."""
    address = coordinator()
    caller = terminal_info(address)
    if caller.get("state") != "live":
        fail(f"not a live coordinator: {address}")
    check_main(caller)
    live = [child for child in workbench_children(address) if holds_slot(child)]
    holders = slot_holders(live)
    free = max(0, SLOT_LIMIT - len(live))
    result = outcome(
        slots_next(free, holders, caller),
        "none",
        limit=SLOT_LIMIT,
        used=len(live),
        free=free,
        holders=holders,
    )
    return result, 0
