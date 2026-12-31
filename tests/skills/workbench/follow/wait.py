"""Test waiting for news on a fake hc, including failures and competing waits."""

import subprocess as sp
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "support"))
from herd_bench import (
    COORDINATOR,
    MINUTE_MS,
    NOW_MS,
    SCRIPT,
    check,
    coordinator,
    exited,
    record,
    refused,
    run_tests,
    running,
    snapshot,
    status_rows,
    terminal,
    value,
)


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
        deadline = time.monotonic() + 10
        while wait.poll() is None and not bench.called("wait"):
            if time.monotonic() >= deadline:
                wait.kill()
                wait.communicate()
                raise AssertionError("hc did not get wait")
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

    bench.allow_start(app="grok")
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


if __name__ == "__main__":
    run_tests(globals())
