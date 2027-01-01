"""The command resume."""

import shlex
from functools import partial
from pathlib import Path

from .accounts import check_account, project_account
from .caller import coordinator_terminal, report_mode, wait_step
from .failure import fail, outcome
from .hc import deliver, hc, record_after_hc, terminal_lock
from .launch import fill, resume_flags, run_options, worker_argv
from .owns import check_owns, guard_fields, read_owns, unguarded_step
from .run_files import Round, run_folder, write_message
from .send import message_text
from .sessions import new_attempt_step, resume_session
from .slots import check_limit, workbench_children
from .templates import known_model, read_template, subagent_args
from .terminals import OWN_STOP, attempt_of, coordinator, released, snapshot, task_name
from .words import message_notice, resume_message, settings_part, task_head, task_line, worker_rules

# Codex resumes with its `resume` subcommand and the id as an argument. Claude
# ignores new rules on a resume unless its recorded system prompt is off.
RESUME_ARGS = {
    "claude": ("--resume", "{}", "--system-prompt-snapshot", "off"),
    "codex": ("{}",),
    "grok": ("-r", "{}"),
    "agy": ("--conversation", "{}"),
}
# A resumed worker keeps these labels of the old one.
RESUME_LABELS = ("herd", "name", "tool", "role", "attempt", "brief", "model", "effort", "cwd", "account")


def resume_target(folder, name):
    """The finished terminal of a task that a resume can open again."""
    terminals = [t for t in snapshot(folder) if task_name(t) == name]
    if not terminals:
        fail(
            f"{name} has no terminal in hc for run {folder}. herd.py stop removes"
            " the workers that it stops, and a stopped worker is never resumed.",
            new_attempt_step(),
        )
    if any(t.get("state") != "finished" for t in terminals):
        fail(
            f"{name} is live or its state is unknown: resume only a finished worker",
            f"Do not resume it. Send it a message with herd.py send --run"
            f" {shlex.quote(str(folder))} {name}.",
        )
    old = max(terminals, key=attempt_of)
    owner = released(old)
    if owner:
        fail(f"the user owns {name} ({owner}): herd.py does not resume it", "Do not resume it.")
    if old.get("reason") == OWN_STOP:
        fail(
            f"{name} was stopped with hc kill: a stopped worker is never resumed",
            new_attempt_step(),
        )
    return old


def claim_resume(logs, name, attempt, old_address):
    """Claim the one resume of an attempt before hc starts anything."""
    claim = logs / f"{name}.a{attempt}.resume"
    try:
        with open(claim, "x", encoding="utf-8") as file:
            file.write(f"claimed from {old_address}")
    except FileExistsError:
        state = claim.read_text(encoding="utf-8").strip()
        fail(
            f"{name} attempt {attempt} was already resumed once ({state})",
            "Do not resume it again. Tell the user, or start a new attempt with herd.py start.",
            code="resumed",
        )
    return claim


def remove_replaced(terminal):
    """Remove the finished terminal that a resume replaced, so that a stop by
    name cannot reach both. Return whether it is gone.

    It is not a failed start: the attempt goes on in the new terminal.
    """
    try:
        return hc("rm", terminal["address"], "--json").returncode == 0
    except (OSError, ValueError):
        return False


@terminal_lock()
def resume(args):
    """Open the session of a finished worker again in a new terminal and round.

    Each attempt has one resume, which a file claims before hc starts anything.
    """
    text = message_text(args)
    folder = run_folder(args.run)
    logs = folder / "logs"
    old = resume_target(folder, args.name)
    labels = old["labels"]
    tool, role = labels.get("tool"), labels.get("role")
    # A worker of an earlier version has no such label.
    account = labels.get("account", f"{tool}-default")
    flags, body = read_template(f"{tool}-{role}", account)
    cwd = labels.get("cwd")
    if not cwd or not Path(cwd).is_dir():
        fail(f"the folder of {args.name} is unknown or gone: {cwd}", new_attempt_step())
    address = coordinator()
    info = coordinator_terminal(address)
    mode = report_mode(info)
    check_limit(info, workbench_children(address))
    pending = Round.current(logs, old).next()
    attempt = pending.attempt
    # The new terminal keeps the attempt, and so the attempt's owned paths.
    owns = read_owns(logs, args.name, attempt)
    unguarded = check_owns(owns) if owns else []

    brief = logs / f"{args.name}.brief.md"
    head = task_head(brief, pending.report(1))
    report = pending.report()
    model, effort = known_model(tool, role, labels.get("model")), labels.get("effort")
    settings = settings_part(model, effort, owns)
    task = task_line(brief, report, address, mode, settings)
    check_account(account)
    project_account(tool, cwd, resumes=account)
    claim = claim_resume(logs, args.name, attempt, old["address"])
    message = None

    def release():
        """Free the resume, as no terminal started."""
        if message:
            message.unlink(missing_ok=True)
        claim.unlink(missing_ok=True)

    try:
        session = resume_session(tool, account, old, head, claim)
        number, message = write_message(logs, args.name, text)
        notice = message_notice(number, message, report)
        carried = [f"{key}={labels[key]}" for key in RESUME_LABELS if key in labels]
        options = run_options(folder, args.name, cwd, mode, [*carried, f"session={session}"])
        argv = worker_argv(
            tool,
            account,
            resume_flags(tool, flags),
            model,
            effort,
            worker_rules(tool, body, mode, task),
            resume_message(tool, notice, mode),
            [*fill(RESUME_ARGS[tool], session), *subagent_args(tool, account)],
        )
    except (OSError, ValueError):
        release()
        raise

    started = deliver("run", [*options, *argv], pending.record_resume, lambda _: release())
    record_after_hc(partial(claim.write_text, f"resumed from {old['address']}", encoding="utf-8"))
    result = outcome(
        f"{wait_step(info, shlex.quote(str(folder)))} Report: {report}.{unguarded_step(unguarded)}",
        "applied",
        run=folder.name,
        name=args.name,
        terminal=started["address"],
        tool=tool,
        account=account,
        session=session,
        attempt=attempt,
        round=pending.number,
        message=str(message),
        report=str(report),
        old_terminal_removed=remove_replaced(old),
        **guard_fields(owns, unguarded),
    )
    return result, 0
