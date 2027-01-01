"""The command status: a row for each worker of a run."""

import os
import shlex
import time

from .caller import caller_wait_step
from .failed_starts import replaced
from .failure import outcome
from .next_steps import LAST_STALL_SECONDS, worker_next
from .owns import read_owns, work_hash
from .reports import report_state, report_text
from .run_files import ACKED_WORK, Round, first_line, read_json, run_folder
from .terminals import ERROR, released, snapshot, status_message, task_name, turn_ended, turn_status

# A worker without a status this long after its start can be at a startup
# screen.
START_CHECK_SECONDS = 120
# A first turn that did not start in this time needs a look at the screen.
START_SECONDS = 600
# So does a working status that did not change in this time. Workers often work
# for more than 10 minutes without a change.
STALL_SECONDS = 1800
# A worker that waits is woken when its own background work ends. The default
# wait is as long, so a full wait passed without a change of its status. A
# shorter time would flag each ordinary build or subagent.
WAITING_IDLE_SECONDS = 1800
PROGRESS_CLIP = 500
# The fields that each printed row has, and the values that it has when there
# are any. It also has each flag that is true.
ROW_FIELDS = (
    "name",
    "terminal",
    "tool",
    "role",
    "state",
    "status",
    "report",
    "report_path",
    "owes",
    "next",
)
ROW_VALUES = (
    "account",
    "exit_code",
    "msg",
    "report_text",
    "progress",
    "progress_age_s",
    "owns",
    "unconfirmed_message",
)


def silent_start(terminal, now):
    """Whether a live worker still shows no status and no first turn when each
    worker should."""
    return (
        terminal["state"] == "live"
        and not terminal["turn"]
        and turn_status(terminal) is None
        and age_s(terminal["created_ms"], now) >= START_CHECK_SECONDS
    )


def now_ms():
    """The time in ms since the epoch. Tests set HERD_NOW_MS to fix the clock."""
    fixed = os.environ.get("HERD_NOW_MS")
    return int(fixed) if fixed else int(time.time() * 1000)


