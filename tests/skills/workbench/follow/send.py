"""Test sending a follow-up and interrupting the current turn on a fake hc."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "support"))
from herd_bench import (
    check,
    refused,
    run_tests,
    sends,
    snapshot,
    status_rows,
    terminal,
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


def test_interrupt_failure(bench):
    run = str(bench.run_folder)
    bench.can("events", {"terminals": [terminal("t5", "redirect", run)]})
    bench.can("interrupt", {"outcome": "stopped"})
    bench.can("send", "refused", code=1)
    result = bench.herd("send", "--run", run, "redirect", "Change course.", "--interrupt")
    err = result[2]
    check("a refused message does not undo the interrupt", result[0] == 1 and err["effects"] == "applied"
          and err["sent"] is False and err["interrupt"]["interrupted"] and "hc read t5" in err["next"], err)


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


if __name__ == "__main__":
    run_tests(globals())
