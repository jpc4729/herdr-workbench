"""Test how herd.py shows, messages and waits for the workers of a run, on a fake hc."""

import hashlib
import json
import os
import re
import subprocess as sp
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "support"))
from herd_bench import (
    BRIEF_HASH,
    COORDINATOR,
    DIRECT_ARGS,
    MINUTE_MS,
    NOW_MS,
    REPO,
    SCRIPT,
    check,
    coordinator,
    exited,
    herd_options,
    launch,
    owns_file,
    record,
    refused,
    run_tests,
    running,
    sends,
    snapshot,
    status_rows,
    terminal,
    value,
)


def test_send(bench):
    """A follow-up goes in a message file. One notice line names it and the next report."""
    run = str(bench.run_folder)
    bench.can("events", snapshot(bench))
    bench.can("send", {"started": True, "turn": 2})
    text = 'Fix "it\'s" $HOME -- now.\n`ls` and \'quotes\'.\n'
    code, out, err, calls = bench.herd("send", "--run", run, "build", text)
    message = bench.logs / "build.msg.1.md"
    report = bench.report("build", 1, 2)
    check("send reaches the right worker", code == 0 and out["terminal"] == "t5", err or out)
    check("send keeps the exact text in a message file", message.read_text() == text)
    check(
        "send types one notice line",
        sends(calls) == [["send", "--json", "--", "t5", f"Message 1: {message}. Report: {report}."]],
        calls,
    )
    check(
        "send gives the message, the next report, the next step and its effects",
        out["message"] == str(message)
        and out["report"] == str(report)
        and out["effects"] == "applied"
        and out["next"],
        out,
    )

    source = bench.root / "message.md"
    source.write_text("Second -- text.\n")
    code, out, err, calls = bench.herd("send", "--run", run, "build", "--text-file", str(source))
    message = bench.logs / "build.msg.2.md"
    check("send reads --text-file", code == 0 and message.read_text() == "Second -- text.\n", err or out)
    check(
        "each send has a new number and round",
        sends(calls)[0][-1] == f"Message 2: {message}. Report: {bench.report('build', 1, 3)}.",
        calls,
    )

    for name in ("other", "twin", "old"):
        result = bench.herd("send", "--run", run, name, "Hi.")
        refused(f"send to ineligible worker {name}", result, name)

    bench.can("send", "blocked", code=1)
    result = bench.herd("send", "--run", run, "build", "Hi.")
    refused("a refused send", result, "blocked", ["send"])
    check(
        "a refused send keeps no message and has no effects",
        result[2]["effects"] == "none" and not (bench.logs / "build.msg.3.md").exists(),
        result,
    )

    # A request can reach the worker even if hc cannot confirm it.
    uncertain = (("truncated reply", '{"started":', 0), ("interrupted send", None, -15))
    for number, (name, reply, code) in enumerate(uncertain, start=3):
        bench.can("send", reply, code)
        result = bench.herd("send", "--run", run, "build", "Hi.")
        refused(name, result, "before retrying", ["send"])
        check(f"{name} has unknown effects", result[2]["effects"] == "unknown", result)
        check(
            f"{name} keeps its message",
            (bench.logs / f"build.msg.{number}.md").read_text() == "Hi.",
        )
    rows = status_rows(bench)
    check(
        "status reads the round of the last uncertain send",
        rows["build"]["report_path"] == str(bench.report("build", 1, 5))
        and rows["build"]["needs_report"]
        and not rows["build"]["report"],
        rows,
    )

    bench.can("send", {"started": False})
    code, out, err, _ = bench.herd("send", "--run", run, "build", "Hi.")
    check(
        "a delivered send without a turn start gives a warning",
        code == 0
        and out["warning"] == "turn_start_unobserved"
        and "do not resend" in out["next"].lower()
        and out["effects"] == "applied",
        err or out,
    )


def test_send_holds(bench):
    """Send refuses empty text and holds a worker that cannot take a message.

    Both happen before send writes a file.
    """
    run = str(bench.run_folder)
    terminals = [
        terminal("t5", "asks", run, status={"state": "blocked"}),
        terminal("t6", "fresh", run, status={"state": "idle"}, turn=0),
        terminal("t7", "silent", run, status=None, turn=0),
        terminal("t8", "gone", run, state="finished", status=None, exit_code=0),
        # Claude's agent view clears the status, and hc does not hold the send.
        terminal("t10", "viewing", run, status=None, turn=2),
        terminal("t9", "ready", run, status={"state": "done"}),
    ]
    bench.can("events", {"terminals": terminals})
    bench.can("send", {"started": True})
    before = sorted(bench.logs.iterdir())
    holds = (
        ("asks", "blocked"),
        ("fresh", "no_first_turn"),
        ("silent", "no_first_turn"),
        ("gone", "exited"),
        ("viewing", "no_status"),
    )
    for name, hold in holds:
        result = bench.herd("send", "--run", run, name, "Hi.")
        refused(f"send to a worker with hold {hold}", result, name)
        err = result[2]
        check(
            f"send names the hold {hold}",
            err.get("hold") == hold and err.get("sent") is False and err["effects"] == "none",
            err,
        )
    check("an empty status says to read the screen", "hc read t10" in err["next"], err)
    empty =bench.root / "empty.md"
    empty.write_text(" \n")
    for text in (("",), (" \n\t",), ("--text-file", str(empty))):
        result = bench.herd("send", "--run", run, "ready", *text)
        refused(f"send of empty text {text!r}", result, "empty")
        check(f"send of empty text {text!r} asks hc nothing", result[3] == [], result[3])
    check("a refused send writes no file", sorted(bench.logs.iterdir()) == before)
    bench.can("events", {"terminals": []})


def test_uncertain_send(bench):
    """After a send that hc did not confirm, status names the message to send again."""
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    bench.can("events", {"terminals": [terminal("t5", "unsure", run, status=done)]})
    bench.report("unsure").write_text("Blocked: which port?\n")
    bench.can("send", '{"started":')
    refused("a cut send reply", bench.herd("send", "--run", run, "unsure", "Use 8080."), "before retrying", ["send"])
    message = bench.logs / "unsure.msg.1.md"
    row = status_rows(bench)["unsure"]
    step = row["next"]
    check("status names the unconfirmed message", row.get("unconfirmed_message") == str(message), row)
    check(
        "the step sends the unconfirmed message again before it asks for a report",
        "hc read t5" in step
        and "--text-file" in step
        and str(message) in step
        and step.index("--text-file") < step.index("Write your report"),
        step,
    )
    # A long turn can scroll the line off the screen, so the screen proves nothing then.
    bench.can("events", {"terminals": [terminal("t5", "unsure", run, status=done, turn=2)]})
    row = status_rows(bench)["unsure"]
    check(
        "after a new turn of the worker, status asks only for the report",
        row["unconfirmed_message"] is None and "--text-file" not in row["next"] and "Write your report" in row["next"],
        row,
    )
    bench.can("events", {"terminals": [terminal("t5", "unsure", run, status=done)]})
    check("while the turn is unchanged, status still names the message", status_rows(bench)["unsure"]["unconfirmed_message"] == str(message))
    bench.can("send", {"started": True, "turn": 2})
    code, out, err, _ = bench.herd("send", "--run", run, "unsure", "--text-file", str(message))
    check("the message goes again in a new round", code == 0 and out["report"] == str(bench.report("unsure", 1, 3)), out or err)
    row = status_rows(bench)["unsure"]
    check(
        "a confirmed send leaves no unconfirmed message",
        row["unconfirmed_message"] is None and "--text-file" not in row["next"],
        row,
    )
    bench.can("events", {"terminals": [terminal("t6", "cut", run, turn=0)]})
    bench.can("interrupt", {"outcome": "stopped"})
    bench.can("send", '{"started":')
    refused("a cut reply after interrupt", bench.herd("send", "--run", run, "cut", "Stop.", "--interrupt"), "before retrying", ["send"])
    bench.can("events", {"terminals": [terminal("t6", "cut", run, status=done, turn=1)]})
    row = status_rows(bench)["cut"]
    check("the interrupted turn cannot confirm delivery", row["unconfirmed_message"] == str(bench.logs / "cut.msg.1.md"), row)
    bench.can("events", {"terminals": []})


