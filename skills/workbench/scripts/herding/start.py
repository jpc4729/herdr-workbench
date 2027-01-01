"""The command start."""

import shlex
import uuid
from contextlib import suppress
from pathlib import Path

from .accounts import project_account, review_owner, session_account
from .caller import coordinator_terminal, report_mode, wait_step
from .failure import fail, outcome
from .hc import deliver, hc_untested, terminal_lock, untested_step
from .launch import SESSION_START_ARGS, SYSTEM_PROMPT_ARGS, fill, run_options, worker_argv
from .names import NAME, NAME_LENGTH
from .owns import check_owns, guard_fields, owned_paths, owns_file, unguarded_step
from .run_files import Round, brief_hash, rounds, run_folder, write_json
from .slots import check_start
from .templates import choice, known_model, read_template, subagent_args, template_parts
from .terminals import coordinator
from .words import (
    context_text,
    handoff_task_line,
    kickoff_message,
    settings_part,
    task_line,
    worker_rules,
)


@terminal_lock()
def start(args):
    folder = run_folder(args.run)
    logs = folder / "logs"
    if not NAME.fullmatch(args.name):
        fail(f"the name is not 1 to {NAME_LENGTH} of a-z 0-9 - _: {args.name}")
    tool, role = template_parts(args.template)
    model, effort = choice("model", args.model), choice("effort", args.effort)
    model = known_model(tool, role, model)
    cwd = Path(args.cwd).resolve()
    if not cwd.is_dir():
        fail(f"the cwd does not exist: {cwd}")
    brief = logs / f"{args.name}.brief.md"
    if not brief.is_file():
        fail(f"write the brief first: {brief}")
    context = context_text(args.context_file)
    owns = owned_paths(args.owns, cwd) if args.owns else []
    address = coordinator()
    info = coordinator_terminal(address)
    # A handoff worker sends nothing, as the coordinator does not wait for it.
    mode = "quiet" if args.handoff else report_mode(info)
    account = project_account(tool, cwd) or session_account(tool, info) or f"{tool}-default"
    flags, body = read_template(args.template, account)
    untested = hc_untested()

    attempt = max(rounds(logs, args.name), default=0) + 1
    initial = Round(logs, args.name, attempt, 1)
    report = initial.report()
    settings = settings_part(model, effort, owns)
    if args.handoff:
        task = handoff_task_line(brief, settings)
    else:
        task = task_line(brief, report, address, mode, settings)
    labels = [
        f"herd={folder}",
        f"name={args.name}",
        f"tool={tool}",
        f"role={role}",
        f"attempt={attempt}",
        f"brief={brief_hash(logs, args.name)}",
        # A resume starts in the same folder, where Claude finds its session, and in the
        # same account, which has that session.
        f"cwd={cwd}",
        f"account={account}",
    ]
    if model:
        labels.append(f"model={model}")
    if effort:
        labels.append(f"effort={effort}")
    session = str(uuid.uuid4()) if tool in SESSION_START_ARGS else None
    if session:
        labels.append(f"session={session}")
    if args.handoff:
        labels.append("handoff=1")
    outlive = ["--outlive-parent"] if args.handoff else []
    options = run_options(folder, args.name, str(cwd), mode, labels, *outlive)
    rules = worker_rules(tool, body, mode, task, args.handoff)
    message = kickoff_message(tool, role, args.name, rules, context, task)
    shown_report = None if args.handoff else str(report)
    session_args = fill(SESSION_START_ARGS[tool], session) if session else []
    # A handoff worker is the user's own session, with the user's own settings.
    if not args.handoff:
        session_args += subagent_args(tool, account)
    argv = worker_argv(tool, account, flags, model, effort, rules, message, session_args)
    run_args = [*options, *argv]
    # A handoff takes no slot, so the limit does not apply.
    check_start(
        info, folder, args.name, record=not args.dry_run, limited=not args.handoff
    )
    unguarded = check_owns(owns) if owns else []
    guard = guard_fields(owns, unguarded)
    if args.dry_run:
        next_step = "Nothing started. To start the worker, run the same command without --dry-run."
        result = outcome(
            next_step,
            "none",
            name=args.name,
            account=account,
            argv=["hc", "run", *run_args],
            system_prompt=rules if tool in SYSTEM_PROMPT_ARGS else None,
            message=message,
            attempt=attempt,
            report=shown_report,
            **guard,
        )
        return result, 0
    # The paths are on disk before the launch, so the next start finds them
    # with the new terminal. A refused start took no attempt and owns nothing.
    guard_file = owns_file(logs, args.name, attempt)
    guard_file.unlink(missing_ok=True)
    if owns:
        write_json(guard_file, {"paths": owns})

    owner = review_owner(info) if role == "reviewer" and not args.handoff else None

    def record():
        initial.record()
        if owner:
            write_json(logs / f"{args.name}.a{attempt}.reviewer.json", owner)
        # Keep an existing run's notes. New runs need only a cleanup marker.
        with suppress(FileExistsError):
            (logs / "run.md").touch(exist_ok=False)

    started = deliver("run", run_args, record, lambda _: guard_file.unlink(missing_ok=True))

    next_step = (
        "Do not send: the first turn has not started yet."
        f" {wait_step(info, shlex.quote(str(folder)))}"
    )
    if args.handoff:
        next_step = (
            f"Tell the user the terminal address {started['address']}. The worker"
            " belongs to the user: herd.py does not count, wait for, send to or end it."
        )
    result = outcome(
        next_step + unguarded_step(unguarded) + untested_step(untested),
        "applied",
        run=folder.name,
        name=args.name,
        terminal=started["address"],
        template=args.template,
        account=account,
        model=model,
        effort=effort,
        mode=mode,
        brief=str(brief),
        attempt=attempt,
        report=shown_report,
        handoff=args.handoff,
        **guard,
    )
    if untested:
        result["hc_untested"] = untested
    return result, 0
