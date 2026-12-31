"""Test resuming a worker in its original session, account and folder."""

import json
import os
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "support"))
from herd_bench import (
    BODY,
    COORDINATOR,
    DEFAULT,
    MINUTE_MS,
    QUIET_STEP,
    SEND_STEP,
    TASK_LEAD,
    check,
    command_args,
    coordinator,
    exited,
    kickoff,
    launch,
    owns_file,
    printed,
    record,
    refused,
    run_tests,
    status_rows,
    terminal,
    value,
    worker_settings,
)

# Session files below the managed account homes.
CODEX_SESSIONS = ".codex/sessions/2026/12/19"
AGY_CONVERSATIONS = ".gemini/antigravity-cli/conversations"
# The step types of a user message and of a reply in an agy conversation file (agy 1.6.1).
AGY_USER, AGY_REPLY = 14, 15


def rollout(folder, session, source, messages, notes=(), age=0):
    """A Codex rollout file as Codex 0.179 writes it, modified `age` seconds ago.

    The first line gives the session. Codex's own instructions come as a user
    response item, then each user message as an event, then the `notes`.
    """
    meta = {"type": "session_meta", "payload": {"id": session, "session_id": session, "source": source}}
    rules = {"type": "message", "role": "user", "content": [{"type": "input_text", "text": "# AGENTS.md instructions"}]}
    users = [
        {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "UserMessage", "content": [{"type": "text", "text": text}]}}}
        for text in messages
    ]
    others = [{"type": "response_item", "payload": {"type": "function_call_output", "output": note}} for note in notes]
    lines = [meta, {"type": "response_item", "payload": rules}, *users, *others]
    path = folder / f"rollout-2026-12-19T18-14-46-{session}.jsonl"
    path.write_text("\n".join(json.dumps(line) for line in lines) + "\n")
    seconds = time.time() - age
    os.utime(path, (seconds, seconds))


def conversation(folder, session, steps, age=0):
    """An agy conversation file with its steps as (step type, text), modified `age` seconds ago."""
    path = folder / f"{session}.db"
    with closing(sqlite3.connect(path)) as db:
        db.execute("CREATE TABLE steps (idx integer PRIMARY KEY, step_type integer, step_payload blob)")
        db.executemany(
            "INSERT INTO steps VALUES (?, ?, ?)",
            [(idx, kind, b"\x08\x0e*" + text.encode()) for idx, (kind, text) in enumerate(steps)],
        )
        db.commit()
    seconds = time.time() - age
    os.utime(path, (seconds, seconds))


def first_task(bench, name):
    """The first message of an agy worker in quiet mode, which ends with
    its task line. A Codex worker gets it without the rules."""
    return f"Workbench worker task: {name}.\n\n{BODY}\n\n{QUIET_STEP}\n\n{bench.task(name, 'quiet')}"


