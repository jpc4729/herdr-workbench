"""Test how herd.py stops workers and cleans up their runs, on a fake hc."""

import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "support"))
from herd_bench import (
    BRIEF,
    COORDINATOR,
    check,
    coordinator,
    printed,
    record,
    refused,
    run_tests,
    snapshot,
    terminal,
    timed,
)


def test_stop(bench):
    run = str(bench.run_folder)
    events = snapshot(bench)
    bench.can("events", events)
    code, out, err, calls = bench.herd("stop", "--run", run, "--force")
    check("stop --force exits 0", code == 0, err)
    check(
        "stop ends only live workers",
        sorted(c[1] for c in calls if c[0] == "kill") == ["t5", "t6", "t7"],
        calls,
    )
    check(
        "stop removes only this run's workers",
        sorted(c[1] for c in calls if c[0] == "rm") == ["t5", "t6", "t7", "t8"],
        calls,
    )

    code, out, err, calls = bench.herd("stop", "--run", run, "docs", "old")
    check(
        "stop with names touches only those",
        [(c[0], c[1]) for c in calls if c[0] in ("kill", "rm")]
        == [("kill", "t6"), ("rm", "t6"), ("rm", "t8")],
        calls,
    )

    for name in ("other", "twin", "plain"):
        refused(
            f"stop with foreign worker {name}",
            bench.herd("stop", "--run", run, "docs", name),
            name,
        )
    other = bench.root / "other" / "herd-demo"
    (other / "logs").mkdir(parents=True)
    refused(
        "stop from a different folder with the same name",
        bench.herd("stop", "--run", str(other), "build"),
        "build",
    )

    bench.can("rm", "still live", code=1)
    code, out, err, calls = bench.herd("stop", "--run", run, "--force", "docs", "tests")
    check("failed rm exits 1", code == 1, code)
    check("stop continues after failed rm", ["rm", "t7", "--json"] in calls, calls)
    check(
        "failed rm is reported",
        isinstance(out, dict)
        and out["stopped"][0]["removed"] is False
        and "still live" in out["stopped"][0]["error"],
        out,
    )
    bench.can("rm")


def test_stop_open_turn(bench):
    """A stop waits a few seconds for a turn that is about to end, but not for a worker that blocks."""
    run = str(bench.run_folder)
    ends = terminal("t5", "ends", run)
    ended = {**ends, "status": {"state": "done"}}
    env = {"HERD_TURN_END_SECONDS": "60"}

    def stop(before, after, *names, **more):
        bench.can("events", {"terminals": before})
        bench.can("after-events", {"terminals": after})
        result = timed(bench, "stop", "--run", run, *names, **{**env, **more})
        bench.can("after-events")
        return result

    (code, out, err, calls), seconds = stop([ends], [ended], "ends")
    check("a stop waits for a turn that ends soon", code == 0 and ["kill", "t5", "--json"] in calls and seconds < 30, (err or out, seconds))
    result, seconds = stop([ends], [ends], "ends", HERD_TURN_END_SECONDS="1")
    refused("a stop of a turn that does not end", result, "--force")
    check("that stop first waits for the time limit", 1 <= seconds < 30, seconds)
    asks = {**ends, "status": {"state": "blocked"}}
    result, seconds = stop([ends], [asks], "ends")
    refused("a stop of a worker that blocks during the wait", result, "blocked")
    check("a wait ends when the worker blocks", seconds < 30, seconds)
    bench.can("events", {"terminals": []})


def test_stop_nothing(bench):
    """A stop that stops and removes no worker has no effects."""
    run = str(bench.run_folder)
    solo = terminal("t9", "solo", run, labels={"handoff": "1"})
    for terminals in ([], [solo]):
        bench.can("events", {"terminals": terminals})
        code, out, err, calls = bench.herd("stop", "--run", run)
        check(
            f"a stop of {len(terminals)} workers of the user has no effects",
            code == 0
            and out["effects"] == "none"
            and out["stopped"] == []
            and not [c for c in calls if c[0] in ("kill", "rm")],
            err or out,
        )
    bench.can("events", {"terminals": []})