def test_interrupt(bench):
    """Send --interrupt presses the stop key once, only on a working turn.

    An ignored press is not repeated, and the text is delivered as an ordinary message.
    """
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    terminals = [
        terminal("t5", "busy", run),
        terminal("t6", "rest", run, status=done),
        terminal("t8", "deaf", run),
        # A first turn that still works shows turn 0.
        terminal("t9", "first", run, turn=0),
    ]
    bench.can("events", {"terminals": terminals})
    bench.can("send", {"started": True, "turn": 2})
    bench.can("interrupt", {"key": "esc", "outcome": "stopped"})

    def interrupts(calls):
        return [c for c in calls if c[0] == "interrupt"]

    code, out, err, calls = bench.herd("send", "--run", run, "first", "Change course.", "--interrupt")
    check(
        "send --interrupt cuts a working first turn at turn 0",
        code == 0 and "t9" in interrupts(calls)[0] and out["interrupt"]["interrupted"] is True,
        err or out,
    )

    code, out, err, calls = bench.herd("send", "--run", run, "busy", "Change course.", "--interrupt")
    check(
        "send --interrupt cuts a working turn, then sends",
        code == 0
        and [c[0] for c in calls if c[0] in ("interrupt", "send")] == ["interrupt", "send"]
        and "t5" in interrupts(calls)[0]
        and out["interrupt"]["pressed"] is True
        and out["interrupt"]["interrupted"] is True,
        err or out,
    )
    code, out, err, calls = bench.herd("send", "--run", run, "rest", "Hi.", "--interrupt")
    check(
        "send --interrupt presses nothing when the turn has ended",
        code == 0 and not interrupts(calls) and out["interrupt"]["pressed"] is False and out["sent"] is True,
        err or out,
    )

    bench.can("interrupt", {"key": "esc", "outcome": "still_working"})
    code, out, err, calls = bench.herd("send", "--run", run, "deaf", "Stop.", "--interrupt")
    check(
        "an ignored interrupt delivers the text as an ordinary message",
        code == 0
        and out["interrupt"] == {"pressed": True, "interrupted": False, "outcome": "still_working"}
        and len(sends(calls)) == 1,
        err or out,
    )
    code, out, err, calls = bench.herd("send", "--run", run, "deaf", "Stop now.", "--interrupt")
    check(
        "after an ignored interrupt, send never presses again",
        code == 0 and not interrupts(calls) and out["interrupt"]["pressed"] is False and len(sends(calls)) == 1,
        err or out,
    )
    # hc can press the key and then fail to reply.
    bench.can("interrupt", '{"key":')
    result = bench.herd("send", "--run", run, "busy", "Again.", "--interrupt")
    refused("an interrupt without a clear answer", result, "hc interrupt")
    check("an interrupt without a clear answer has unknown effects", result[2]["effects"] == "unknown", result)
    bench.can("events", {"terminals": []})


def test_interrupt_failure(bench):
    run = str(bench.run_folder)
    bench.can("events", {"terminals": [terminal("t5", "redirect", run)]})
    bench.can("interrupt", {"outcome": "stopped"})
    bench.can("send", "refused", code=1)
    result = bench.herd("send", "--run", run, "redirect", "Change course.", "--interrupt")
    err = result[2]
    check("a refused message does not undo the interrupt", result[0] == 1 and err["effects"] == "applied"
          and err["sent"] is False and err["interrupt"]["interrupted"] and "hc read t5" in err["next"], err)
    bench.can("send")


def test_interrupt_prepare(bench):
    run = str(bench.run_folder)
    bench.can("events", {"terminals": [terminal("t5", "late", run)]})
    bench.can("interrupt", {"outcome": "stopped"})
    blocker = bench.logs / f"late.msg.{'9' * (255 - len('late.msg..md'))}.md"
    blocker.write_text("old")
    result = bench.herd("send", "--run", run, "late", "Change course.", "--interrupt")
    blocker.unlink()
    refused("an unwritable message must not interrupt work", result, "name too long")
    check("no stop key before the message is ready", not any(c[0] == "interrupt" for c in result[3]), result)


def test_interrupt_exit(bench):
    """A worker that exits after the stop key gets no message, and the stop key had effects."""
    run = str(bench.run_folder)
    bench.can("events", {"terminals": [terminal("t5", "quits", run)]})
    bench.can("interrupt", {"key": "esc", "outcome": "exited"})
    bench.can("send", {"error": "the terminal finished"}, code=1)
    result = bench.herd("send", "--run", run, "quits", "Change course.", "--interrupt")
    refused("a send after the worker exited at the stop key", result, "exited")
    err = result[2]
    check(
        "the result says that the worker exited, with applied effects and the recovery steps",
        err["effects"] == "applied"
        and err.get("sent") is False
        and err.get("interrupt", {}).get("outcome") == "exited"
        and "hc read t5" in err["next"]
        and "resume or restart" in err["next"]
        and not sends(result[3])
        and not list(bench.logs.glob("quits.msg.*.md")),
        err,
    )
    bench.can("send")
    bench.can("events", {"terminals": []})


def test_report_heads(bench):
    """A report counts only with a head of its role. A Waiting report is not a result."""
    run = str(bench.run_folder)
    # (role, report, the turn ended) and what status gives: (line, counts, waits, owes).
    done, works = {"state": "done"}, {"state": "working"}
    cases = (
        ("worker", "Done\n", done, ("Done", True, False, "verify")),
        ("worker", "Partly done: two of three\n", done, ("Partly done: two of three", True, False, "verify")),
        ("worker", "Blocked: needs a key\n", done, ("Blocked: needs a key", True, False, "answer")),
        ("worker", "Answer: 42\n", done, ("Answer: 42", True, False, "verify")),
        ("worker", "Waiting: the build runs\n", done, ("Waiting: the build runs", True, True, None)),
        ("worker", "Doneish\n", done, ("Doneish", False, False, None)),
        ("worker", "P1 a.py:3 | breaks\n", done, ("P1 a.py:3 | breaks", False, False, None)),
        ("reviewer", "I read a.py.\n\nP1 a.py:3 | breaks\n", done, ("P1 a.py:3 | breaks", True, False, "verify")),
        ("reviewer", "I read a.py.\nP1 a.py:3 | breaks\n", works, ("P1 a.py:3 | breaks", True, False, "verify")),
        ("reviewer", "I tried.\nBlocked: no access\n", done, ("Blocked: no access", True, False, "answer")),
        ("reviewer", "\nLooks good.\n", done, ("Looks good.", True, False, "verify")),
        ("reviewer", "Looks good.\n", works, ("Looks good.", False, False, None)),
        ("reviewer", " \n", done, (None, False, False, None)),
        ("reviewer", "Waiting: tests run\nP1 a.py:3 | breaks\n", done, ("Waiting: tests run", True, True, None)),
        ("reviewer", "NONE: read a.py\nWaiting: no more\n", done, ("NONE: read a.py", True, False, "verify")),
        ("reviewer", "All read.\nWaiting: 2 subagents run\n", done, ("Waiting: 2 subagents run", True, True, None)),
        ("reviewer", "# Review\n\nWaiting: tests run\n\nP2 a.py:9 | name\n", done, ("Waiting: tests run", True, True, None)),
        ("reviewer", "**Waiting: tests run**\n", done, ("**Waiting: tests run**", True, True, None)),
        ("reviewer", "- `P1 a.py:3 | breaks`\n", works, ("- `P1 a.py:3 | breaks`", True, False, "verify")),
        # An error or a crash can leave a half-finished text.
        ("reviewer", "# Review\nReading a.py.\n", {"state": "error"}, ("# Review", False, False, None)),
        ("reviewer", "P1 a.py:3 | breaks\n", {"state": "error"}, ("P1 a.py:3 | breaks", True, False, "verify")),
        ("reviewer", "VERDICT: ready | tests passed", works, ("VERDICT: ready | tests passed", True, False, "verify")),
        ("reviewer", "VERDICT: not ready | test failed", works, ("VERDICT: not ready | test failed", True, False, "verify")),
        ("reviewer", "P1 a.py:3 | breaks\nVERDICT: not ready | test failed", works, ("P1 a.py:3 | breaks", True, False, "verify")),
        ("worker", "I did it.\nDone: it works\n", done, ("I did it.", False, False, None)),
    )
    terminals = []
    for number, (role, text, status, _) in enumerate(cases):
        terminals.append(terminal(f"t{60 + number}", f"body{number}", run, status=status, labels={"role": role}))
        bench.report(f"body{number}").write_text(text)
    gone = terminal("t80", "gone", run, state="finished", status=None, exit_code=0, labels={"role": "reviewer"})
    bench.report("gone").write_text("Looks good.\n")
    crashed = terminal("t81", "crashed", run, state="finished", status=None, exit_code=1, labels={"role": "reviewer"})
    bench.report("crashed").write_text("# Review\n\nReading a.py.\n")
    bench.can("events", {"terminals": [*terminals, gone, crashed]})
    rows = status_rows(bench)
    check("a half-finished report of a crashed reviewer does not count", rows["crashed"]["report_ok"] is False, rows["crashed"])
    for number, (role, text, status, expected) in enumerate(cases):
        row = rows[f"body{number}"]
        check(
            f"a {role} with the status {status['state']} and the report {text!r}",
            (row["report"], row["report_ok"], row["waiting"], row["owes"]) == expected,
            row,
        )
    check("a finished reviewer's text counts too", rows["gone"]["owes"] == "verify", rows["gone"])
    code, _, err, _ = bench.herd("ack", "--run", run, "body10")
    check("ack takes a reviewer's report in another form", code == 0, err)
    verdict = "VERDICT: not ready | The input disappeared."
    retry = terminal("t82", "gone", run, state="finished", status=None, exit_code=0,
                     labels={"role": "reviewer", "attempt": "2"})
    bench.can("events", {"terminals": [retry, gone]})
    bench.report("gone").write_text("VERDICT: ready | Original review")
    bench.report("gone", 2).write_text("P1 Input lost.\n" + "detail " * 2000 + "\n" + verdict)
    for action in ("ack", "stop"):
        code, out, err, _ = bench.herd(action, "--run", run, "gone")
        check(f"{action} gives Checks the review even for a long report",
              code == 0 and out["reviews"] == {"gone": "P1 Input lost.\n" + verdict}, err or out)
    bench.report("gone", 2).write_text("**Waiting:** Checking\nVERDICT: ready | old answer")
    code, out, err, _ = bench.herd("stop", "--run", run, "gone")
    check("a pending report gives no verdict", code == 0 and "reviews" not in out, err or out)
    (bench.logs / "handled.json").unlink()
    bench.can("events", {"terminals": []})


