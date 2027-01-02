"""Test coordinator eligibility and the worker limit across concurrent launches."""

import fcntl
import json
import os
import shutil
import subprocess as sp
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "support"))
from herd_bench import (
    COORDINATOR,
    check,
    coordinator,
    exited,
    owns_file,
    record,
    refused,
    run_tests,
    status_rows,
    terminal,
)


def test_worker_start(bench):
    """Only the main session can start or resume an agent."""
    caller = terminal(COORDINATOR, "build", "/tmp/agents/run", parent="t0")
    config = str(bench.workbench / "config")
    for name, labels, env in (
        ("a worker", caller["labels"], {}),
        ("a Claude worker without its labels", {}, {"HERD_WORKER": "1"}),
        ("a managed worker without its labels", {}, {"WORKBENCH_HERD_CONFIG": config, "WORKBENCH_HERD_STATE": str(bench.workbench / "state")}),
    ):
        bench.can("get", {**caller, "labels": labels})
        refused(name, bench.start("sub", "grok-worker", **env), "cannot start workers")
        refused(f"a handoff from {name}", bench.start("sub", "grok-worker", "--handoff", **env), "cannot start workers")
    old = exited(bench, "t5", "sub", "claude", session="56565656-80cd-469f-b8b1-8b2f455c8582")
    bench.can("get", caller)
    bench.can("events", {"terminals": [old]})
    result = bench.herd("resume", "--run", str(bench.run_folder), "sub", "Continue.")
    refused("an agent trying to resume another agent", result, "cannot start workers")
    check("a refused resume keeps the attempt free", not (bench.logs / "sub.a1.resume").exists())


def test_ancestor_labels(bench):
    """The main session check reads each terminal up to the root, and takes no news.

    A removed ancestor ends the walk, as its children ended with it.
    """
    bench.can("run", {"address": "t5"})
    bench.can("get", {**coordinator("claude-code"), "parent": "t0"})
    shell = record("t0", parent="t00", labels={"where": "demo / 1"})
    for name, shown in (
        ("a terminal below a worker", [terminal("t0", "lead", "/outer")]),
        ("a terminal two levels below a worker", [shell, terminal("t00", "lead", "/outer")]),
    ):
        bench.can("events", {"terminals": shown})
        refused(name, bench.start("deep", "grok-worker"), shown[-1]["address"])
    for name, shown in (
        ("whose parent hc removed", []),
        ("whose grandparent hc removed", [shell]),
        ("below plain terminals", [shell, record("t00")]),
    ):
        bench.can("events", {"terminals": shown})
        code, _, err, calls = bench.start("deep", "grok-worker")
        check(f"a main session {name} can start agents", code == 0, err)
        check("the parent check takes no news", ["events", "--json", "--terminal", "t0"] in calls, calls)
    bench.can("events", "hc is down", code=1)
    refused("a parent chain that hc cannot read", bench.start("deep", "grok-worker"), "hc events")
    bench.can("events", {"terminals": [{**shell, "parent": "t0"}]})
    refused("a parent chain with a loop", bench.start("deep", "grok-worker"), "loop")


def test_get_fields(bench):
    """A caller without a field that the main session check reads cannot start workers."""
    bench.can("run", {"address": "t8"})
    worker = terminal(COORDINATOR, "lead", "/outer", parent="t0")
    for field in ("labels", "parent", "status"):
        caller = dict(worker)
        del caller[field]
        bench.can("get", caller)
        result = bench.start("no-field", "grok-worker")
        refused(f"a start when hc get gives no {field}", result, f"`{field}`")
        check(f"a start without {field} has no effects", result[2]["effects"] == "none", result)
    bench.can("get", {**worker, "labels": None})
    refused("a start when hc get gives invalid labels", bench.start("no-field", "grok-worker"), "`labels`")


def test_start_limits(bench):
    """Count live direct Workbench terminals across runs, regardless of turn."""
    run = str(bench.run_folder)
    bench.allow_start("t8", app="codex")
    idle = terminal("t2", "build", run, status="idle")
    bench.can("events", {"terminals": [idle]})
    refused("current owner", bench.start("build", "grok-worker"), "already active")
    blocked = terminal("t3", "test", "/other", status="blocked")
    unknown = terminal("t4", "review", "/third", state="unknown", status=None)
    others = [
        terminal("t5", "nested", run, parent="t2"),
        terminal("t6", "foreign", run, parent="t99"),
        record("t7", parent=COORDINATOR),
    ]
    bench.can("events", {"terminals": [idle, blocked, unknown, *others]})
    refused("fourth worker", bench.start("next", "grok-reviewer"), "limit of 3")
    bench.can("events", "disconnected")
    refused("missing snapshot", bench.start("next", "grok-worker"), "snapshot")
    blocked["state"] = "finished"
    bench.can("events", {"terminals": [idle, blocked, unknown, *others]})
    code, out, err, _ = bench.start("next", "grok-reviewer")
    check("a finished terminal frees the main slot", code == 0, err)
    check("refused starts take no attempt", out["report"] == str(bench.report("next")), out)


