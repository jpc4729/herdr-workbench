"""The command stop."""

import time

from .failed_starts import exit_failures, record_failed_start
from .failure import fail, outcome
from .hc import HcTimeout, hc, said, seconds, terminal_lock
from .reports import review_excerpt
from .run_files import Round, run_folder
from .terminals import attempt_of, released, snapshot, task_name, turn_ended, turn_status

# A worker sends its report shortly before its turn ends, so a stop gives an
# open turn this long. Tests set HERD_TURN_END_SECONDS.
TURN_END_SECONDS = 10
TURN_END_POLL = 0.5


def stop_one(terminal):
    address = terminal["address"]
    result = {"name": task_name(terminal), "terminal": address, "removed": True}
    # A failed kill shows in the rm, which removes only a finished terminal.
    try:
        if terminal.get("state") == "live":
            hc("kill", address, "--json")
        removed = hc("rm", address, "--json")
    except HcTimeout as error:
        return {**result, "removed": False, "error": str(error)}
    if removed.returncode != 0:
        result.update(removed=False, error=said(removed))
    return result


def skip_reason(terminal):
    """Why a stop leaves a worker: the user owns it, or None.

    A finished handoff or kept terminal has nothing left for the user, so a
    stop removes it.
    """
    if terminal.get("state") == "finished":
        return None
    return released(terminal)


def open_turns(terminals):
    return [t for t in terminals if t["state"] == "live" and not turn_ended(t)]


def after_open_turns(folder, terminals):
    """The terminals again when each open turn ended, or as they are at the time
    limit. A turn that waits for a person or has not started is no open turn
    that is about to end."""
    addresses = {terminal["address"] for terminal in terminals}
    deadline = time.monotonic() + seconds("HERD_TURN_END_SECONDS", TURN_END_SECONDS)
    while (
        (still_open := open_turns(terminals))
        and all(turn_status(terminal) == "working" for terminal in still_open)
        and time.monotonic() < deadline
    ):
        time.sleep(TURN_END_POLL)
        terminals = [t for t in snapshot(folder) if t["address"] in addresses]
        if any(skip_reason(t) for t in terminals):
            fail("the user took over a worker while stop waited", "Let the user end it.")
    return terminals


@terminal_lock()
def stop(args):
    folder = run_folder(args.run)
    logs = folder / "logs"
    terminals = snapshot(folder)
    skipped = []
    if args.names:
        unknown = sorted(set(args.names) - {task_name(t) for t in terminals})
        if unknown:
            fail(f"not a worker of run {folder}: {', '.join(unknown)}")
        terminals = [t for t in terminals if task_name(t) in args.names]
        owned = [f"{task_name(t)} ({skip_reason(t)})" for t in terminals if skip_reason(t)]
        if owned:
            fail(
                f"the user owns {', '.join(owned)}: herd.py does not stop it",
                "Do not stop it. Only the user ends it.",
            )
    else:
        reasons = [(t, skip_reason(t)) for t in terminals]
        skipped = [
            {"name": task_name(t), "terminal": t.get("address"), "reason": reason}
            for t, reason in reasons
            if reason
        ]
        terminals = [t for t, reason in reasons if not reason]
    if not args.force:
        terminals = after_open_turns(folder, terminals)
    mid_turn = [f"{task_name(t)} ({turn_status(t) or 'no status'})" for t in open_turns(terminals)]
    if mid_turn and not args.force:
        fail(
            f"the turn of {', '.join(mid_turn)} has not ended, and a worker can"
            " write its report before its last message: wait for the turn to end,"
            " or pass --force to stop it anyway"
        )
    # The count of failed starts must stay after the terminal is removed.
    for name, key, kind in exit_failures(logs, terminals):
        record_failed_start(logs, name, kind, key)
    # hc can list a retry before the failed attempt. Only the latest report counts.
    latest = {task_name(t): t for t in sorted(terminals, key=attempt_of)}
    reviews = {}
    for name, terminal in latest.items():
        if terminal["labels"].get("role") == "reviewer" and not args.force:
            path = Round.current(logs, terminal).report()
            if excerpt := review_excerpt(path):
                reviews[name] = excerpt
    stopped = [stop_one(terminal) for terminal in terminals]
    result = {"run": folder.name, "stopped": stopped, "skipped": skipped}
    if reviews:
        result["reviews"] = reviews
    if any(not row["removed"] for row in stopped):
        next_step = (
            "Read the error of each worker that was not removed, and run"
            " herd.py status before a retry."
        )
        return outcome(next_step, "unknown", **result), 1
    next_step = (
        "Keep the briefs and reports. Run herd.py clean when no worker of the run"
        " is left."
    )
    if not stopped:
        next_step = "herd.py stopped and removed no worker."
    if skipped:
        next_step += (
            " The user owns each worker in `skipped`. Do not stop it. Only the"
            " user ends it."
        )
    return outcome(next_step, "applied" if stopped else "none", **result), 0