def test_ack(bench):
    """Ack marks the current report as handled. Status shows what the coordinator owes."""
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    lines = {"fixed": "Done: fixed it.", "stuck": "Blocked: needs a key.", "busy": "Waiting: the build runs."}
    terminals = [terminal(f"t{30 + i}", name, run, status=done) for i, name in enumerate(lines)]
    for name, line in lines.items():
        bench.report(name).write_text(f"{line}\n")
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench)
    check("an unhandled result owes a check", rows["fixed"]["unhandled"] is True and rows["fixed"]["owes"] == "verify", rows)
    check("an unhandled blocker owes an answer", rows["stuck"]["unhandled"] is True and rows["stuck"]["owes"] == "answer", rows)
    step = rows["stuck"]["next"]
    check("an approval goes directly to the worker", "direct the user to t31" in step and "Never relay approval" in step, step)
    check("the answer to a blocker needs no ack, as the send starts a new round", "herd.py send" in step and "herd.py ack" not in step, step)
    check("a Waiting report owes nothing", rows["busy"]["unhandled"] is False and rows["busy"]["owes"] is None, rows)

    code, out, err, calls = bench.herd("ack", "--run", run, "fixed")
    check(
        "ack exits 0 and changes no terminal",
        code == 0
        and out["effects"] == "applied"
        and out["next"]
        and not [c for c in calls if c[0] in ("run", "kill", "rm", "send", "wait")],
        err or out,
    )
    digest = hashlib.sha256(bench.report("fixed").read_bytes()).hexdigest()
    handled = json.loads((bench.logs / "handled.json").read_text())
    check("ack stores the hash of the report", handled == {"fixed.a1.r1.md": digest}, handled)
    rows = status_rows(bench)
    check("a handled report owes nothing", rows["fixed"]["unhandled"] is False and rows["fixed"]["owes"] is None, rows)
    bench.report("fixed").write_text("Done: fixed it again.\n")
    rows = status_rows(bench)
    check("a changed report is unhandled again", rows["fixed"]["unhandled"] is True, rows)
    exited = terminal("t39", "left", run, state="finished", status=None, exit_code=0)
    bench.report("left").write_text("Done: left.\n")
    bench.can("events", {"terminals": [*terminals, exited]})
    step = status_rows(bench)["left"]["next"]
    check("a finished worker needs no ack before its stop", "herd.py stop" in step and "herd.py ack" not in step, step)
    refused("ack of a Waiting report", bench.herd("ack", "--run", run, "busy"), "Waiting")
    refused("ack of an unknown worker", bench.herd("ack", "--run", run, "nobody"), "nobody")
    bench.can("events", {"terminals": []})


def test_work_changed(bench):
    """Status shows when the owned files changed after the ack of the report."""
    run = str(bench.run_folder)
    work = bench.root / "work"
    (work / "pkg/.git").mkdir(parents=True)
    code_file = work / "pkg/a.py"
    code_file.write_text("one\n")
    done = {"app": "claude-code", "state": "done"}
    owns_file(bench, "wc-own").write_text(json.dumps({"paths": [str(work / "pkg"), str(work / "new.md")]}))
    for name in ("wc-own", "wc-plain"):
        bench.report(name).write_text("Done: it works.\n")
    bench.can("events", {"terminals": [terminal("t5", "wc-own", run, status=done), terminal("t6", "wc-plain", run, status=done)]})
    rows = status_rows(bench)
    check("only a worker with owned paths shows work_changed", rows["wc-own"]["work_changed"] is False and "work_changed" not in rows["wc-plain"], rows)
    check("status shows the owned paths", rows["wc-own"]["owns"] == [str(work / "pkg"), str(work / "new.md")], rows)
    blocked = bench.logs / "acked-work.json.tmp"
    blocked.mkdir()
    refused("a failed write of owned paths", bench.herd("ack", "--run", run, "wc-own"), "acked-work.json")
    blocked.rmdir()
    check("a failed ack leaves the report unhandled", status_rows(bench)["wc-own"]["unhandled"])
    for name in ("wc-own", "wc-plain"):
        code, _, err, _ = bench.herd("ack", "--run", run, name)
        check(f"ack of {name} exits 0", code == 0, err)
    check("work is unchanged after the ack", status_rows(bench)["wc-own"]["work_changed"] is False)
    (work / "pkg/.git/index").write_text("x")
    check("a change in a .git folder is not a change of the work", status_rows(bench)["wc-own"]["work_changed"] is False)
    link = work / "pkg/link"
    link.symlink_to(work / "pkg/.git")
    check("a new directory link is a change of the work", status_rows(bench)["wc-own"]["work_changed"] is True)
    link.unlink()
    code_file.write_text("two, longer\n")
    row = status_rows(bench)["wc-own"]
    check("an owned file that changed after the ack shows work_changed", row["work_changed"] is True)
    check(
        "the step for changed work reads the diff and checks the work before a new ack",
        "diff" in row["next"] and str(work / "pkg") in row["next"] and "herd.py ack --run" in row["next"] and "stop" not in row["next"],
        row["next"],
    )
    # A worker in a turn changes its files, and no ack waits for them.
    bench.can("events", {"terminals": [terminal("t5", "wc-own", run), terminal("t6", "wc-plain", run, status=done)]})
    row = status_rows(bench)["wc-own"]
    check("status compares the owned files only of a worker that it could stop", row["work_changed"] is False and "diff" not in row["next"], row)
    bench.can("events", {"terminals": [terminal("t5", "wc-own", run, status=done), terminal("t6", "wc-plain", run, status=done)]})
    code, _, err, _ = bench.herd("ack", "--run", run, "wc-own")
    row = status_rows(bench)["wc-own"]
    check("a new ack stores the new state", code == 0 and row["work_changed"] is False and "diff" not in row["next"], err or row)
    (work / "new.md").write_text("new\n")
    check("an owned file that appears after the ack shows work_changed", status_rows(bench)["wc-own"]["work_changed"] is True)
    bench.can("events", {"terminals": []})


def test_snapshot_fields(bench):
    """A terminal without a field that herd.py reads gives an error, not an empty value."""
    run = str(bench.run_folder)
    for field in ("labels", "turn", "created_ms", "reason"):
        worker = terminal("t5", "build", run)
        del worker[field]
        bench.can("events", {"terminals": [worker]})
        result = bench.herd("status", "--run", run)
        refused(f"status without {field}", result, f"`{field}`")
        check(f"status without {field} has no effects", result[2]["effects"] == "none", result)
    # The snapshot comes before a stop changes a terminal.
    result = bench.herd("stop", "--run", run)
    refused("stop with an invalid hc record", result, "`reason`")
    check(
        "stop with an invalid hc record changed nothing and tells the user",
        result[2]["effects"] == "none" and "Tell the user" in result[2]["next"] and "Do not retry" not in result[2]["next"],
        result[2],
    )
    for field, wrong in (("labels", {"herd": {"path": run}}), ("turn", True), ("status", {}), ("status", {"state": 1})):
        bench.can("events", {"terminals": [{**terminal("t5", "build", run), field: wrong}]})
        refused(f"status with an invalid {field}", bench.herd("status", "--run", run), f"`{field}`")
    bench.can("events", {"terminals": [terminal("t5", "../other", run)]})
    refused("an unsafe task name", bench.herd("status", "--run", run), "snapshot")
    bench.can("events", {"terminals": [terminal("t5", "build", run), terminal("t6", "build", run)]})
    refused("a send with two live workers of one task", bench.herd("send", "--run", run, "build", "fix"), "build")


