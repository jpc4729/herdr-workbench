"""The run that writes a summary always ends: at its limit, after Ctrl+C and when the window closes. It calls no model."""

import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from handoff import World  # noqa: E402

# Ctrl+C, also twice, and a closed window.
STOPS = (("claude-default", True, b"\x03"), ("claude-default", "stubborn", b"\x03\x03\x03"), ("grok-default", True, b"\x03\x03\x03"), ("grok-default", True, b""), ("grok-default", "stubborn", b""))


def ended(w, case):
    try:
        os.kill(int((w.home / "ready").read_text()), 0)
    except ProcessLookupError:
        return
    raise AssertionError(f"the run is alive: {case}")


def limit(w):
    """A run that never ends costs no more than the limit."""
    helper = w.bin / "workbench-handoff.py"
    whole = helper.read_text()
    helper.write_text(whole.replace("LIMIT = 9 * 60", "LIMIT = 1"))
    assert helper.read_text() != whole
    w.plan(hang=True)
    w.fork("claude-default", "codex-default", "--summary", fails="The summary took more than")
    ended(w, "limit")


def stop(w, source, hang, keys):
    """Grok also forgets its session."""
    w.plan(hang=hang, slow=1)
    code, shown = w.terminal(lambda _: (w.home / "ready").exists() and (w.home / "ready").read_text(), keys, source)
    assert code and (not keys or "Stopped. No session was started." in shown), (code, shown)
    ended(w, (source, hang, keys))
    ran = next(call for call in w.calls() if "stdin" in call)
    assert source != "grok-default" or w.calls()[-1]["args"] == ["sessions", "delete", ran["args"][1]] and (w.home / "deleted").exists(), w.calls()
    assert list((w.home / "tmp").iterdir()) == []


if __name__ == "__main__":
    # The cases mostly wait, so they run at the same time, each with its own install.
    with tempfile.TemporaryDirectory(dir=os.path.realpath(tempfile.gettempdir())) as temp, ThreadPoolExecutor() as pool:
        def world(name):
            (Path(temp) / name).mkdir()
            return World(Path(temp) / name / "install")

        cases = [pool.submit(limit, world("limit")), *(pool.submit(stop, world(f"stop {n}"), *case) for n, case in enumerate(STOPS))]
        for case in cases:
            case.result()
    print("Stopped summaries: the limit, Ctrl+C and a closed window pass.")