def age_s(since_ms, now):
    """Seconds from a time in ms since the epoch, or None without a time."""
    if not isinstance(since_ms, int):
        return None
    return max(0, (now - since_ms) // 1000)


def progress_note(logs, name, now):
    """The first characters of a worker's progress note and its age in seconds."""
    path = logs / f"{name}.progress.md"
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            text = file.read(PROGRESS_CLIP)
        modified = path.stat().st_mtime
    except OSError:
        return None, None
    return text.strip(), age_s(int(modified * 1000), now)


def worker(terminal, folder, handled, now, compare_work=True):
    """The full row of a worker, without its next step."""
    labels = terminal["labels"]
    name = task_name(terminal)
    logs = folder / "logs"
    current = Round.current(logs, terminal)
    attempt, report = current.attempt, current.report()
    live = terminal.get("state") == "live"
    status_age = age_s(terminal.get("status_ms"), now)
    progress, progress_age = progress_note(logs, name, now)
    ended = turn_ended(terminal)
    clean_end = (ended and turn_status(terminal) != ERROR) if live else terminal["exit_code"] == 0
    row = {
        "name": name,
        "terminal": terminal.get("address"),
        "tool": labels.get("tool"),
        "role": labels.get("role"),
        "model": labels.get("model"),
        "effort": labels.get("effort"),
        "account": labels.get("account"),
        "state": terminal.get("state"),
        "status": turn_status(terminal),
        "msg": status_message(terminal),
        "turn": terminal.get("turn"),
        "exit_code": terminal.get("exit_code"),
        "attempt": attempt,
        "round": current.number,
        **report_state(report, labels.get("role"), handled, clean_end),
        "status_ms": terminal.get("status_ms"),
        "status_age_s": status_age,
        "progress": progress,
        "progress_age_s": progress_age,
        "brief_changed": current.brief_changed(terminal),
        "user_turns": current.has_user_turns(terminal),
        "unconfirmed_message": current.unconfirmed_message(terminal),
    }
    owns = read_owns(logs, name, attempt)
    if owns:
        row["owns"] = owns
    row["needs_report"] = ended and not row["report_ok"]
    row["reclaimable"] = live and ended and row["report_ok"] and not row["waiting"]
    if owns:
        # The hash reads the data of each file below the paths. So only a
        # worker that the coordinator could stop now gets one, and only after
        # an ack of its report, which gives the state to compare with.
        acked = read_json(logs / ACKED_WORK).get(report.name) if compare_work else None
        row["work_changed"] = (
            row["reclaimable"] and acked is not None and acked != work_hash(owns)
        )
    # hc counts a turn only when the status leaves `working`, so a long first
    # turn shows turn 0.
    row["start_unconfirmed"] = (
        live
        and not ended
        and row["status"] != "working"
        and not terminal["turn"]
        and age_s(terminal["created_ms"], now) >= START_SECONDS
    )
    row["silent_start"] = silent_start(terminal, now)
    row["stalled"] = (
        live
        and row["status"] == "working"
        and status_age is not None
        and status_age > STALL_SECONDS
    )
    # The step for a ready report hides the notice, which then stays due.
    row["last_stall_notice"] = (
        row["stalled"]
        and not row["owes"]
        and status_age >= LAST_STALL_SECONDS
        and first_line(last_stall_file(logs, name, attempt)) != str(terminal["status_ms"])
    )
    # Nothing else flags a worker that waits for work that ended or never ran.
    row["waiting_idle"] = (
        live
        and ended
        and row["waiting"]
        and status_age is not None
        and status_age > WAITING_IDLE_SECONDS
    )
    # A Waiting report says that work still ran, so the work did not finish.
    row["exited_without_report"] = terminal.get("state") == "finished" and (
        not row["report_exists"] or row["waiting"]
    )
    return row


def last_stall_file(logs, name, attempt):
    """Holds the `status_ms` of the stall that got the last stall notice."""
    return logs / f"{name}.a{attempt}.last-stall"


def silent_start_file(logs, name, attempt):
    """Holds the address of the terminal whose silent start got its notice."""
    return logs / f"{name}.a{attempt}.silent-start"


def record_notices(folder, current):
    """Record each notice of a result that is due only once. Call this only when
    the whole result is built: an error after it would lose the notice."""
    logs = folder / "logs"
    for row in current["workers"]:
        name, attempt = row["name"], row["attempt"]
        notices = (
            ("last_stall_notice", last_stall_file(logs, name, attempt), row["status_ms"]),
            ("silent_start", silent_start_file(logs, name, attempt), row["terminal"]),
        )
        for flag, marker, value in notices:
            if not row[flag]:
                continue
            try:
                marker.write_text(str(value), encoding="utf-8")
            except OSError:
                # The result still gives its notices. Without the marker, the
                # next result only gives this one again.
                pass


def run_status(folder, with_reports=False):
    """The full rows of the run's workers with their next steps, and with the
    text of each unhandled report if the caller wants it."""
    logs = folder / "logs"
    handled = read_json(logs / "handled.json")
    now = now_ms()
    terminals = snapshot(folder)
    workers = []
    for t in terminals:
        if released(t) or replaced(t, logs, terminals):
            continue
        row = worker(t, folder, handled, now)
        if with_reports and row["unhandled"]:
            row.update(report_text(row["report_path"]))
        row["next"] = worker_next(row, shlex.quote(str(folder)))
        workers.append(row)
    users = [
        {
            "name": task_name(t),
            "terminal": t.get("address"),
            "state": t.get("state"),
            "reason": released(t),
        }
        for t in terminals
        if released(t)
    ]
    return {"run": folder.name, "workers": workers, "released": users}


def short_row(row):
    return {
        key: value
        for key, value in row.items()
        if key in ROW_FIELDS or value is True or (key in ROW_VALUES and value is not None)
    }


def printed(current):
    """A run's status with short rows. The steps and notices need the full ones."""
    return {**current, "workers": [short_row(row) for row in current["workers"]]}


def run_step(rows, keep_waiting):
    """The next step for a run. It gives the way to wait if a worker can still give news."""
    step = "Do the next step of each worker."
    if any(row["state"] == "live" and not row["reclaimable"] for row in rows):
        step += f" {keep_waiting}"
    return step


def status(args):
    folder = run_folder(args.run)
    current = run_status(folder)
    next_step = run_step(current["workers"], caller_wait_step(folder))
    if not current["workers"]:
        next_step = "No worker is in this run. Start one, or clean the run."
    result = outcome(next_step, "none", **(current if args.full else printed(current)))
    record_notices(folder, current)
    return result, 0