def test_short_rows(bench):
    """status and wait print short rows. An absent flag is false. --full gives every field."""
    run = str(bench.run_folder)
    owned = str(bench.root / "short")
    owns_file(bench, "short-ready").write_text(json.dumps({"paths": [owned]}))
    bench.report("short-ready").write_text("Done: it works.\n")
    (bench.logs / "short-busy.progress.md").write_text("Step 2 of 3.")
    terminals = [
        terminal("t5", "short-busy", run, status={"state": "working", "msg": "Tests"}),
        terminal("t6", "short-ready", run, status={"state": "done"}),
        terminal("t7", "short-gone", run, state="finished", status=None, exit_code=0),
        terminal("t8", "short-plain", run),
    ]
    bench.can("events", {"terminals": terminals})
    bench.can("wait", {"reason": "timeout", "children": []})
    always = {"name", "terminal", "tool", "role", "state", "status", "report", "report_path", "owes", "next"}
    more = {
        "short-busy": {"msg", "progress", "progress_age_s"},
        "short-ready": {"owns", "report_exists", "report_ok", "unhandled", "reclaimable"},
        "short-gone": {"exit_code", "exited_without_report"},
        "short-plain": set(),
    }
    # Each call reads the same time, so an age is the same in each row.
    now = {"HERD_NOW_MS": str(time.time_ns() // 1_000_000)}
    full = status_rows(bench, **now)
    status = {row["name"]: row for row in bench.herd("status", "--run", run, **now)[1]["workers"]}
    waited = {row["name"]: row for row in bench.herd("wait", "--run", run, **now)[1]["status"]["workers"]}
    for name, fields in more.items():
        row = status[name]
        check(f"a short row has only the fields that say something: {name}", set(row) == always | fields, row)
        check(f"a short row gives the values of the full row: {name}", row.items() <= full[name].items(), (row, full[name]))
        check(
            f"a full row also gives each false flag and each age: {name}",
            {"needs_report", "stalled", "status_age_s", "turn", "attempt", "round"} <= set(full[name]),
            full[name],
        )
        check(f"a wait gives the short row too: {name}", set(waited[name]) - {"report_text"} == set(row), waited[name])
    check("an exit code of 0 is a value", status["short-gone"]["exit_code"] == 0, status["short-gone"])
    bench.can("events", {"terminals": []})


def test_start_unconfirmed(bench):
    """A worker at turn 0 for 10 minutes after start needs a look at its screen."""
    run = str(bench.run_folder)
    terminals = [
        terminal("t5", "fresh", run, status={"state": "idle"}, turn=0, created_ms=NOW_MS - 9 * MINUTE_MS),
        terminal("t6", "late", run, status=None, turn=0, created_ms=NOW_MS - 10 * MINUTE_MS),
        terminal("t7", "started", run, created_ms=NOW_MS - 60 * MINUTE_MS),
        # hc counts a turn only when the status leaves `working`.
        terminal("t8", "long", run, turn=0, created_ms=NOW_MS - 31 * MINUTE_MS, status_ms=NOW_MS - 31 * MINUTE_MS),
    ]
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench, HERD_NOW_MS=str(NOW_MS))
    check(
        "only a worker at turn 0 for 10 minutes that does not work is unconfirmed",
        {name: row.get("start_unconfirmed") for name, row in rows.items()}
        == {"fresh": False, "late": True, "started": False, "long": False},
        rows,
    )
    check(
        "a long working first turn gets the stall check",
        rows["long"]["stalled"] is True and "hc read t8" in rows["long"]["next"],
        rows["long"],
    )
    step = rows["late"]["next"]
    check(
        "an unconfirmed start says to read the screen and tell the user, without secrets",
        "hc read t6" in step and "tell the user" in step and "tokens" in step,
        step,
    )
    bench.can("events", {"terminals": []})


def test_stalled(bench):
    """A long working status needs a look, never a stop."""
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    terminals = [
        terminal("t5", "quiet", run, status_ms=NOW_MS - 31 * MINUTE_MS),
        terminal("t6", "active", run, status_ms=NOW_MS - 30 * MINUTE_MS),
        terminal("t7", "resting", run, status=done, status_ms=NOW_MS - 60 * MINUTE_MS),
        terminal("t8", "unsaid", run, status=None),
        terminal("t9", "endless", run, status_ms=NOW_MS - 120 * MINUTE_MS),
    ]
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench, HERD_NOW_MS=str(NOW_MS))
    check(
        "only a working status older than 30 minutes is stalled",
        {name: row.get("stalled") for name, row in rows.items()}
        == {"quiet": True, "active": False, "resting": False, "unsaid": False, "endless": True},
        rows,
    )
    step = rows["quiet"]["next"]
    check("a stalled worker gets a screen read, not a stop", "30 minutes" in step and "hc read t5" in step and "Do not stop" in step, step)
    check("a stall under 2 hours is not the last notice", "last" not in step, step)
    step = rows["endless"]["next"]
    check(
        "a stall of 2 hours gives the last notice, and still no stop",
        "last stall notice" in step and "2 hours" in step and "hc read t9" in step and "Do not stop" in step,
        step,
    )

    # A report that is ready before its turn ends is more urgent than the silence.
    terminals = [
        terminal("t5", "ready", run, status_ms=NOW_MS - 31 * MINUTE_MS),
        terminal("t6", "asking", run, status_ms=NOW_MS - 121 * MINUTE_MS),
    ]
    bench.report("ready").write_text("Done: it works.\n")
    bench.report("asking").write_text("Blocked: which port?\n")
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench, HERD_NOW_MS=str(NOW_MS))
    for name, words in (("ready", "Read the file at `report_path`"), ("asking", "Ask the user")):
        row = rows[name]
        check(
            f"a stalled worker with a report gets the step of its report: {name}",
            row["stalled"] is True and words in row["next"] and "did not change" not in row["next"],
            row,
        )
    bench.report("asking").unlink()
    row = status_rows(bench, HERD_NOW_MS=str(NOW_MS))["asking"]
    check("a report does not use up the last stall notice", "This is the last stall notice" in row["next"], row)
    bench.can("events", {"terminals": []})


def test_last_stall_once(bench):
    """The last stall notice shows once for each stall, in status or in wait."""
    run = str(bench.run_folder)
    env = {"HERD_NOW_MS": str(NOW_MS)}

    def stall(minutes):
        worker = terminal("t5", "mute", run, status_ms=NOW_MS - minutes * MINUTE_MS)
        bench.can("events", {"terminals": [worker]})

    stall(121)
    first = status_rows(bench, **env)["mute"]
    check(
        "the first status after 2 hours gives the last stall notice",
        first.get("last_stall_notice") is True and "last stall notice" in first["next"],
        first,
    )
    again = status_rows(bench, **env)["mute"]
    check(
        "the next status does not give the last stall notice again",
        again["stalled"] is True
        and again.get("last_stall_notice") is False
        and "tell the user" not in again["next"]
        and "Do not stop" in again["next"],
        again,
    )
    stall(125)
    bench.can("wait", {"reason": "timeout", "children": []})
    code, out, err, _ = bench.herd("wait", "--run", run, "--timeout", "1", **env)
    row = out["status"]["workers"][0]
    check("a wait gives the last notice of a new stall", code == 0 and row["last_stall_notice"] is True, out or err)
    row = status_rows(bench, **env)["mute"]
    check("a status after that wait does not give it again", row["last_stall_notice"] is False, row)

    # A status that fails after the row of the stall gave no notice, so the next one gives it.
    def stall_beside_error(minutes):
        worker = terminal("t5", "mute", run, status_ms=NOW_MS - minutes * MINUTE_MS)
        bench.can("events", {"terminals": [worker, terminal("t6", "broken", run)]})

    broken = owns_file(bench, "broken")
    broken.write_text(json.dumps({"paths": "src"}))
    stall_beside_error(130)
    refused("a status with an invalid owns file", bench.herd("status", "--run", run, **env), "owns file")
    broken.unlink()
    row = status_rows(bench, **env)["mute"]
    check("a status that failed did not use up the last stall notice", row["last_stall_notice"] is True, row)
    broken.write_text(json.dumps({"paths": "src"}))
    stall_beside_error(135)
    code, out, err, _ = bench.herd("wait", "--run", run, "--timeout", "1", **env)
    check("a wait whose status fails gives the news and no status", code == 1 and out["status"] is None, out or err)
    broken.unlink()
    row = status_rows(bench, **env)["mute"]
    check("a wait whose status failed did not use up the last stall notice", row["last_stall_notice"] is True, row)
    bench.can("events", {"terminals": []})


def test_waiting_idle(bench):
    """A live worker that waits with no change for 30 minutes needs a look."""
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}

    def ended(address, name, minutes, **more):
        age = NOW_MS - minutes * MINUTE_MS
        return terminal(address, name, run, status=done, status_ms=age, **more)

    terminals = [
        ended("t5", "w-recent", 30),
        ended("t6", "w-long", 31),
        terminal("t8", "w-busy", run, status_ms=NOW_MS - 31 * MINUTE_MS),
        ended("t9", "w-done", 31),
    ]
    for worker in terminals[:3]:
        bench.report(worker["labels"]["name"]).write_text("Waiting: a build.\n")
    bench.report("w-done").write_text("Done: built.\n")
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench, HERD_NOW_MS=str(NOW_MS))
    check(
        "only an ended turn that waits over 30 minutes is idle",
        {name: row.get("waiting_idle") for name, row in rows.items()}
        == {"w-recent": False, "w-long": True, "w-busy": False, "w-done": False},
        rows,
    )
    step = rows["w-long"]["next"]
    check(
        "a worker that waits idle gets a screen read, then a wait or the report request",
        all(text in step for text in ("hc read t6", "keep waiting", "Write your report", "usage limit")),
        step,
    )
    step = rows["w-recent"]["next"]
    check("a recent wait keeps waiting", "Wait for its report" in step and "hc read" not in step, step)
    bench.can("events", {"terminals": []})