def test_keep_finished(bench):
    """A kept worker is never a failed start, and a stop removes its finished terminal."""
    run = str(bench.run_folder)
    count = bench.logs / "failed-starts.json"
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t9"})
    bench.can("rm")

    def closed(address, attempt):
        return terminal(
            address, "kept", run, state="finished", status=None, exit_code=0, reason="exited",
            labels={"keep": "1", "attempt": str(attempt)},
        )

    bench.can("events", {"terminals": [closed("t5", 1), closed("t6", 2)]})
    code, _, err, _ = bench.start("kept", "claude-worker")
    recorded = json.loads(count.read_text()) if count.is_file() else {}
    check(
        "two kept workers that the user closed are not failed starts",
        code == 0 and "kept" not in recorded,
        err or recorded,
    )

    live = terminal("t7", "held", run, labels={"keep": "1"})
    bench.can("events", {"terminals": [closed("t5", 1), live]})
    code, out, err, calls = bench.herd("stop", "--run", run)
    check(
        "a stop without names removes a finished kept terminal and skips a live one",
        code == 0
        and [c[1] for c in calls if c[0] == "rm"] == ["t5"]
        and not [c for c in calls if c[0] == "kill"]
        and out["skipped"] == [{"name": "held", "terminal": "t7", "reason": "keep"}],
        err or out,
    )
    bench.can("events", {"terminals": [closed("t6", 2)]})
    code, out, err, calls = bench.herd("stop", "--run", run, "kept")
    check(
        "a stop by name removes a finished kept terminal",
        code == 0 and [c[1] for c in calls if c[0] == "rm"] == ["t6"] and out["effects"] == "applied",
        err or out,
    )
    bench.can("events", {"terminals": []})


def test_hc_timeouts(bench):
    """Each hc call has a time limit, and hc wait gets its own timeout plus a margin.

    A timeout is uncertain: the effects are unknown and the next step says not to retry.
    """
    run = str(bench.run_folder)
    fast = {"HERD_HC_SECONDS": "1"}
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    bench.can("events", {"terminals": []})
    (bench.logs / "slow.brief.md").write_text(BRIEF)
    bench.pause("run", 60)
    result, seconds = timed(
        bench, "start", "--run", run, "--name", "slow", "--template", "grok-worker", **fast
    )
    bench.pause("run")
    refused("a start whose hc run gives no answer", result, "no answer", ["run"])
    err = result[2]
    check(
        "a timed out start has unknown effects, says not to retry and keeps its attempt",
        err["effects"] == "unknown"
        and "Do not retry" in err["next"]
        and json.loads((bench.logs / "slow.rounds.json").read_text()) == {"1": 1},
        err,
    )
    check("a timed out start does not wait for hc", seconds < 30, seconds)

    bench.can("events", snapshot(bench))
    bench.can("wait", {"reason": "timeout", "children": []})
    bench.pause("wait", 1.5)
    code, out, err, _ = bench.herd("wait", "--run", run, "--timeout", "1", **fast)
    check("hc wait gets its timeout plus a margin", code == 0, err or out)
    bench.pause("wait", 60)
    result, seconds = timed(bench, "wait", "--run", run, "--timeout", "1", **fast)
    bench.pause("wait")
    refused("a wait whose hc wait gives no answer", result, "no answer", ["wait"])
    check(
        "a timed out wait has unknown effects and says to read status",
        result[2]["effects"] == "unknown" and "herd.py status" in result[2]["next"] and seconds < 30,
        result,
    )

    done = {"app": "claude-code", "state": "done"}
    bench.can("events", {"terminals": [terminal("t5", "build", run, status=done), terminal("t6", "docs", run, status=done)]})
    bench.pause("kill", 60)
    (code, out, err, calls), seconds = timed(bench, "stop", "--run", run, **fast)
    bench.pause("kill")
    check(
        "a stop whose hc kill gives no answer continues and reports unknown effects",
        code == 1
        and isinstance(out, dict)
        and out["effects"] == "unknown"
        and [row["removed"] for row in out["stopped"]] == [False, False]
        and all("no answer" in row["error"] for row in out["stopped"])
        and [c[1] for c in calls if c[0] == "kill"] == ["t5", "t6"]
        and not [c for c in calls if c[0] == "rm"]
        and seconds < 30,
        out or err,
    )
    bench.can("events", {"terminals": []})


