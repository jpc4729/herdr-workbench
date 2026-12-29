"""A run of Sharpen ends with all that it started: after Stop, at its time limit and when its process dies."""

import os
import signal
import subprocess as sp
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from sharpen import AGY_ID, SECRET, gone, test, until  # noqa: E402


def main(w):
    home, folder = w.home, w.folder
    helper, plan, calls, entries, request, ended, go = w.helper, w.plan, w.calls, w.entries, w.request, w.ended, w.go
    # C15: Stop ends the CLI and its child, also one that ignores SIGTERM, but no other process.
    other = sp.Popen(["sleep", "60"], start_new_session=True)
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
        helper("stop", key)
        entry = ended(key)
        assert (entry["state"], entry["error"], entry["prompt"]) == ("failed", "You stopped this run.", SECRET)
        assert gone(child)
        assert calls()[-1]["args"] == ["conversations", "clean", "--yes", AGY_ID]
    assert other.poll() is None
    other.kill()
    other.wait()
    helper("stop", key)
    assert not (folder / f"{key}.stop").exists(), "a stop after the end does nothing"

    # C15: the time limit.
    for limit in (0.5, 2, 8):
        plan(hang="yes")
        entry = go(limit=limit)
        assert entry["state"] == "failed" and "more than" in entry["error"]
        if (home / "ready").exists():
            break  # On a busy computer, the limit can end the fake before it has a child.
    assert gone(int((home / "child").read_text()))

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
    (runner,) = [int(pid) for pid in sp.run(["pgrep", "-f", key], capture_output=True, text=True, check=False).stdout.split()]
    os.kill(runner, signal.SIGKILL)
    until(lambda: gone(runner), "the run is dead")
    assert (folder / f"{key}.lock").exists() and next(e for e in entries() if e["id"] == key)["state"] == "failed"
    os.killpg(os.getpgid(child), signal.SIGKILL)
    # A run that gets SIGTERM ends its CLI first.
    plan(hang="yes")
    key = request()
    helper("run", key)
    until((home / "ready").exists, "the fake runs")
    (runner,) = [int(pid) for pid in sp.run(["pgrep", "-f", key], capture_output=True, text=True, check=False).stdout.split()]
    os.kill(runner, signal.SIGTERM)
    assert ended(key)["error"] == "The run was interrupted."
    assert gone(int((home / "child").read_text()))


if __name__ == "__main__":
    test(main, "ok: Sharpen stops")