def test_turn_error(bench):
    """An error, such as an API error or a usage limit, ends the turn, so nothing more comes without a send."""
    run = str(bench.run_folder)
    failed = {"app": "claude-code", "state": "error", "msg": "You've hit your session limit"}
    terminals = [
        terminal("t5", "limited", run, status=failed),
        terminal("t6", "halted", run, status=failed),
        terminal("t7", "result", run, status=failed),
        terminal("t10", "unborn", run, status={"state": "error"}, turn=0, created_ms=NOW_MS - 11 * MINUTE_MS),
        terminal("t11", "works", run),
    ]
    bench.report("halted").write_text("Waiting: the tests run.\n")
    bench.report("result").write_text("Done: it works.\n")
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench, HERD_NOW_MS=str(NOW_MS))
    for name, address in (("limited", "t5"), ("halted", "t6"), ("unborn", "t10")):
        step = rows[name]["next"]
        check(
            f"a turn that ended with an error reads the screen and names the usage limit: {name}",
            "ended with an error" in step
            and f"hc read {address}" in step
            and "usage limit, do not send" in step
            and "herd.py wait" not in step,
            step,
        )
    check("a worker with a report and an error is done", rows["result"]["reclaimable"] is True and "Read the file at `report_path`" in rows["result"]["next"], rows["result"])
    check(
        "status gives the message of the program only if there is one",
        rows["limited"]["msg"] == failed["msg"] and rows["works"]["msg"] is None and rows["unborn"]["msg"] is None,
        rows,
    )
    bench.can("events", {"terminals": [terminals[0]]})
    code, out, err, _ = bench.herd("stop", "--run", run, "limited")
    check("a stop after an error needs no --force", code == 0 and out["stopped"][0]["removed"] is True, err or out)
    bench.can("events", {"terminals": [terminals[3]]})
    bench.can("send", {"started": True, "turn": 1})
    code, _, err, _ = bench.herd("send", "--run", run, "unborn", "Try again.")
    check("a worker whose first turn failed takes a message", code == 0, err)
    bench.can("events", {"terminals": [{**terminals[0], "status": {"state": "error", "msg": 5}}]})
    refused("a status message that is no text", bench.herd("status", "--run", run), "`status`")
    bench.can("events", {"terminals": []})


def test_tool_hints(bench):
    """A step gives the hints only of the worker's own tool."""
    run = str(bench.run_folder)
    bench.can("get", coordinator("claude-code"))
    terminals = []
    for number, tool in enumerate(DIRECT_ARGS):
        labels = {"tool": tool}
        started = NOW_MS - 2 * MINUTE_MS
        terminals += [
            terminal(f"t{10 + number}", f"silent-{tool}", run, status=None, turn=0, created_ms=started, labels=labels),
            terminal(f"t{20 + number}", f"asks-{tool}", run, status={"state": "blocked"}, turn=0, labels=labels),
            terminal(f"t{30 + number}", f"later-{tool}", run, status={"state": "blocked"}, labels=labels),
            terminal(f"t{40 + number}", f"viewing-{tool}", run, status=None, labels=labels),
            terminal(f"t{60 + number}", f"unreported-{tool}", run, status={"state": "done"}, labels=labels),
        ]
    early = terminal("t50", "early", run, status=None, turn=0, created_ms=NOW_MS - 2 * MINUTE_MS + 1000)
    bench.can("events", {"terminals": [*terminals, early]})
    rows = status_rows(bench, HERD_NOW_MS=str(NOW_MS))
    for number, tool in enumerate(DIRECT_ARGS):
        agy = tool == "agy"
        step = rows[f"silent-{tool}"]["next"]
        check(
            f"a {tool} worker without a status 2 minutes after its start needs a look at its screen",
            f"hc read t{10 + number}" in step and "tell the user" in step and "Only the user" in step and "tokens" in step,
            step,
        )
        check(f"only agy has a startup card: {tool}", ("press Esc once on an empty agy prompt" in step) == agy, step)
        step = rows[f"asks-{tool}"]["next"]
        check(f"only agy is blocked for a few seconds at start: {tool}", f"hc read t{20 + number}" in step and ("`blocked (auth)`" in step) == agy, step)
        check(f"a later block has no start hint: {tool}", "auth" not in rows[f"later-{tool}"]["next"], rows[f"later-{tool}"])
        step = bench.herd("send", "--run", run, f"viewing-{tool}", "Hi.")[2]["next"]
        check(f"only Claude has an agent view: {tool}", f"hc read t{40 + number}" in step and ("agent view" in step) == (tool == "claude"), step)
        step = rows[f"unreported-{tool}"]["next"]
        rule = "`404 NOT_FOUND`" in step and "continue" in step and "once" in step
        check(f"only agy without a report gets the 404 rule: {tool}", rule == agy and ("404" in step) == agy, step)
    check("a worker in its first 2 minutes only needs time", "Wait for its report" in rows["early"]["next"] and "hc read" not in rows["early"]["next"], rows["early"])
    bench.can("events", {"terminals": []})


def test_exit_without_report(bench):
    """A finished worker without a report, or with only a Waiting one, did not finish its work."""
    run = str(bench.run_folder)
    terminals = [
        terminal("t5", "crashed", run, state="finished", status=None, exit_code=3),
        terminal("t6", "reported", run, state="finished", status=None, exit_code=1),
        terminal("t7", "working", run),
        terminal("t8", "half", run, state="finished", status=None, exit_code=4, labels={"role": "reviewer"}),
        terminal("t9", "waits", run, state="finished", status=None, exit_code=0),
    ]
    bench.report("half").write_text("# Review\n\nReading a.py.\n")
    bench.report("waits").write_text("Waiting: the tests run.\n")
    bench.report("reported").write_text("Blocked: needs a key.\n")
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench)
    check(
        "only a finished worker without a report exited without one",
        {name: row.get("exited_without_report") for name, row in rows.items()}
        == {"crashed": True, "reported": False, "working": False, "half": False, "waits": True},
        rows,
    )
    step = rows["half"]["next"]
    check("a half-finished report of a crash gives the same step", "code 4" in step and "hc read t8" in step, step)
    step = rows["crashed"]["next"]
    check(
        "the next step gives the exit code and a screen read",
        rows["crashed"]["exit_code"] == 3 and "code 3" in step and "hc read t5" in step,
        rows["crashed"],
    )
    bench.can("events", {"terminals": []})
    step = rows["waits"]["next"]
    check(
        "an exit after a Waiting report gives the resume",
        "did not finish" in step and "hc read t9" in step and re.search(r"herd\.py resume --run .+ waits 'Continue your work\.'", step),
        step,
    )


def test_progress(bench):
    """Status shows the first 500 characters of a progress note and its age."""
    run = str(bench.run_folder)
    note = bench.logs / "noted.progress.md"
    note.write_text("Step 2 of 3. " + "x" * 600)
    seconds = NOW_MS // 1000 - 45
    os.utime(note, (seconds, seconds))
    terminals = [terminal("t5", "noted", run), terminal("t6", "plain", run)]
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench, HERD_NOW_MS=str(NOW_MS))
    check(
        "status shows the note's first 500 characters and its age",
        rows["noted"].get("progress") == ("Step 2 of 3. " + "x" * 600)[:500]
        and rows["noted"].get("progress_age_s") == 45,
        rows["noted"],
    )
    check(
        "a worker without a note shows none",
        "progress" in rows["plain"] and rows["plain"]["progress"] is None and rows["plain"]["progress_age_s"] is None,
        rows["plain"],
    )
    bench.can("events", {"terminals": []})


