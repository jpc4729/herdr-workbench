"""The next step for each state of a worker."""

import shlex

from .terminals import ERROR, turn_ended, turn_status

# At this age, a stall gets its last notice to the user. Silence is never a stop.
LAST_STALL_SECONDS = 7200
NO_SECRETS = "Do not copy keys, tokens, device codes or URLs with codes."
AGY_NOT_FOUND = (
    " If the screen shows the exact error `404 NOT_FOUND`, send `continue` once"
    " with herd.py send --run {run} {name} continue. If the error comes again,"
    " tell the user."
)
AGY_STARTUP_CARD = (
    " If it shows a startup card, tell the user to press Esc once on an empty agy"
    " prompt, which dismisses the card for good."
)
AGY_BLOCKED_AUTH = (
    " An agy worker shows `blocked (auth)` for a few seconds at start, then works:"
    " run herd.py status again before you tell the user."
)
CLAUDE_AGENT_VIEW = (
    " The tool's agent view clears the status, and there the text starts a new session."
)
USAGE_LIMIT = "If it shows a usage limit, do not send: follow references/recovery.md."
HOLDS = {
    "blocked": "Do not send. Read the screen with hc read {terminal}. Only the user can answer it.",
    "no_first_turn": "Do not send until the first turn starts.",
    "exited": "Do not send. Read its report with herd.py status. A new start is a new attempt.",
    "no_status": (
        "Do not send: hc would type the text into the screen that shows now. Read"
        " the screen with hc read {terminal}. Send when herd.py status shows a"
        " status again."
    ),
}


def exit_step(row, run, stop_step):
    code = row["exit_code"]
    exit_text = f"with code {code}" if code is not None else "without an exit code"
    if row["waiting"]:
        return (
            f"The worker exited {exit_text} after a Waiting report, so its work did"
            f" not finish. Read the screen with hc read {row['terminal']} and check"
            f" its owned files. Then resume it once with herd.py resume --run {run}"
            f" {row['name']} 'Continue your work.', or run {stop_step} and restart the task, as"
            " references/recovery.md says."
        )
    return (
        f"The worker exited {exit_text} and gave no complete report. Read the screen with"
        f" hc read {row['terminal']}. Check its owned files, then run {stop_step}."
    )


def hold_step(kind, address, tool, turn):
    """The step for a worker that cannot take a message, for its own tool only."""
    step = HOLDS[kind].format(terminal=address)
    if kind == "no_status" and tool == "claude":
        step += CLAUDE_AGENT_VIEW
    if kind == "blocked" and tool == "agy" and not turn:
        step += AGY_BLOCKED_AUTH
    return step


def start_step(row):
    """The step for a worker that can be at a startup screen."""
    lead = "The worker shows no status since its start."
    if row["start_unconfirmed"]:
        lead = "The first turn did not start in 10 minutes."
    step = (
        f"{lead} Read the screen with hc read {row['terminal']} and tell the user"
        f" what it shows. Only the user can answer it. {NO_SECRETS}"
    )
    return step + AGY_STARTUP_CARD if row["tool"] == "agy" else step


def stall_step(row):
    terminal = row["terminal"]
    if row["last_stall_notice"]:
        return (
            "The working status did not change in 2 hours. This is the last stall"
            f" notice. Read the screen with hc read {terminal} and tell the user"
            " once more that the worker worked 2 hours without a change. Do not"
            " stop the worker only because it is silent."
        )
    if row["status_age_s"] >= LAST_STALL_SECONDS:
        return (
            "The working status did not change in 2 hours, and herd.py gave the"
            " last stall notice for it. Do not stop the worker only because it is"
            " silent."
        )
    return (
        "The working status did not change in 30 minutes. Read the screen with"
        f" hc read {terminal}. Do not stop the worker only because it is silent."
    )


def missing_report_step(row, run, send_step, nudge):
    step = f"Read the screen with hc read {row['terminal']}. {USAGE_LIMIT}"
    if row["status"] == ERROR:
        step = f"The turn ended with an error. {step}"
    message = row["unconfirmed_message"]
    if message:
        step += (
            f" hc did not confirm the send of {message}. If the screen does"
            " not show the line that names this file, the worker did not get"
            f" the message: send it again with {send_step} --text-file"
            f" {shlex.quote(message)}. Else, if"
        )
    else:
        step += " If"
    step += f" the report is still missing, run {nudge}"
    # The screen is the only sign of this error, and only the coordinator reads it.
    if row["tool"] == "agy":
        step += AGY_NOT_FOUND.format(run=run, name=row["name"])
    return step