def test_task_list(bench):
    """A start keeps the task list that the coordinator wrote, and clean still removes the run."""
    bench.can("exec", printed(f"{bench.workbench}\n"))
    folder = bench.tmp / "agents/owner/repo/herd-tasks.a1B2c3"
    (folder / "logs").mkdir(parents=True)
    text = "Decided: 10 requests a minute (user)\n- docs: waits for client\n"
    (folder / "logs/run.md").write_text(text)
    (folder / "logs/build.brief.md").write_text("Build it.\n")
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t5"})
    bench.can("events", {"terminals": []})
    code, out, err, _ = bench.herd("start", "--run", str(folder), "--name", "build", "--template", "grok-worker")
    check("a start keeps the task list", code == 0 and (folder / "logs/run.md").read_text() == text, err or out)
    code, out, err, _ = bench.herd("clean", "--run", str(folder))
    check("clean removes a run with a task list", code == 0 and not folder.exists(), err or out)


def test_runs(bench):
    """Runs lists the runs of the caller's children, live and finished, and changes nothing."""
    run = str(bench.run_folder)
    gone = str(bench.root / "gone" / "herd-gone")
    ledger = bench.logs / "run.md"
    ledger.write_text("Run\n")
    terminals = [
        terminal("t5", "build", run),
        terminal("t6", "docs", run, state="finished", status=None),
        terminal("t7", "old", gone, state="finished", status=None),
        terminal("t8", "foreign", "/elsewhere", parent="t99"),
        record("t9", parent=COORDINATOR),
    ]
    bench.can("events", {"terminals": terminals})
    code, out, err, _ = bench.herd("runs")
    ledger.unlink()
    check("runs exits 0 with a next step and no effects", code == 0 and out["next"] and out["effects"] == "none", err or out)
    rows = {row["run"]: row for row in out.get("runs", [])}
    check("runs lists only the runs of the caller's children", set(rows) == {run, gone}, rows)
    check(
        "runs gives the folder, the ledger and the workers of a run",
        rows[run]["folder_exists"] is True
        and rows[run]["ledger"] is True
        and rows[run]["live"] == 1
        and [(w["name"], w["terminal"], w["state"]) for w in rows[run]["workers"]]
        == [("build", "t5", "live"), ("docs", "t6", "finished")],
        rows[run],
    )
    check(
        "runs shows a run whose folder is gone",
        rows[gone]["folder_exists"] is False and rows[gone]["ledger"] is False and rows[gone]["live"] == 0,
        rows[gone],
    )
    bench.can("events", {"terminals": []})


