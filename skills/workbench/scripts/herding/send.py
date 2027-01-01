"""The commands send and ack."""

import shlex
from functools import partial
from pathlib import Path

from .caller import caller_wait_step
from .failure import UNCERTAIN, fail, outcome
from .hc import deliver, hc_json, record_after_hc, terminal_lock
from .next_steps import hold_step, send_hold
from .owns import work_hash
from .reports import review_excerpt
from .run_files import ACKED_WORK, Round, digest, read_json, run_folder, write_json, write_message
from .status import run_status
from .terminals import released, snapshot, task_name, turn_status
from .words import message_notice

# hc interrupt watches this long for an effect: its default.
INTERRUPT_SECONDS = 10
INTERRUPT_OUTCOMES = ("stopped", "exited", "still_working", "unknown")


def message_text(args):
    """The text of a message. Refuse empty text before any other step."""
    if (args.text is None) == (args.text_file is None):
        fail("give either the message text or --text-file")
    text = args.text
    if args.text_file is not None:
        try:
            text = Path(args.text_file).read_text(encoding="utf-8")
        except OSError as error:
            fail(f"cannot read the text file: {error}")
    if not text.strip():
        fail("the message text is empty", "Write the message, then send it again.")
    return text


def refuse_hold(folder, name, kind, terminal):
    step = hold_step(kind, terminal["address"], terminal["labels"].get("tool"), terminal["turn"])
    if kind == "no_first_turn":
        step += f" {caller_wait_step(folder)}"
    fail(
        f"{name} cannot take a message now: {kind}",
        step,
        hold=kind,
        sent=False,
    )


def message_target(folder, name):
    """The one live worker of the task that can take a message."""
    terminals = [t for t in snapshot(folder) if task_name(t) == name]
    live = [t for t in terminals if t.get("state") == "live"]
    if len(live) > 1:
        fail(f"more than one live worker of run {folder}: {name}")
    if not live:
        finished = [t for t in terminals if t.get("state") == "finished"]
        if finished:
            refuse_hold(folder, name, "exited", finished[-1])
        fail(f"not a live worker of run {folder}: {name}")
    owner = released(live[0])
    if owner:
        fail(
            f"{name} belongs to the user ({owner}): herd.py does not send to it",
            "Do not send. Only the user works with it now.",
        )
    kind = send_hold(live[0])
    if kind:
        refuse_hold(folder, name, kind, live[0])
    return live[0]


def press_stop(logs, name, attempt, target):
    """Press the stop key once for send --interrupt, and say what happened.

    hc says `stopped` also for an idle agent, so only a working turn gets the
    key. hc never presses twice, and herd.py neither: after a press that the
    worker ignored, each later send of the attempt is an ordinary message.
    """
    ignored = logs / f"{name}.a{attempt}.interrupt-ignored"
    if turn_status(target) != "working":
        return {"pressed": False, "interrupted": False, "reason": "not_working"}
    if ignored.exists():
        return {"pressed": False, "interrupted": False, "reason": "ignored_before"}
    try:
        pressed = hc_json(
            "interrupt",
            "--json",
            target["address"],
            check=False,
            extra_seconds=INTERRUPT_SECONDS,
        )
        found = pressed.get("outcome")
        if found not in INTERRUPT_OUTCOMES:
            raise ValueError(f"hc interrupt gave no outcome: {pressed}")
    except ValueError as error:
        fail(f"{error}. The stop key can have been pressed.", UNCERTAIN, "unknown")
    if found == "exited":
        run = shlex.quote(str(logs.parent))
        fail(
            f"{name} exited after the stop key, so herd.py did not send the message",
            f"Read the screen with hc read {target['address']}. Then run herd.py"
            f" status --run {run}, and resume or restart the task as"
            " references/recovery.md says.",
            "applied",
            interrupt={"pressed": True, "interrupted": False, "outcome": found},
            sent=False,
        )
    if found != "stopped":
        record_after_hc(ignored.touch)
    return {"pressed": True, "interrupted": found == "stopped", "outcome": found}


@terminal_lock()
def send(args):
    text = message_text(args)
    folder = run_folder(args.run)
    target = message_target(folder, args.name)
    keep_waiting = caller_wait_step(folder)
    address = target["address"]
    logs = folder / "logs"
    pending = Round.current(logs, target).next()
    report = pending.report()
    number, message = write_message(logs, args.name, text)
    try:
        interrupt = press_stop(logs, args.name, pending.attempt, target) if args.interrupt else None
    except (OSError, ValueError, SystemExit):
        message.unlink(missing_ok=True)
        raise
    notice = message_notice(number, message, report)

    def refused(error):
        message.unlink(missing_ok=True)
        if interrupt and interrupt["pressed"]:
            fail(
                str(error),
                f"Read the screen with hc read {address} before sending without --interrupt.",
                "applied",
                sent=False,
                interrupt=interrupt,
            )

    def uncertain():
        # The round advances, as the worker can have the message. Status must
        # not ask for a report of a message that the worker never got.
        pending.record_message()
        # hc counts the interrupted turn when it leaves working, before the send.
        turn = target["turn"]
        if interrupt and interrupt["interrupted"]:
            turn += 1
        pending.unconfirmed.write_text(
            f"{message}\n{turn}\n", encoding="utf-8"
        )

    sent = deliver("send", ["--json", "--", address, notice], pending.record_message, refused, uncertain)
    if sent.get("started") is True and isinstance(sent.get("turn"), int):
        record_after_hc(partial(pending.record_turn, sent["turn"]))
    result = {
        "name": args.name,
        "run": folder.name,
        "terminal": address,
        "sent": True,
        "message": str(message),
        "report": str(report),
        "send": sent,
    }
    if interrupt is not None:
        result["interrupt"] = interrupt
    # hc can deliver the text before the worker reports that it started.
    if sent.get("started") is not True:
        next_step = f"Do not resend. Run herd.py status --run {shlex.quote(str(folder))}."
        return outcome(next_step, "applied", **result, warning="turn_start_unobserved"), 0
    return outcome(f"Do not resend. The report comes in {report}. {keep_waiting}", "applied", **result), 0


@terminal_lock()
def ack(args):
    """Store the hash of the worker's current report as handled."""
    folder = run_folder(args.run)
    rows = [row for row in run_status(folder)["workers"] if row["name"] == args.name]
    if not rows:
        fail(f"not a worker of run {folder}: {args.name}")
    row = max(rows, key=lambda r: r["attempt"])
    report = Path(row["report_path"])
    if row["waiting"]:
        fail(f"a Waiting report is not a result: {report}", caller_wait_step(folder))
    if not row["report_ok"]:
        fail(f"{args.name} has no report in its role's format: {report}")
    handled_file = folder / "logs/handled.json"
    handled = read_json(handled_file)
    checksum = digest(report)
    owns = row.get("owns")
    if owns:
        work_file = folder / "logs" / ACKED_WORK
        work = read_json(work_file)
        work[report.name] = work_hash(owns)
        write_json(work_file, work)
    # Publish the acknowledgment only once its comparison state is on disk.
    if handled.get(report.name) != checksum:
        handled[report.name] = checksum
        write_json(handled_file, handled)
    run = shlex.quote(str(folder))
    next_step = (
        f"Send more work with herd.py send --run {run} {args.name}, or stop the"
        f" worker with herd.py stop --run {run} {args.name}."
    )
    result = outcome(next_step, "applied", run=folder.name, name=args.name, report=str(report))
    if row["role"] == "reviewer":
        result["reviews"] = {args.name: review_excerpt(report)}
    return result, 0