def test_resume_account(bench):
    """A resume opens the session in the account of the first start, also after the project has another one."""
    run, cwd = str(bench.run_folder), str(bench.root)
    bench.allow_start("t9")
    for name in ("claude-team", "codex-team", "grok-1", "agy-1", "claude-new", "codex-new"):
        bench.account(name)
        bench.sign_in(name)
    for name in ("claude-new", "codex-new"):
        bench.launcher("--project-account", name, cwd=cwd)
    accounts = bench.workbench / "accounts"
    codex_id, agy_id, known = (f"{digit * 8}-3e03-7783-baf1-f30fe74e8b35" for digit in "567")
    for account, folder, make, args in (
        ("codex-team", ".codex/sessions/2026/12/19", rollout, ("cli", [first_task(bench, "codex")])),
        ("agy-1", AGY_CONVERSATIONS, conversation, ([(AGY_USER, first_task(bench, "agy"))],)),
    ):
        (accounts / account / folder).mkdir(parents=True)
        make(accounts / account / folder, codex_id if make is rollout else agy_id, *args)
    # Codex in a folder of the user has its sessions beside its other files.
    own = bench.home / ".codex-own"
    (own / "sessions").mkdir(parents=True, mode=0o700)
    (own / "auth.json").touch(mode=0o600)
    (accounts / "codex-own").mkdir(mode=0o700)
    (accounts / "codex-own/.ready").touch(mode=0o600)
    (accounts / "codex-own/.linked").write_text(f"{own}\n")
    (accounts / "codex-own/.linked").chmod(0o600)
    rollout(own / "sessions", known, "cli", [first_task(bench, "own")])

    for name, account, session in (
        ("claude", "claude-team", known), ("codex", "codex-team", codex_id), ("grok", "grok-1", known), ("agy", "agy-1", agy_id),
        ("own", "codex-own", known),
    ):
        tool = account.partition("-")[0]
        old = exited(bench, "t5", name, tool, account=account, session=known)
        bench.can("events", {"terminals": [old]})
        code, out, err, calls = bench.herd("resume", "--run", run, name, "Go on.")
        check(f"a {account} worker resumes", code == 0, err)
        _, labels, argv = launch(calls)
        check("it keeps its account and session",
              argv[2] == account == out["account"] and f"account={account}" in labels and session in argv, (argv, labels, out))
    # The project now has the account of the worker, and then another person signs in to it.
    bench.launcher("--project-account", "claude-team", cwd=cwd)
    bench.can("events", {"terminals": [exited(bench, "t5", "login", "claude", account="claude-team", session=known)]})
    bench.sign_in("claude-team", "somebody else")
    result = bench.herd("resume", "--run", run, "login", "Go on.")
    refused("a resume with an account of another login", result, "another person or team is signed in")
    check("the user must hear why", result[2]["code"] == "account" and "Tell the user" in result[2]["next"], result[2])
    check("it does not use up that resume", not (bench.logs / "login.a1.resume").exists())
    # That problem is not one of a worker with another account, and a new choice repairs it.
    bench.can("events", {"terminals": [exited(bench, "t5", "apart", "claude", account="claude-new", session=known)]})
    code, _, err, calls = bench.herd("resume", "--run", run, "apart", "Go on.")
    check("a worker with another account resumes", code == 0 and launch(calls)[2][2] == "claude-new", err)
    bench.launcher("--project-account", "claude-team", cwd=cwd)
    bench.can("events", {"terminals": [exited(bench, "t5", "login", "claude", account="claude-team", session=known)]})
    code, _, err, _ = bench.herd("resume", "--run", run, "login", "Go on.")
    check("a new choice of the account lets it resume", code == 0, err)
    bench.sign_in("claude-team")
    bench.launcher("--project-account", "claude-new", cwd=cwd)

    # From a session of a connected Antigravity account, whose HOME is in the Workbench folder.
    bench.can("events", {"terminals": [exited(bench, "t5", "nested", "claude", account="claude-team", session=known)]})
    code, _, err, calls = bench.herd("resume", "--run", run, "nested", "Go on.", HOME=str(accounts / "agy-1"))
    check("the HOME of an Antigravity account does not matter", code == 0 and launch(calls)[2][2] == "claude-team", err)
    bench.can("events", {"terminals": [exited(bench, "t5", "gone", "claude", account="claude-gone", session=known)]})
    for _ in range(2):
        refused("a resume in an account that cannot start", bench.herd("resume", "--run", run, "gone", "Go on."), "there is no account claude-gone")
    check("it does not use up the resume", not (bench.logs / "gone.a1.resume").exists())
    bench.can("events", {"terminals": [terminal("t5", "claude", run, labels={"account": "claude-team"})]})
    check("status names the account", status_rows(bench)["claude"]["account"] == "claude-team")
    code, out, _, _ = bench.herd("status", "--run", run)
    check("the short status too", out["workers"][0]["account"] == "claude-team", out)


def resume_ready(bench):
    bench.allow_start("t9")
    sessions = bench.workbench / "accounts/codex-default" / CODEX_SESSIONS
    conversations = bench.workbench / "accounts/agy-default" / AGY_CONVERSATIONS
    for folder in (sessions, conversations):
        folder.mkdir(parents=True, exist_ok=True)
    return sessions, conversations