def test_idle_folders(bench):
    """runs lists the run folders under TMPDIR/agents that no live worker uses."""
    agents = bench.tmp / "agents"
    agents.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="herd-test.", dir=agents) as scratch:
        repo = Path(scratch) / "repo"
        names = {name: repo / f"{name}.A1b2c3" for name in ("herd-idle", "herd-busy", "herd-outer", "herd-bare", "plain")}
        for folder in names.values():
            (folder / "logs").mkdir(parents=True)
        for name in ("herd-idle", "herd-busy", "herd-outer"):
            (names[name] / "logs/run.md").write_text("Run\n")
        (names["herd-bare"] / "logs/run.md").symlink_to(names["herd-idle"] / "logs/run.md")
        (names["herd-outer"] / "inner/logs").mkdir(parents=True)
        (repo / "herd-link.A1b2c3").symlink_to(names["herd-idle"])
        terminals = [
            # Another coordinator's live worker, and a live run inside a run folder.
            terminal("t5", "build", str(names["herd-busy"].resolve()), parent="t99"),
            terminal("t6", "deep", str((names["herd-outer"] / "inner").resolve()), status="idle"),
            terminal("t7", "old", str(names["herd-idle"].resolve()), state="finished", status=None),
            terminal("t8", "linked", str(names["herd-bare"].resolve()), state="finished", status=None),
        ]
        bench.can("events", {"terminals": terminals})
        code, out, err, calls = bench.herd("runs")
        check("runs exits 0", code == 0 and out["effects"] == "none" and "idle_folders" in out["next"], err or out)
        rows = {row["run"]: row for row in out["idle_folders"] if row["run"].startswith(str(repo))}
        check(
            "runs lists only the herd folders without a live worker",
            set(rows) == {str(names["herd-idle"]), str(names["herd-bare"])},
            rows,
        )
        idle, bare = rows[str(names["herd-idle"])], rows[str(names["herd-bare"])]
        check(
            "an idle folder with a ledger gives its clean step and its age",
            idle["ledger"] is True
            and idle["next"] == f"herd.py clean --run {names['herd-idle']}"
            and isinstance(idle["age_s"], int),
            idle,
        )
        check("an idle folder without a ledger gives no clean step", bare["ledger"] is False and "--run" not in bare["next"], bare)
        check("a linked ledger is not the run's own", not next(r for r in out["runs"] if r["run"] == str(names["herd-bare"].resolve()))["ledger"])
        check("runs with idle folders asks only hc events", calls and all(c[0] == "events" for c in calls), calls)
    bench.can("events", {"terminals": []})


def test_clean(bench):
    """clean deletes a finished run folder, as Codex runs no `rm` unasked."""
    agents = bench.tmp / "agents"
    agents.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="herd-test.", dir=agents) as scratch:
        clean_cases(bench, Path(scratch) / "repo")


def blockers(result):
    """The exit code, whether clean removed the folder, and what blocked it."""
    code, out, err, _ = result
    if not isinstance(out, dict):
        return code, None, err
    return code, out.get("removed"), " | ".join(out.get("blockers", []))