def test_brief_hash(bench):
    """Start labels the brief hash. Status shows when the brief file changed."""
    run = str(bench.run_folder)
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    bench.can("events", {"terminals": []})
    code, _, err, calls = bench.start("same", "grok-worker")
    check("start labels the brief hash", code == 0 and f"brief={BRIEF_HASH}" in launch(calls)[1], err or calls)
    (bench.logs / "edited.brief.md").write_text("Do it twice.\n")
    terminals = [
        terminal("t5", "same", run, labels={"brief": BRIEF_HASH}),
        terminal("t6", "edited", run, labels={"brief": BRIEF_HASH}),
    ]
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench)
    check(
        "status shows only a changed brief",
        {name: row.get("brief_changed") for name, row in rows.items()}
        == {"same": False, "edited": True},
        rows,
    )
    step = rows["edited"]["next"]
    check("a changed brief gets a step that sends the change", "brief changed" in step and "herd.py send" in step, step)
    bench.can("send", {"started": True, "turn": 1})
    code, _, err, _ = bench.herd("send", "--run", run, "edited", "Do it twice.")
    row = status_rows(bench)["edited"]
    check("after a message, the change needs no step", code == 0 and row["brief_changed"] is False and "brief" not in row["next"], err or row)
    (bench.logs / "edited.brief.md").write_text("Do it three times.\n")
    check("a change after that message shows again", status_rows(bench)["edited"]["brief_changed"] is True)

    changed = {"brief": BRIEF_HASH}
    done = {"state": "done"}
    terminals = [
        terminal("t5", "asks", run, status={"state": "blocked"}, labels=changed),
        terminal("t6", "silent", run, status=done, labels=changed),
        terminal("t7", "result", run, status=done, labels=changed),
        terminal("t8", "fresh", run, status={"state": "idle"}, turn=0, labels=changed),
        terminal("t9", "idles", run, status=done, labels=changed),
    ]
    for name in ("asks", "silent", "result", "fresh", "idles"):
        (bench.logs / f"{name}.brief.md").write_text("Do it twice.\n")
    for name in ("result", "idles"):
        bench.report(name).write_text("Done: it works.\n")
    bench.can("events", {"terminals": terminals})
    code, _, err, _ = bench.herd("ack", "--run", run, "idles")
    rows = status_rows(bench)
    for name, words in (("asks", "hc read t5"), ("silent", "Write your report"), ("result", "Read the file at `report_path`"), ("fresh", "Wait for its report")):
        row = rows[name]
        check(f"{name} keeps its more urgent step", row["brief_changed"] is True and words in row["next"] and "brief changed" not in row["next"], row)
    check("an idle checked worker gets the changed brief", code == 0 and "brief changed" in rows["idles"]["next"], err or rows["idles"])
    (bench.logs / "handled.json").unlink()
    bench.can("events", {"terminals": []})


def test_user_turns(bench):
    """Status shows turns that herd.py did not give, as a hint only.

    A start gives turn 1, and each send one more turn. A send that hc
    confirmed records hc's turn at delivery. The hint changes no next step and
    no reclaimable: an agent can start a turn itself. keep gives a worker to the
    user.
    """
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    typed = terminal("t5", "typed", run, status=done, turn=2)
    plain = terminal("t6", "plain", run, status=done, turn=1)
    bench.report("typed").write_text("Done: it works.\n")
    bench.can("events", {"terminals": [typed, plain]})
    rows = status_rows(bench)
    check(
        "status shows a turn that herd.py did not give",
        rows["typed"].get("user_turns") is True
        and rows["plain"].get("user_turns") is False,
        rows,
    )
    check(
        "user turns change no next step and no reclaimable",
        rows["typed"]["reclaimable"] is True
        and rows["typed"]["owes"] == "verify"
        and "herd.py ack" in rows["typed"]["next"]
        and "ask the user" not in rows["typed"]["next"].lower(),
        rows["typed"],
    )

    bench.can("events", {"terminals": [typed, plain]})
    bench.can("send", {"started": True, "turn": 5})
    code, _, err, _ = bench.herd("send", "--run", run, "plain", "More.")
    check("a confirmed send", code == 0, err)
    for turn, user in ((6, False), (7, True)):
        bench.can("events", {"terminals": [typed, {**plain, "turn": turn}]})
        rows = status_rows(bench)
        check(f"after a send confirmed at turn 5, turn {turn} has user turns: {user}", rows["plain"]["user_turns"] is user, rows["plain"])
    bench.can("send", {"started": False})
    bench.herd("send", "--run", run, "plain", "Even more.")
    rows = status_rows(bench)
    check("an unconfirmed send still adds one turn", rows["plain"]["user_turns"] is False, rows["plain"])

    bench.can("events", {"terminals": [typed]})
    bench.can("label", {**typed, "labels": {**typed["labels"], "keep": "1"}})
    code, out, err, calls = bench.herd("keep", "--run", run, "typed")
    check(
        "keep labels the worker for the user",
        code == 0 and ["label", "--json", "t5", "keep=1"] in calls and out["effects"] == "applied" and out["next"],
        err or out,
    )
    kept = {**typed, "labels": {**typed["labels"], "keep": "1"}}
    bench.can("events", {"terminals": [kept]})
    refused("a stop of a kept worker", bench.herd("stop", "--run", run, "--force", "typed"), "keep")
    rows = status_rows(bench)
    check("status skips a kept worker", rows == {}, rows)
    bench.can("events", {"terminals": [coordinator("claude-code"), kept]})
    code, out, err, _ = bench.herd("slots")
    check("a kept worker frees its slot", code == 0 and out["used"] == 0, err or out)
    bench.can("events", {"terminals": [{**typed, "state": "finished"}]})
    refused("keep of a finished worker", bench.herd("keep", "--run", run, "typed"), "live")
    bench.can("events", {"terminals": []})


def test_wait(bench):
    bench.can("events", snapshot(bench))
    run = str(bench.run_folder)
    timeout = {"reason": "timeout", "ended": False, "children": [], "terminal": "t1"}
    bench.can("wait", {**timeout, "children": [running("t5"), running("t9")]})
    code, out, err, _ = bench.herd("wait", "--run", run)
    check("a timeout gives no news", code == 0 and out["wait"] == {**timeout, "other": []}, err or out)

    child = {"terminal": "t5", "reason": "status", "status": "done", "turn": 1}
    news = {"reason": "children", "ended": True, "children": [child], "terminal": "t1"}
    foreign = {**child, "terminal": "t9"}
    plain = {"terminal": "t10", "reason": "exit", "exit_code": 0}
    # The exit code of hc wait carries no meaning: only its reason does.
    starting = {"terminal": "t5", "reason": "status", "status": "idle", "turn": 0}
    children = [foreign, running("t7"), child, plain, starting]
    bench.can("wait", {**news, "children": children}, code=3)
    code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", "5")
    check(
        "wait gives this run's news, and that of other children apart",
        code == 0 and out["wait"] == {**news, "other": [foreign, plain]},
        out,
    )
    check("the step names the news of other children", "`wait.other`" in out["next"] and "herd.py runs" in out["next"], out["next"])
    check(
        "wait passes the timeout",
        any(c[0] == "wait" and value(c, "--timeout") == "5" for c in calls),
        calls,
    )
    exited = {**starting, "reason": "exit", "exit_code": 1}
    # A second wait cannot recover any of these events.
    bench.can("wait", {**news, "children": [exited, foreign]})
    code, out, err, _ = bench.herd("wait", "--run", run, FAIL_AFTER_WAIT="1")
    check(
        "a failed status read preserves the news that wait consumed",
        code == 1
        and isinstance(out, dict)
        and out["wait"] == {**news, "children": [exited], "other": [foreign]}
        and out.get("status") is None
        and "snapshot" in out["error"],
        out or err,
    )
    check(
        "a wait whose status read got a bad record says to tell the user and not to wait again",
        "Tell the user that hc gave an unexpected record" in out["next"]
        and "Do not wait again" in out["next"]
        and out["effects"] == "none",
        out,
    )

    # With no live worker, hc wait returns at once, so a coordinator would spin.
    old = terminal("t8", "old", run, state="finished", status=None)
    bench.can("events", {"terminals": [old]})
    bench.can("wait", timeout)
    code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", "600")
    check("wait without a live worker exits 0", code == 0, err)
    check(
        "wait stops when no workers are live",
        out["wait"]["reason"] == "no_workers",
        out,
    )
    check(
        "wait limits the final check to one second",
        any(c[0] == "wait" and value(c, "--timeout") == "1" for c in calls),
        calls,
    )
    # The last worker's exit can still be news that the coordinator has not seen.
    gone = {"terminal": "t8", "reason": "exit", "exit_code": 3}
    last = {"reason": "children", "ended": True, "children": [gone], "terminal": "t1"}
    bench.can("wait", last)
    code, out, err, calls = bench.herd("wait", "--run", run)
    check(
        "wait still gives the final exit news",
        code == 0 and out["wait"] == {**last, "other": []},
        out or err,
    )
    message = {**timeout, "reason": "message", "ended": True, "from": "t9"}
    bench.can("wait", message)
    code, out, err, _ = bench.herd("wait", "--run", run)
    check("the last wait preserves the message sender", code == 0 and out["wait"] == {**message, "other": []}, err or out)


def test_wait_failures(bench):
    """A failure after hc wait started can have taken news.

    Only a refusal of hc, an error object, took no news.
    """
    run = str(bench.run_folder)
    bench.can("events", snapshot(bench))
    for name, reply, code in (
        ("a cut reply", '{"reason":', 0),
        ("a signal", None, -15),
        ("an invalid result", {"reason": "other", "children": []}, 0),
    ):
        bench.can("wait", reply, code)
        result = bench.herd("wait", "--run", run, "--timeout", "1")
        refused(f"a wait with {name}", result, "hc wait", ["wait"])
        err = result[2]
        check(
            f"a wait with {name} has unknown effects and says to read status first",
            err["effects"] == "unknown"
            and "herd.py status" in err["next"]
            and "Do not assume" in err["next"],
            err,
        )
    bench.can("wait", {"error": "disconnected"}, code=1)
    result = bench.herd("wait", "--run", run, "--timeout", "1")
    refused("a wait that hc refused", result, "disconnected", ["wait"])
    check("a wait that hc refused has no effects", result[2]["effects"] == "none", result[2])
    bench.can("wait")
    bench.can("events", {"terminals": []})