def test_resume(bench):
    """Resume reopens the session of a finished worker once, in a new terminal and round.

    It refuses a live worker and a worker that the coordinator stopped. It
    reports `lost` once when it cannot find the session.
    """
    run = str(bench.run_folder)
    cwd = str(bench.root)
    bench.allow_start("t9")
    bench.can("events", {"terminals": []})
    created = int(time.time() * 1000) - MINUTE_MS

    def crashed(address, name, tool, **labels):
        return terminal(
            address, name, run, state="finished", status=None, exit_code=1, reason="exited",
            created_ms=created, labels={"tool": tool, "cwd": cwd, **labels},
        )

    def resume(name, text="Go on.", **env):
        return bench.herd("resume", "--run", run, name, text, **env)

    code, out, err, calls = bench.start("crash", "claude-worker", "--cwd", cwd)
    start_options, start_labels, start_argv = launch(calls)
    start_rules = kickoff(start_argv)[0]
    session = dict(label.split("=", 1) for label in start_labels).get("session", "")
    old = crashed("t5", "crash", "claude", session=session)
    bench.can("events", {"terminals": [old]})
    bench.can("exec", printed("/another/root\n"))
    refused("resume with another root", resume("crash"), "Workbench root")
    bench.can("exec", bench.core_root)
    code, out, err, calls = resume("crash")
    report = bench.report("crash", 1, 2)
    message = bench.logs / "crash.msg.1.md"
    notice = f"Message 1: {message}. Report: {report}. Mode: quiet."
    options, labels, argv = launch(calls) if code == 0 else ([], [], [])
    # The rules of the start, with the report file of the new round in the task line.
    resume_rules = start_rules.replace(str(bench.report("crash")), str(report))
    check(
        "resume starts the session again in a new terminal and round",
        code == 0
        and out["terminal"] == "t9"
        and out["effects"] == "applied"
        and out["report"] == str(report)
        and out["next"],
        err or out,
    )
    check(
        "a Claude resume passes the session id, replaces its recorded rules and settings, and gives the message notice",
        argv
        == [
            "workbench", "--account-helper", "claude-default", "herd",
            *command_args("claude", "worker"), "--resume", session, "--system-prompt-snapshot", "off",
            "--settings", value(argv, "--settings"), "--append-system-prompt", resume_rules, notice,
        ]
        and json.loads(value(argv, "--settings")) == worker_settings(bench)
        and start_rules.startswith(f"{BODY}\n\n")
        and resume_rules.endswith(f"{TASK_LEAD}\n\n{bench.task('crash', 'quiet', report=report)}")
        and message.read_text() == "Go on.",
        argv,
    )
    check(
        "a resume keeps the name, the cwd, the attempt and the session",
        value(options, "--name") == value(start_options, "--name")
        and value(options, "--cwd") == cwd
        and {"attempt=1", f"session={session}", "name=crash"} <= set(labels),
        (options, labels),
    )
    check(
        "a resume records the new round and removes the old terminal",
        json.loads((bench.logs / "crash.rounds.json").read_text()) == {"1": 2} and ["rm", "t5", "--json"] in calls,
        calls,
    )
    refused("a second resume of an attempt", resume("crash"), "once")
    replacement = terminal("t9", "crash", run, labels=dict(label.split("=", 1) for label in labels))
    bench.can("events", {"terminals": [old, replacement]})
    code, out, err, _ = bench.herd("status", "--run", run)
    check("a retained old terminal cannot claim the new round", [w["terminal"] for w in out["workers"]] == ["t9"], err or out)
    bench.can("events", {"terminals": [old]})
    bench.can("rm", {})
    code, out, err, _ = bench.herd("stop", "--run", run, "crash")
    failures = bench.logs / "failed-starts.json"
    check("cleanup of a replaced terminal is not a failed start",
          code == 0 and (not failures.exists() or "crash" not in json.loads(failures.read_text())), err or out)

    bench.can("events", {"terminals": [terminal("t5", "alive", run, labels={"session": session, "cwd": cwd})]})
    refused("a resume of a live worker", resume("alive"), "live")
    halted = crashed("t6", "halted", "claude", session=session)
    bench.can("events", {"terminals": [{**halted, "reason": "killed"}]})
    refused("a resume of a worker that the coordinator stopped", resume("halted"), "stopped")
    bench.can("events", {"terminals": []})
    refused("a resume of a removed worker", resume("halted"), "no terminal")

    sessions = bench.workbench / "accounts/codex-default" / CODEX_SESSIONS
    sessions.mkdir(parents=True, exist_ok=True)
    codex_id = "01a29028-3e03-7783-baf1-f30fe74e8b35"
    rollout(sessions, codex_id, "cli", [first_task(bench, "cx"), "Message 1: ..."])
    # A subagent of the worker can get the same task line.
    rollout(sessions, "22222222-3e03-7783-baf1-f30fe74e8b35", {"subagent": "explorer"}, [first_task(bench, "cx")])
    conversations = bench.workbench / "accounts/agy-default" / AGY_CONVERSATIONS
    conversations.mkdir(parents=True, exist_ok=True)
    agy_id = "182867b3-80cd-469f-b8b1-8b2f455c8582"
    conversation(conversations, agy_id, [(AGY_USER, first_task(bench, "ag")), (AGY_REPLY, "OK")])
    conversation(conversations, "33333333-80cd-469f-b8b1-8b2f455c8582", [(AGY_USER, "other")])
    grok_id = "44444444-80cd-469f-b8b1-8b2f455c8582"
    # Another coordinator, in the other mode, has these workers now.
    bench.can("events", {"terminals": [
        {**old, "parent": COORDINATOR}
        for old in (
            crashed("t5", "cx", "codex"),
            crashed("t6", "ag", "agy", role="reviewer"),
            crashed("t7", "gk", "grok", session=grok_id),
        )
    ]})
    bench.can("get", record(COORDINATOR, status={"app": "codex", "state": "working"}))
    for name, tool, session_args in (
        ("cx", "codex", [codex_id]),
        ("ag", "agy", ["--conversation", agy_id, "-i"]),
        ("gk", "grok", ["-r", grok_id]),
    ):
        code, out, err, calls = resume(name)
        argv = launch(calls)[2] if code == 0 else []
        report = bench.report(name, 1, 2)
        notice = f"Message 1: {bench.logs / f'{name}.msg.1.md'}. Report: {report}. Mode: send."
        words = ["workbench", "--account-helper", f"{tool}-default", "herd"]
        if tool == "codex":
            words.append("resume")
        words.extend(command_args(tool, "reviewer" if tool == "agy" else "worker"))
        rules, message = kickoff(argv) if argv else ("", "")
        system = {
            "codex": ["-c", f"developer_instructions={json.dumps(rules, ensure_ascii=False)}"],
            "grok": ["--rules", rules],
            "agy": [],
        }[tool]
        check(f"a {tool} resume finds and passes its session id", argv == [*words, *session_args, *system, message], err or argv)
        # The session keeps the start's rules, which name another mode.
        check(
            f"a {tool} resume gives the current delivery step, then the message with its mode",
            message.startswith("Delivery in send mode:")
            and SEND_STEP in message
            and QUIET_STEP not in message
            and message.endswith(f"\n\n{notice}"),
            message,
        )
        check(f"a {tool} resume does not read as the start of a worker", "Brief:" not in message, message)
        if tool != "agy":
            model = "gpt-6.3-astra" if tool == "codex" else DEFAULT
            task = bench.task(name, "send", model=model, report=report)
            check(
                f"a {tool} resume passes the rules with the current task line",
                rules.startswith(f"{BODY}\n\n") and SEND_STEP in rules and rules.endswith(f"\n\n{TASK_LEAD}\n\n{task}"),
                rules,
            )

    # A coordinator's personal session and links into it are never candidates.
    personal = bench.home / CODEX_SESSIONS
    personal.mkdir(parents=True)
    rollout(personal, "fa222222-3e03-7783-baf1-f30fe74e8b35", "cli", [first_task(bench, "cxlost")])
    (sessions / "rollout-linked.jsonl").symlink_to(next(personal.iterdir()))
    bench.can("get", coordinator("claude-code"))
    bench.can("events", {"terminals": [crashed("t8", "cxlost", "codex")]})
    result = resume("cxlost")
    refused("a resume without a session", result, "lost", [])
    check("a lost session has the code lost", result[2].get("code") == "lost" and "tell the user" in result[2]["next"].lower(), result)
    refused("a second resume of a lost session", resume("cxlost"), "once")

    bench.can("events", {"terminals": [crashed("t7", "gk2", "grok", session=grok_id)]})
    bench.can("run", {"error": "spawn failed"}, code=1)
    refused("a resume that hc refused", resume("gk2"), "spawn failed", ["run"])
    bench.can("run", {"address": "t9"})
    code, _, err, _ = resume("gk2")
    check("a refused resume does not use up the resume", code == 0, err)


