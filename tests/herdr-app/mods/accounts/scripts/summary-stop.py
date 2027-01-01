"""The run that writes a summary always ends: at its limit, after Ctrl+C and when the window closes. It calls no model."""

import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from sessions import IDS, World

# Ctrl+C, also twice, and a closed window.
STOPS = (("claude-default", True, b"\x03"), ("claude-default", "stubborn", b"\x03\x03\x03"), ("grok-default", True, b"\x03\x03\x03"), ("grok-default", True, b""), ("grok-default", "stubborn", b""))


def gone(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


def ended(w, case):
    assert gone(int((w.folder / "ready").read_text())), f"the run is alive: {case}"


def limit(w):
    """A run that never ends costs no more than the limit."""
    helper = w.script.with_name("workbench") / "summary.py"
    whole = helper.read_text()
    helper.write_text(whole.replace("MINUTES * 60", "1"))
    assert helper.read_text() != whole
    w.plan(hang=True)
    w.fork("claude-default", "codex-default", "summary", fails="The summary took more than")
    ended(w, "limit")


def stop(w, source, hang, keys):
    """Grok also forgets its session."""
    # Send the next Ctrl+C during cleanup, once the CLI has received SIGTERM or
    # Grok has started deleting the temporary session.
    repeat = len(keys) > 1
    w.plan(hang=hang, pause_delete=repeat and source == "grok-default")
    marker = w.folder / ("paused" if source == "grok-default" else "stopping")
    then = [(lambda _: marker.exists(), keys[1:])] if repeat else []
    ready = w.folder / "ready"
    code, shown = w.terminal(lambda _: ready.exists() and ready.read_text(), keys[:1], ["summary", IDS[source.partition("-")[0]], source, "codex-default"], then=then)
    assert code and (not keys or "Stopped. No session was started." in shown), (code, shown)
    ended(w, (source, hang, keys))
    ran = next(call for call in w.calls() if "stdin" in call)
    assert source != "grok-default" or w.calls()[-1]["args"] == ["sessions", "delete", ran["args"][1]] and (w.folder / "deleted").exists(), w.calls()
    assert list((w.home / "tmp").iterdir()) == []


if __name__ == "__main__":
    # The cases mostly wait, so they run at the same time, each with its own install.
    with tempfile.TemporaryDirectory() as folder, ThreadPoolExecutor() as pool:
        # Each install changes the umask. Finish them all before starting a thread.
        root = Path(folder).resolve()
        cases = [(limit,), *((stop, *case) for case in STOPS)]
        worlds = [World(root / str(n)) for n in range(len(cases))]
        jobs = [pool.submit(check, world, *args) for world, (check, *args) in zip(worlds, cases)]
        for job in jobs:
            job.result()
    print("Stopped summaries: the limit, Ctrl+C and a closed window pass.")