def read_step(row):
    """Read a report in the row, and its file only for what the row does not have."""
    if "report_text" not in row:
        return "Read the file at `report_path`"
    if row["report_clipped"]:
        return "Read `report_text`, which is cut, and the rest in the file at `report_path`"
    return "Read `report_text`"


def accept_step(row):
    """What to check before the coordinator accepts a report, because a report
    tells what the worker meant to do."""
    if row["role"] == "reviewer":
        return "Check each finding in the code"
    if row["report"].startswith("Answer"):
        return "Open its main sources before you use the answer"
    paths = f" of the owned paths ({', '.join(row['owns'])})" if row.get("owns") else ""
    return f"Before you accept it, read the diff{paths} and run the check of its brief"


def worker_next(row, run):
    """The coordinator's next step for one worker."""
    name, terminal = row["name"], row["terminal"]
    ack_step = f"herd.py ack --run {run} {name}"
    stop_step = f"herd.py stop --run {run} {name}"
    send_step = f"herd.py send --run {run} {name}"
    nudge = f"{send_step} 'Write your report file and report.'"
    if row["state"] == "finished":
        if row["owes"] == "answer":
            return (
                f"{read_step(row)}. Ask the user if needed. Give the answer with"
                f" herd.py resume --run {run} {name} '<text>'. Never relay approval:"
                " resume without it, and direct the user to the new terminal. If the"
                f" task is dropped, run {stop_step}."
            )
        if row["unhandled"]:
            return (
                f"{read_step(row)}. {accept_step(row)}. For a gap, run herd.py resume"
                f" --run {run} {name} '<text>'. Else run {stop_step}."
            )
        if row["waiting"] or not row["report_ok"]:
            return exit_step(row, run, stop_step)
        return f"Remove the worker with {stop_step}."
    if row["status"] == "blocked":
        return hold_step("blocked", terminal, row["tool"], row["turn"])
    if row["start_unconfirmed"] or row["silent_start"]:
        return start_step(row)
    if row["owes"] == "answer":
        return (
            f"{read_step(row)}. Ask the user if needed. For approval, direct the user"
            f" to {terminal}. Never relay approval. For other answers use {send_step}."
        )
    if row["owes"] == "verify":
        return (
            f"{read_step(row)}. {accept_step(row)}. Send a gap or more work with"
            f" {send_step}, or run herd.py stop with the same --run and name. Only if"
            " the worker stays idle, run herd.py ack with them."
        )
    if row["stalled"]:
        return stall_step(row)
    # Nothing goes on after an error, also when a Waiting report says so.
    failed = row["status"] == ERROR and (row["waiting"] or not row["report_ok"])
    if row["needs_report"] or failed:
        return missing_report_step(row, run, send_step, nudge)
    if row["waiting_idle"]:
        return (
            "The turn ended with a Waiting report, and the status did not change"
            f" in 30 minutes. Read the screen with hc read {terminal}. {USAGE_LIMIT}"
            " If a background command of the worker still runs, keep"
            f" waiting. If none runs, run {nudge}"
        )
    if row.get("work_changed"):
        paths = ", ".join(row["owns"])
        return (
            f"A file that {name} owns changed after you acknowledged"
            f" {row['report_path']}. Read the diff of the owned paths ({paths}) and"
            f" check the work again. Then run {ack_step}."
        )
    if row["brief_changed"] and not send_hold(row):
        return f"The brief changed, and the worker can miss it: send the change with {send_step}."
    if row["waiting"] or not turn_ended(row):
        return "Wait for its report. Do not send to the worker."
    return f"Send more work with {send_step}, or run {stop_step}."


def send_hold(terminal):
    """Why a live worker, given by its terminal or row, cannot take a message now, or None."""
    status = turn_status(terminal)
    if status == "blocked":
        return "blocked"
    # A first turn that still works shows turn 0, and so can one that failed.
    if not terminal.get("turn") and status not in ("working", ERROR):
        return "no_first_turn"
    if status is None:
        return "no_status"
    return None