def test_resume_session_match(bench):
    """A resume opens only the session whose first user message is the worker's.

    The coordinator's own session can mention the report path later and be
    newer. More than one match is lost, never a guess.
    """
    run = str(bench.run_folder)
    sessions, conversations = resume_ready(bench)
    worker_id = "aaaaaaaa-3e03-7783-baf1-f30fe74e8b35"
    rollout(sessions, worker_id, "cli", [first_task(bench, "cm")], age=30)
    note = f"report_path: {bench.report('cm')}"
    rollout(sessions, "bbbbbbbb-3e03-7783-baf1-f30fe74e8b35", "cli", ["Build the feature."], notes=[note])
    agy_worker = "cccccccc-80cd-469f-b8b1-8b2f455c8582"
    conversation(conversations, agy_worker, [(AGY_USER, first_task(bench, "am")), (AGY_REPLY, "OK")], age=30)
    agy_mention = [(AGY_USER, "Build the feature."), (AGY_REPLY, f"report_path: {bench.report('am')}")]
    conversation(conversations, "dddddddd-80cd-469f-b8b1-8b2f455c8582", agy_mention)
    for name, tool, role, session in (("cm", "codex", "worker", worker_id), ("am", "agy", "reviewer", agy_worker)):
        bench.can("events", {"terminals": [exited(bench, "t5", name, tool, role=role)]})
        code, out, err, calls = bench.herd("resume", "--run", run, name, "Go on.")
        check(
            f"a {tool} resume opens the worker's session, not a newer one that mentions its report",
            code == 0 and out["session"] == session and session in launch(calls)[2],
            err or out,
        )

    for twin in ("eeeeeeee", "ffffffff"):
        rollout(sessions, f"{twin}-3e03-7783-baf1-f30fe74e8b35", "cli", [first_task(bench, "cy")])
    bench.can("events", {"terminals": [exited(bench, "t5", "cy", "codex")]})
    result = bench.herd("resume", "--run", run, "cy", "Go on.")
    refused("a resume with two matching sessions", result, "2 sessions")
    check("two matching sessions are lost", result[2].get("code") == "lost" and len(result[2].get("sessions", [])) == 2, result[2])