def test_wait_lock(bench):
    """One herd.py wait at a time per coordinator, also from a shell with another TMPDIR. A second one fails at once."""
    run = str(bench.run_folder)
    other_tmp = bench.root / "tmp2"
    other_tmp.mkdir()
    bench.can("events", snapshot(bench))
    bench.can("wait", {"reason": "timeout", "children": []})
    bench.pause("wait", 25)
    command = [sys.executable, "-I", "-B", str(SCRIPT), "wait", "--run", run, "--timeout", "1"]

    def start_wait(**env):
        wait = sp.Popen(command, env=bench.env(**env), stdout=sp.PIPE, stderr=sp.PIPE, text=True)
        # hc wait runs only under the lock.
        while wait.poll() is None and not bench.called("wait"):
            time.sleep(0.02)
        return wait

    first = start_wait()
    second = bench.herd("wait", "--run", run, "--timeout", "1", TMPDIR=str(other_tmp))
    other = start_wait(HC_TERMINAL_ID="t2")
    check("both coordinators wait at the same time", first.poll() is None and other.poll() is None)
    bench.pause("wait")
    for name, wait in (("first wait", first), ("wait of another coordinator", other)):
        _, err = wait.communicate(timeout=60)
        check(f"the {name} ends normally", wait.returncode == 0, err)
    refused("a second wait of the same coordinator", second, "wait")
    check(
        "the second wait says not to start another",
        second[2].get("code") == "wait_running" and "Do not start" in second[2]["next"],
        second,
    )
    folder = bench.workbench / "config/herdr-core/locks"
    check("the lock folder is private", folder.stat().st_mode & 0o777 == 0o700)
    code, _, err, _ = bench.herd("wait", "--run", run, "--timeout", "1")
    check("a wait runs again after the first wait ended", code == 0, err)


def test_start_check(bench):
    """A wait checks once, soon, that a worker without a first turn shows a status."""
    run = str(bench.run_folder)
    silent = terminal("t5", "mute", run, status=None, turn=0)
    works = terminal("t5", "mute", run, turn=0)
    idle = terminal("t6", "rests", run, status={"state": "done"})
    timeout = {"reason": "timeout", "children": []}
    news = {"reason": "children", "children": [{"terminal": "t5", "reason": "exit"}]}

    def waited(before, after, reply=timeout, seconds="600", **env):
        bench.can("events", {"terminals": before})
        bench.can("after-wait", {"terminals": after})
        bench.can("wait", reply)
        code, out, err, calls = bench.herd("wait", "--run", run, "--timeout", seconds, **env)
        bench.can("after-wait")
        check("a wait with a start check exits 0", code == 0, err)
        return [value(call, "--timeout") for call in calls if call[0] == "wait"], out

    now = {"HERD_NOW_MS": str(NOW_MS + 2 * MINUTE_MS)}
    times, out = waited([silent, idle], [silent, idle], **now)
    check("a wait returns after 120 s if a worker still shows no status", times == ["120"] and out["wait"]["reason"] == "timeout", (times, out))
    step = {row["name"]: row["next"] for row in out["status"]["workers"]}["mute"]
    check("that wait gives the step for a startup screen", "no status since its start" in step and "hc read t5" in step, step)
    parts = ["120"] * 5
    times, out = waited([silent, idle], [silent, idle], **now)
    check("a silent worker ends only one wait", times == parts, times)
    check("a later wait still shows the silent start", out["status"]["workers"][0].get("silent_start") is True, out)
    again = {**silent, "address": "t9"}
    times, _ = waited([again], [again], **now)
    check("a resumed worker gets its own notice", times == ["120"], times)
    late = terminal("t7", "late", run, status=None, turn=0)
    times, out = waited([works], [works, late], **now)
    check("a worker that starts during a wait gets the check too", times == ["120"] and len(out["status"]["workers"]) == 2, (times, out))
    times, _ = waited([works, idle], [works, idle])
    check("a wait without a silent worker takes its full time", times == parts, times)
    times, out = waited([silent], [works], reply=news)
    check("news ends the wait at once", times == ["120"] and out["wait"]["children"] == news["children"], (times, out))
    bench.can("later-wait", news)
    times, out = waited([works], [works])
    check("news in a later part ends the wait and is not lost", times == ["120", "120"] and out["wait"]["children"] == news["children"], (times, out))
    times, _ = waited([works], [works], seconds="300")
    check("the last part is only the rest of the time", times == ["120", "120", "60"], times)
    theirs = {**late, "address": "t8", "labels": {**late["labels"], "keep": "1"}}
    times, _ = waited([theirs, idle], [theirs, idle], **now)
    check("a silent worker of the user does not end a wait", times == parts, times)
    bench.can("events", {"terminals": []})


def test_wait_reports(bench):
    """A wait gives the text of each report that the coordinator did not handle. status gives only its first line."""
    run = str(bench.run_folder)
    done = {"state": "done"}
    texts = {
        "whole": "Done: it works.\n\n" + "x" * (10_000 - 17),
        "long": "Done: it works.\n\n" + "x" * (10_001 - 17),
        "asks": "Blocked: which port?\n",
        "review": "P1 api.py:5 | error on empty input\nVERDICT: not ready | missing case\n",
        "handled": "Done: before.\n",
        "pends": "Waiting: the build runs.\n",
        "exits": "Partly done: one of two.\n",
    }
    for name, text in texts.items():
        bench.report(name).write_text(text)
    terminals = [terminal(f"t{5 + number}", name, run, status=done) for number, name in enumerate(texts)]
    terminals[list(texts).index("review")]["labels"]["role"] = "reviewer"
    terminals[-1].update(state="finished", status=None, exit_code=0)
    bench.can("events", {"terminals": terminals})
    bench.can("wait", {"reason": "timeout", "children": []})
    code, _, err, _ = bench.herd("ack", "--run", run, "handled")
    check("ack before the wait", code == 0, err)
    rows = {row["name"]: row for row in bench.herd("wait", "--run", run)[1]["status"]["workers"]}
    check(
        "only an unhandled result report has its text, cut at 10,000 characters",
        {name: row.get("report_text") for name, row in rows.items()}
        == {**texts, "long": texts["long"][:10_000], "handled": None, "pends": None},
        {name: len(row.get("report_text") or "") for name, row in rows.items()},
    )
    check("only a cut text has the flag", [name for name, row in rows.items() if row.get("report_clipped")] == ["long"])
    for name in ("whole", "asks", "review", "exits"):
        check(f"the step reads the text and not the file: {name}", "Read `report_text`" in rows[name]["next"] and "report_path" not in rows[name]["next"], rows[name]["next"])
    step = rows["long"]["next"]
    check("the step for a cut text also reads the file", "`report_text`" in step and "`report_path`" in step, step)
    row = status_rows(bench)["whole"]
    check("status names only the file", "report_text" not in row and "Read the file at `report_path`" in row["next"], row)
    (bench.logs / "handled.json").unlink()
    bench.can("events", {"terminals": []})


def test_check_before_accept(bench):
    """A report tells what a worker meant to do, so its step names the check before the stop or the ack."""
    run = str(bench.run_folder)
    done = {"state": "done"}
    texts = {
        "owner": "Done: it works.\n",
        "free": "Partly done: one of two.\n",
        "review": "P1 api.py:5 | error on empty input\nVERDICT: not ready | missing case\n",
        "source": "Answer: yes, since 2.1.\n",
        "gone": "Done: it works.\n",
        "asks": "Blocked: which port?\n",
        "left": "Blocked: which port?\n",
    }
    for name, text in texts.items():
        bench.report(name).write_text(text)
    terminals = [terminal(f"t{5 + number}", name, run, status=done) for number, name in enumerate(texts)]
    terminals[list(texts).index("review")]["labels"]["role"] = "reviewer"
    for name in ("gone", "left"):
        terminals[list(texts).index(name)].update(state="finished", status=None, exit_code=0)
    paths = ["/repo/src/api.py", "/repo/tests"]
    (bench.logs / "owner.a1.owns.json").write_text(json.dumps({"paths": paths}))
    bench.can("events", {"terminals": terminals})
    steps = {name: row["next"] for name, row in status_rows(bench).items()}
    bench.can("events", {"terminals": []})

    diff, own_check = "read the diff", "run the check of its brief"
    for name, end in (("owner", "herd.py ack"), ("free", "herd.py ack"), ("gone", "herd.py stop")):
        step = steps[name]
        check(
            f"the step names the diff and the check before the end: {name}",
            all(text in step for text in (diff, own_check, end))
            and max(step.index(diff), step.index(own_check)) < min(step.index("herd.py stop"), step.index(end)),
            step,
        )
    check("the step names the owned paths", ", ".join(paths) in steps["owner"], steps["owner"])
    check("a gap goes back to the same worker", "herd.py send" in steps["owner"] and "herd.py resume" in steps["gone"], steps)
    for name, words in (("review", "Check each finding in the code"), ("source", "Open its main sources")):
        check(f"a report without a change gets its own check: {name}", words in steps[name] and diff not in steps[name], steps[name])
    for name, answer in (("asks", "herd.py send"), ("left", "herd.py resume")):
        check(f"a question gets an answer and no check: {name}", diff not in steps[name] and all(text in steps[name] for text in ("Ask the user", "Never relay approval", answer)), steps[name])