def test_simultaneous_starts(bench):
    """Two runs compete for the last free slot under one coordinator."""
    bench.allow_start("t4", app="codex")
    live = [terminal("t2", "one", "/a"), terminal("t3", "two", "/b")]
    bench.can("events", {"terminals": live})
    bench.can("after-run", {"terminals": [*live, terminal("t4", "three", "/c")]})
    starts = []
    for name in ("first", "second"):
        # Coordinators can run different copies of the same script.
        script = shutil.copyfile(bench.script, bench.script.with_name(f"{name}.py"))
        folder = bench.root / f"race-{name}"
        (folder / "logs").mkdir(parents=True)
        (folder / "logs" / f"{name}.brief.md").write_text("Do it.\n")
        command = [
            sys.executable, "-I", script, "start", "--run", folder,
            "--name", name, "--template", "grok-worker",
        ]
        starts.append(
            sp.Popen(command, env=bench.env(CHECK_LAUNCH_LOCK=str(bench.workbench / "config")),
                     stdout=sp.PIPE, stderr=sp.PIPE, text=True)
        )
    results = [start.communicate(timeout=60) for start in starts]
    check(
        "only one simultaneous start gets the last slot",
        sorted(start.returncode for start in starts) == [0, 1]
        and any("limit of 3" in err for _, err in results),
        results,
    )


def test_limit_holders(bench):
    """Status marks reclaimable workers. A limit refusal lists the slot holders.

    Reclaimable: the turn ended, and the current report counts and is not Waiting.
    """
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    terminals = [
        terminal("t2", "busy", "/other"),
        terminal("t3", "waits", run, status=done),
        terminal("t4", "built", run, status=done),
        terminal("t7", "silent", run, status=done),
    ]
    bench.report("waits").write_text("Waiting: the build runs.\n")
    bench.report("built").write_text("Done: built it.\n")
    bench.can("events", {"terminals": terminals})
    rows = status_rows(bench)
    check(
        "status marks only the reclaimable worker",
        {name: row.get("reclaimable") for name, row in rows.items()}
        == {"waits": False, "built": True, "silent": False},
        rows,
    )

    bench.allow_start("t8")
    result = bench.start("next", "grok-worker")
    refused("a start over the limit", result, "limit of 3")
    err = result[2]
    holders = err.get("holders", [])
    check("the limit refusal has the code workbench_limit", err.get("code") == "workbench_limit", err)
    check(
        "the limit refusal lists each holder, reclaimable first",
        [h["name"] for h in holders][:1] == ["built"]
        and sorted(h["name"] for h in holders) == ["built", "busy", "silent", "waits"]
        and all({"name", "run", "status", "terminal"} <= set(h) for h in holders),
        holders,
    )
    first = holders[0] if holders else {}
    check(
        "a reclaimable holder gives its stop command",
        first.get("next", "").startswith("herd.py stop --run ")
        and first["next"].endswith(" built")
        and first["next"] in err["next"]
        and first.get("run") == run
        and first.get("terminal") == "t4",
        err,
    )
    check("only a reclaimable holder gives a stop command", all("next" not in h for h in holders[1:]), holders)


def test_slots(bench):
    """Slots gives the used and free slots across all runs, and their holders.

    It takes no lock and no news: it asks only hc events.
    """
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    caller = coordinator("claude-code")
    holders = [
        terminal("t2", "busy", "/other"),
        terminal("t3", "built", run, status=done),
        terminal("t4", "old", run, state="finished", status=None),
    ]
    bench.report("built").write_text("Done: built it.\n")
    # slots compares no work state, so it never reads the acked state of the paths.
    owns_file(bench, "built").write_text(json.dumps({"paths": [str(bench.root)]}))
    acked = bench.logs / "acked-work.json"
    acked.write_text("not JSON")
    bench.can("events", {"terminals": [caller, *holders]})
    lock = os.open(bench.workbench / "config", os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        code, out, err, calls = bench.herd("slots")
    finally:
        os.close(lock)
    check(
        "slots gives used and free slots of a main session",
        code == 0
        and (out["limit"], out["used"], out["free"]) == (3, 2, 1)
        and out["effects"] == "none"
        and out["next"],
        err or out,
    )
    check(
        "slots lists the holders, reclaimable first",
        [(h["name"], h["reclaimable"], h["run"], h["terminal"]) for h in out["holders"]]
        == [("built", True, run, "t3"), ("busy", False, "/other", "t2")],
        out,
    )
    check("slots asks only hc events", calls and all(call[0] == "events" for call in calls), calls)

    lead = terminal(COORDINATOR, "lead", "/outer", parent="t0")
    bench.can("events", {"terminals": [lead, *holders]})
    refused("a worker asking for slots", bench.herd("slots"), "cannot start workers")
    acked.unlink()
    owns_file(bench, "built").unlink()

    bad = terminal("t5", "odd", run, labels={"attempt": "one"})
    bench.can("events", {"terminals": [caller, *holders, bad]})
    result = bench.herd("slots")
    refused("slots with an invalid attempt label", result, "invalid attempt label")
    check(
        "slots with a bad record says to tell the user and has no effects",
        "Tell the user that hc gave an unexpected record" in result[2]["next"]
        and result[2]["effects"] == "none",
        result[2],
    )


if __name__ == "__main__":
    run_tests(globals())