def clean_cases(bench, scratch):
    # Match bin/scratch, including its six-character random suffix.
    folder = scratch / "herd-demo.A1b2c3"
    (folder / "logs").mkdir(parents=True)
    (folder / "logs/build.a1.r4.md").write_text("Done.\n", encoding="utf-8")
    (folder / "logs/run.md").write_text("Build\n", encoding="utf-8")
    real = folder.resolve()
    live = [
        terminal("t5", "build", str(real), parent="t99"),
        terminal("t6", "build", str(bench.run_folder)),
    ]
    bench.can("events", {"terminals": live})
    result = bench.herd("clean", "--run", str(folder), CHECK_LAUNCH_LOCK=str(bench.workbench / "config"))
    code, removed, blocked = blockers(result)
    check("clean with a live worker exits 1", code == 1 and removed is False, result)
    check(
        "clean names only the live worker of the run",
        "t5" in blocked and "t6" not in blocked,
        blocked,
    )
    check(
        "clean asks hc for every terminal",
        ["events", "--json"] in result[3],
        result[3],
    )
    check("clean keeps a folder with a live worker", folder.is_dir())

    # A link to a run folder outside the scratch tree, with a live worker.
    link = scratch / "herd-link"
    link.symlink_to(bench.run_folder)
    code, removed, blocked = blockers(bench.herd("clean", "--run", str(link)))
    check(
        "clean lists every blocker",
        code == 1
        and removed is False
        and all(
            text in blocked for text in ("symlink", str(bench.tmp / "agents"), "t6")
        ),
        blocked,
    )
    check("clean keeps the linked folder", bench.run_folder.is_dir())

    # The run folder of a live worker, by another name or inside the given one.
    outer = scratch / "outer"
    case = scratch / "herd-Case"
    for path in (outer / "inner", case):
        (path / "logs").mkdir(parents=True)
    (outer / "logs").mkdir()
    holders = [("a folder that holds a live run", outer, outer / "inner")]
    # APFS and HFS+ are case-insensitive by default.
    if (scratch / "HERD-case").exists():
        holders.append(
            ("a live run's folder in other case", scratch / "HERD-case", case)
        )
    for name, given, used in holders:
        bench.can("events", {"terminals": [terminal("t7", "x", str(used.resolve()))]})
        code, removed, blocked = blockers(bench.herd("clean", "--run", str(given)))
        check(
            f"clean refuses {name}",
            code == 1 and removed is False and "t7" in blocked,
            blocked,
        )
        check(f"clean keeps {name}", used.is_dir())

    bench.can("events", {"terminals": []})
    inner = scratch / "herd-inner"
    inner.symlink_to(folder)
    alias = scratch.parent / "alias"
    alias.symlink_to(scratch)
    unrelated = scratch / "other.A1b2c3"
    (unrelated / "logs").mkdir(parents=True)
    no_ledger = scratch / "herd-review.A1b2c3"
    (no_ledger / "logs").mkdir(parents=True)
    linked = scratch / "herd-linked.A1b2c3"
    linked.mkdir()
    (linked / "logs").symlink_to(folder / "logs")
    linked_ledger = scratch / "herd-book.A1b2c3"
    (linked_ledger / "logs").mkdir(parents=True)
    (linked_ledger / "logs/run.md").symlink_to(folder / "logs/run.md")
    (scratch / "logs").mkdir()
    for name, path, text in (
        ("a link in the scratch tree", inner, "symlink"),
        (
            "a folder outside the scratch tree",
            bench.run_folder,
            str(bench.tmp / "agents"),
        ),
        ("an unrelated scratch folder", unrelated, "scratch herd-"),
        ("a matching name without a ledger", no_ledger, "logs/run.md"),
        ("a linked logs folder", linked, "logs/run.md"),
        ("a linked ledger", linked_ledger, "logs/run.md"),
        ("a linked parent", alias / folder.name, "scratch herd-"),
        ("a traversal", scratch / ".." / "repo" / folder.name, "scratch herd-"),
        ("a repo with a logs folder", scratch, "scratch herd-"),
    ):
        code, removed, blocked = blockers(bench.herd("clean", "--run", str(path)))
        check(f"clean refuses {name}", code == 1 and text in blocked, blocked)
    check(
        "clean keeps the refused folders",
        folder.is_dir() and inner.is_symlink() and bench.run_folder.is_dir(),
    )

    for name in ("unrelated.txt", "logs/trace.txt", "logs/other.log"):
        extra = folder / name
        extra.write_text("Keep this.")
        code, removed, blocked = blockers(bench.herd("clean", "--run", str(folder)))
        check(
            "clean keeps unrelated files and the ledger",
            code == 1
            and removed is False
            and name in blocked
            and extra.is_file()
            and (folder / "logs/run.md").exists(),
            blocked,
        )
        extra.unlink()
    report = folder / "logs/review.a1.r1.md"
    report.symlink_to(folder / "logs/run.md")
    code, removed, blocked = blockers(bench.herd("clean", "--run", str(folder)))
    check(
        "clean refuses a linked report",
        code == 1
        and removed is False
        and "review.a1.r1.md" in blocked
        and report.is_symlink(),
        blocked,
    )
    report.unlink()
    (folder / "logs/build.a1.r3.md").write_text("Previous report.")
    (folder / "logs/build.brief.md").write_text("Build.")
    for name in (
        "build.a1.r1.md", "build.msg.1.md", "build.progress.md", "build.rounds.json",
        "build.turns.json", "build.a1.r2.unconfirmed", "build.a1.last-stall",
        "build.a1.resume", "build.a1.interrupt-ignored", "build.a1.owns.json",
        "build.a1.silent-start", "build.a1.brief-told",
        "handled.json", "failed-starts.json", "acked-work.json",
    ):
        (folder / "logs" / name).touch()

    bench.can("events", {"terminals": [{"labels": None}]})
    refused("malformed snapshot", bench.herd("clean", "--run", str(folder)), "snapshot")
    check("clean keeps the folder after a malformed snapshot", folder.is_dir())

    bench.can("events", "hc is down", code=1)
    result = bench.herd("clean", "--run", str(folder))
    refused("clean without hc", result, "down")
    check("clean keeps the folder when hc fails", folder.is_dir())

    unknown = terminal("t9", "maybe", str(real), state="unknown")
    bench.can("events", {"terminals": [unknown]})
    code, removed, blocked = blockers(bench.herd("clean", "--run", str(folder)))
    check(
        "clean keeps the run when its worker state is unknown",
        code == 1 and removed is False and "t9" in blocked and folder.is_dir(),
        blocked,
    )

    # Missing or malformed labels can hide a live worker.
    unlabeled = terminal("t9", "maybe", str(real))
    del unlabeled["labels"]
    odd = terminal("t9", "maybe", str(real), labels={"herd": {"path": str(real)}})
    for invalid in (unlabeled, odd):
        bench.can("events", {"terminals": [invalid]})
        result = bench.herd("clean", "--run", str(folder))
        refused("clean with invalid labels", result, "`labels`")
        check("clean keeps the run with invalid labels", folder.is_dir() and result[2]["effects"] == "none", result)

    # A run with a link to these logs shares its files.
    bench.can("events", {"terminals": [terminal("t7", "build", str(linked))]})
    code, removed, blocked = blockers(bench.herd("clean", "--run", str(folder)))
    check(
        "clean keeps logs used by a live worker through a link",
        code == 1 and removed is False and "t7" in blocked and folder.is_dir(),
        blocked,
    )
    # The finished terminals of the run, of any coordinator, and of a run inside it.
    ended = [
        terminal("t8", "old", str(real), state="finished", status=None),
        terminal("t10", "kept", str(real), state="finished", status=None, parent="t99", labels={"keep": "1"}),
        terminal("t11", "deep", str(real / "inner"), state="finished", status=None),
        terminal("t12", "else", str(bench.run_folder), state="finished", status=None),
    ]
    busy = terminal("t13", "busy", str(real), status="idle")
    bench.can("events", {"terminals": [*ended, busy]})
    code, out, err, calls = bench.herd("clean", "--run", str(folder))
    check(
        "clean removes no terminal while a worker of the run is not finished",
        code == 1 and out.get("removed") is False and out.get("terminals") == [] and not [c for c in calls if c[0] == "rm"] and folder.is_dir(),
        out or err,
    )
    bench.can("events", {"terminals": ended})
    code, out, err, calls = bench.herd("clean", "--run", str(folder))
    check(
        "clean deletes an idle run folder",
        code == 0
        and isinstance(out, dict)
        and out.get("removed") is True
        and out.get("folder") == str(real)
        and out.get("effects") == "applied"
        and not folder.exists(),
        out or err,
    )
    check(
        "clean removes only the finished terminals of the run and reports each one",
        [c for c in calls if c[0] == "rm"] == [["rm", address, "--json"] for address in ("t8", "t10", "t11")]
        and [(t["name"], t["terminal"], t["removed"]) for t in out["terminals"]]
        == [("old", "t8", True), ("kept", "t10", True), ("deep", "t11", True)],
        (calls, out),
    )

    # A terminal that hc does not remove changes nothing for the folder: no worker of the run is live.
    (folder / "logs").mkdir(parents=True)
    (folder / "logs/run.md").write_text("Build\n", encoding="utf-8")
    bench.can("rm", "no such terminal", code=1)
    code, out, err, calls = bench.herd("clean", "--run", str(folder))
    bench.can("rm")
    check(
        "clean deletes the folder and reports each terminal that hc did not remove",
        code == 0
        and out.get("removed") is True
        and out.get("effects") == "applied"
        and not folder.exists()
        and [(t["terminal"], t["removed"], "no such terminal" in t.get("error", "")) for t in out["terminals"]]
        == [(address, False, True) for address in ("t8", "t10", "t11")]
        and "removed: false" in out["next"],
        out or err,
    )


if __name__ == "__main__":
    run_tests(globals())