def test_view(bench):
    """The window gets the facts of all workers, also of an exited one, and nothing changes."""
    run = str(bench.run_folder)
    done = {"state": "done"}
    texts = {
        "result": "Done: it works.\nMore.\n",
        "asks": "Blocked: which port?\n",
        "job": "Waiting: the build runs.\n",
        "handled": "Done: before.\n",
        "kept": "Done: it works.\n",
    }
    for name, text in texts.items():
        bench.report(name).write_text(text)
    bench.report("cut").write_text("Waiting: the build runs.\n")
    loop = bench.root / "loop"
    loop.symlink_to(loop)
    old, new = NOW_MS - 200 * MINUTE_MS, NOW_MS - 133 * MINUTE_MS
    gone = {"state": "finished", "status": None, "reason": "exited", "exit_code": 1, "created_ms": old}
    terminals = [
        *(terminal(f"t1{number}", name, run, status=done) for number, name in enumerate(texts)),
        terminal("t20", "mute", run, status=done),
        terminal("t21", "busy", run, parent="t99", status_ms=new),
        terminal("t30", "crashed", run, **gone),
        terminal("t31", "stopped", run, **{**gone, "reason": "killed"}),
        terminal("t32", "again", run, **gone),
        terminal("t33", "again", run, created_ms=new),
        terminal("t34", "ended", run, **gone, labels={"handoff": "true"}),
        terminal("t35", "cut", run, **{**gone, "status": done}),
        terminal("t40", "lost", str(bench.root / "no-such-run"), status=done),
        terminal("t41", "loop", str(loop), status=done),
        record("t50", parent=COORDINATOR),
    ]
    terminals[4]["labels"]["keep"] = "true"
    owns_file(bench, "busy").write_text(json.dumps({"paths": ["/repo/src"]}))
    bench.can("events", {"terminals": terminals})
    code, _, err, _ = bench.herd("ack", "--run", run, "handled")
    check("ack before the view", code == 0, err)
    before = {path: (path.stat().st_mtime_ns, path.read_bytes()) for path in sorted(bench.logs.iterdir())}
    code, out, err, calls = bench.herd("view", HC_TERMINAL_ID=None, HERD_NOW_MS=str(NOW_MS))
    check("view needs no terminal and has no effects", code == 0 and out["effects"] == "none", err or out)
    check("view changes no file in the run", before == {path: (path.stat().st_mtime_ns, path.read_bytes()) for path in sorted(bench.logs.iterdir())})
    check("view asks hc only once", [call[0] for call in calls] == ["events"], calls)
    rows = {row["labels"]["name"]: row for row in out["workers"].values()}
    check(
        "view gives live workers of each coordinator, and an exited one that still matters",
        set(out["workers"]) == {*(f"t1{n}" for n in range(5)), "t20", "t21", "t30", "t33", "t35", "t40", "t41"},
        sorted(out["workers"]),
    )
    check(
        "view says what each report needs",
        {name: row.get("needs") for name, row in rows.items()}
        == {"result": "verify", "asks": "answer", "job": "job", "handled": None, "kept": None, "mute": "report",
            "busy": None, "crashed": None, "again": None, "cut": None, "lost": None, "loop": None},
        rows,
    )
    check("view gives the first line of a report", rows["result"]["report"] == "Done: it works.", rows["result"])
    check("view marks a worker of the user", [name for name, row in rows.items() if row["released"]] == ["kept"], rows)
    busy = rows["busy"]
    check("view gives the state, its time and the owned paths", (busy["status"], busy["status_ms"], busy["owns"], busy["parent"]) == ("working", new, ["/repo/src"], "t99"), busy)
    check("view gives the exit code", (rows["crashed"]["state"], rows["crashed"]["exit_code"]) == ("finished", 1), rows["crashed"])
    check("a lost run gives an error only for its workers", [name for name, row in rows.items() if "error" in row] == ["lost", "loop"], rows)
    bench.can("events", {"terminals": []})


# The words of each coordinator's own wait. No step may have the words of another one.
WAIT_WORDS = {
    "claude-code": "Bash and `run_in_background: true`",
    "grok": "`block_until_ms: 0`",
    "antigravity": "`run_command`",
    "codex": "Start no wait.",
}


def own_wait(app, step):
    """Whether a step tells only how the coordinator that runs `app` waits."""
    return (
        [other for other, words in WAIT_WORDS.items() if words in step] == [app]
        and ("herd.py wait" in step) == (app != "codex")
        and "in send mode" not in step
    )


def test_wait_modes(bench):
    """Each step that waits names only the coordinator's own mode and tool. The run's step gives it once."""
    run = str(bench.run_folder)
    works = terminal("t5", "works", run)
    waits = terminal("t6", "waits", run, status={"state": "done"})
    fresh = terminal("t7", "fresh", run, status={"state": "idle"}, turn=0)
    bench.report("waits").write_text("Waiting: the build runs.\n")
    bench.can("events", {"terminals": [works, waits, fresh]})
    for app in WAIT_WORDS:
        bench.can("get", coordinator(app))
        status = bench.herd("status", "--run", run)[1]
        check(f"the step of status names only the wait of {app}", own_wait(app, status["next"]), status["next"])
        for row in status["workers"]:
            words = ("herd.py wait", *WAIT_WORDS.values())
            check("a row leaves the way to wait to the run's step", not any(word in row["next"] for word in words), row)

    bench.can("get", coordinator("grok"))
    bench.can("run", {"address": "t5"})
    bench.can("send", {"started": True, "turn": 2})
    bench.can("wait", {"reason": "timeout", "children": []})
    steps = {
        "wait": bench.herd("wait", "--run", run)[1],
        "send": bench.herd("send", "--run", run, "works", "More.")[1],
        "a held send": bench.herd("send", "--run", run, "fresh", "More.")[2],
        "ack": bench.herd("ack", "--run", run, "waits")[2],
        "the limit": bench.start("over", "grok-worker")[2],
        "slots": bench.herd("slots")[1],
    }
    session = "56565656-80cd-469f-b8b1-8b2f455c8582"
    bench.can("events", {"terminals": [exited(bench, "t8", "back", "claude", session=session)]})
    steps["start"] = bench.start("new", "grok-worker")[1]
    steps["resume"] = bench.herd("resume", "--run", run, "back", "Go on.")[1]
    for name, result in steps.items():
        check(f"the step of {name} gives the way to wait", own_wait("grok", result["next"]), result["next"])

    bench.report("over").write_text("Done: it works.\n")
    bench.can("events", {"terminals": [terminal("t5", "over", run, status={"state": "done"})]})
    step = bench.herd("wait", "--run", run)[1]["next"]
    check("no wait for a run whose workers all reported", step == "Do the next step of each worker.", step)
    shell = record(COORDINATOR, foreground={"argv": ["/opt/bin/grok", "--trust"]})
    bench.can("events", {"terminals": [shell, works]})
    step = bench.herd("status", "--run", run)[1]["next"]
    check("a coordinator without a status is known by its program", own_wait("grok", step), step)


SKILL = SCRIPT.parents[1]
CODE = re.compile(r"```.*?```|`[^`\n]+`", re.DOTALL)
HERD_CALL = re.compile(r"herd\.py[ \t]+([a-z][\w-]*)([^\n]*)")
OPTION = re.compile(r"(?<![\w-])--[a-z][\w-]*")


def unknown_herd_names(text, options):
    """The herd.py commands and `--` options in the code of `text` that herd.py lacks.

    An option after `herd.py <command>` must be an option of that command. A code
    span that starts with an option must give an option of a herd.py command.
    """
    unknown = []
    every_option = set().union(*options.values())
    for code in CODE.findall(text):
        calls = list(HERD_CALL.finditer(code))
        for call in calls:
            command, rest = call.groups()
            if command not in options:
                unknown.append(f"herd.py {command}")
                continue
            unknown += [f"herd.py {command} {o}" for o in OPTION.findall(rest) if o not in options[command]]
        if not calls and code.strip("`").startswith("--"):
            unknown += [o for o in OPTION.findall(code) if o not in every_option]
    return unknown


def test_herd_names(bench):
    """The skill and its references name only commands and options that herd.py takes."""
    options = herd_options()
    for path in (SKILL / "SKILL.md", *sorted((SKILL / "references").glob("*.md"))):
        unknown = unknown_herd_names(path.read_text(encoding="utf-8"), options)
        check(f"{path.relative_to(REPO)} names only commands and options of herd.py", not unknown, unknown)


if __name__ == "__main__":
    run_tests(globals())
