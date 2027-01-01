"""A run of Sharpen outlives the window that started it, and ends with all that it started: after Stop, at its time limit and when its process dies."""

import json
import os
import signal
import subprocess as sp
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from world import AGY_ID, SECRET, gone, json_result, test, until


def main(w):
    home, folder = w.home, w.folder
    helper, plan, calls, entries, request, ended, go = w.helper, w.plan, w.calls, w.entries, w.request, w.ended, w.go
    # C15: Stop ends the CLI and its child, also one that ignores SIGTERM, but no other process.
    other = sp.Popen(["sleep", "60"], start_new_session=True)
    try:
        for hang in ("yes", "stubborn"):
            plan(hang=hang, init=AGY_ID)
            key = request("agy")
            helper("run", key)
            until((home / "ready").exists, "the fake runs")
            (running,) = [e for e in entries() if e["id"] == key]
            assert running["state"] == "running"
            child = int((home / "child").read_text())
            assert helper("run", key, check=False).returncode != 0, "one run for each entry"
            helper("clear", *(e["id"] for e in entries()))
            assert [e["id"] for e in entries()] == [key], "a live run stays"
            with sp.Popen(w.command("wait", key), env=w.env, stdout=sp.PIPE, text=True) as waits:
                assert json.loads(helper("state", key).stdout)["state"] == "running" and waits.poll() is None
                helper("stop", key)
                said = json.loads(waits.communicate(timeout=30)[0])
            assert said == {"state": "failed", "error": "You stopped this run.", "kept": "", "stopped": True}
            entry = ended(key)
            assert (entry["state"], entry["error"], entry["prompt"]) == ("failed", "You stopped this run.", SECRET)
            assert gone(child)
            assert calls()[-1]["args"] == ["conversations", "clean", "--yes", AGY_ID]
        assert other.poll() is None
    finally:
        other.kill()
        other.wait()
    helper("stop", key)
    assert not (folder / f"{key}.stop").exists(), "a stop after the end does nothing"

    # The app closes: its whole process group and session end at once, and the run goes on.
    plan(wait=True, out=json_result())
    key = request()
    with sp.Popen(["/bin/sh", "-c", '"$@"; echo; exec sleep 60', "app", *w.command("run", key)], env=w.env, stdout=sp.PIPE, start_new_session=True) as app:
        app.stdout.readline()
        until((home / "log").exists, "the fake runs")
        os.killpg(app.pid, signal.SIGHUP)
        os.killpg(app.pid, signal.SIGKILL)
    assert [e["state"] for e in entries() if e["id"] == key] == ["running"]
    (home / "go").touch()
    assert ended(key)["result"] == "Find the cause.\n\nFix it."

    # C15: the time limit.
    for limit in (0.5, 2, 8):
        plan(hang="yes")
        entry = go(limits={"run.LIMIT": limit})
        assert entry["state"] == "failed" and "more than" in entry["error"]
        if (home / "ready").exists():
            break  # On a busy computer, the limit can end the fake before it has a child.
    assert gone(int((home / "child").read_text()))
    assert json.loads(helper("wait", entry["id"]).stdout)["stopped"] is False, "the time limit is no stop of the user"

    # C15: a run whose process died, and a request that never started, show as failed.
    old, new = request(age=60_000), request()
    states = {e["id"]: e["state"] for e in entries()}
    assert (states[old], states[new]) == ("failed", "queued")
    # A killed run leaves its lock file, but the lock is free.
    plan(hang="yes")
    key = request()
    helper("run", key)
    until((home / "ready").exists, "the fake runs")
    child = int((home / "child").read_text())
    runner = int((home / "runner").read_text())
    assert runner > 1
    os.kill(runner, signal.SIGKILL)
    until(lambda: gone(runner), "the run is dead")
    assert (folder / f"{key}.lock").exists() and next(e for e in entries() if e["id"] == key)["state"] == "failed"
    os.killpg(os.getpgid(child), signal.SIGKILL)
    # A run that gets SIGTERM ends its CLI first.
    plan(hang="yes")
    key = request()
    helper("run", key)
    until((home / "ready").exists, "the fake runs")
    runner = int((home / "runner").read_text())
    assert runner > 1
    os.kill(runner, signal.SIGTERM)
    assert ended(key)["error"] == "The run was interrupted."
    assert gone(int((home / "child").read_text()))


if __name__ == "__main__":
    test(main, "ok: Sharpen stops")