def test_unconfirmed_resume(bench):
    run = str(bench.run_folder)
    resume_ready(bench)
    session = "12121212-80cd-469f-b8b1-8b2f455c8582"
    old = exited(bench, "t5", "uncertain", "claude", session=session)
    bench.can("events", {"terminals": [old]})
    bench.can("run", {})
    result = bench.herd("resume", "--run", run, "uncertain", "Go on.")
    check("the resume has no confirmed address", result[2]["effects"] == "unknown", result)
    rows = status_rows(bench)
    check("an unconfirmed resume keeps the only exit visible", "uncertain" in rows, rows)
    new = terminal("t9", "uncertain", run)
    bench.can("events", {"terminals": [old, new]})
    code, out, err, _ = bench.herd("status", "--run", run)
    check("only the replacement reports after it appears",
          code == 0 and [w["terminal"] for w in out["workers"]] == ["t9"], err or out)
    bench.can("events", {"terminals": [old]})
    bench.can("rm", {})
    code, _, err, _ = bench.herd("stop", "--run", run, "uncertain")
    failures = bench.logs / "failed-starts.json"
    check("an exit without a confirmed replacement still counts",
          code == 0 and failures.exists() and "uncertain" in json.loads(failures.read_text()), err)


def test_resume_claim_release(bench):
    """A resume that fails before the terminal starts frees its claim."""
    run = str(bench.run_folder)
    resume_ready(bench)
    session = "34343434-80cd-469f-b8b1-8b2f455c8582"
    bench.can("events", {"terminals": [exited(bench, "t5", "freed", "claude", session=session)]})
    # The next message number gets one more digit, so its file name is too long.
    blocker = bench.logs / f"freed.msg.{'9' * (255 - len('freed.msg..md'))}.md"
    blocker.write_text("old")
    result = bench.herd("resume", "--run", run, "freed", "Go on.")
    blocker.unlink()
    refused("a resume that cannot write its message", result, "name too long")
    code, out, err, _ = bench.herd("resume", "--run", run, "freed", "Go on.")
    check("a resume that failed before the start does not use up the resume", code == 0, err or out)


def test_owns_resume(bench):
    """A resume checks the paths of its attempt again."""
    run = str(bench.run_folder)
    resume_ready(bench)
    src = str(bench.root / "repo/src")
    session = "78787878-80cd-469f-b8b1-8b2f455c8582"
    owns_file(bench, "own-back").write_text(json.dumps({"paths": [src]}))
    owns_file(bench, "own-taker").write_text(json.dumps({"paths": [f"{src}/x.py"]}))
    old = exited(bench, "t5", "own-back", "claude", session=session)
    taker = terminal("t6", "own-taker", run, parent="t99")
    bench.can("events", {"terminals": [old, taker]})
    result = bench.herd("resume", "--run", run, "own-back", "Go on.")
    refused("a resume on paths that another worker took", result, "own-taker")
    check("a refused resume gives the code and keeps its paths", result[2].get("code") == "owns_overlap" and owns_file(bench, "own-back").exists(), result[2])
    bench.can("events", {"terminals": [old]})
    code, out, err, _ = bench.herd("resume", "--run", run, "own-back", "Go on.")
    check("a refused resume does not use up the resume, and a resume gives its paths", code == 0 and out["owns"] == [src], err or out)


if __name__ == "__main__":
    run_tests(globals())
