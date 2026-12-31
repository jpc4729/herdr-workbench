"""A drift in the timer is safe. A blind interval or a hidden window is not."""

import sys
import tempfile
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "herdr-app/support/performance"))
from report import report


def check(runs, ticks):
    (runs[1] / "events").write_text("".join(ticks))
    # Both terminals grow equally. Only the final minute changes the difference.
    samples = {t: [(0, t), (0, t + 2 + (t > 3600))] for t in range(3661)}
    with redirect_stdout(StringIO()) as output:
        status = report(runs, 0, samples, 60, 3600)
    return status, output.getvalue()


with tempfile.TemporaryDirectory() as folder:
    windows = [Path(folder) / name for name in ("plain", "workbench")]
    events = [f" WBM {t} changes window false/true\n" for t in range(500, 3660000, 5050)]
    for window in windows:
        window.mkdir()
        (window / "events").write_text("".join(events))
    code, summary = check(windows, events)
    assert code == 0 and "Change above plain Herdr +1.00 MiB" in summary
    for value in ("false/false", "true/true"):
        assert check(windows, [*events[:-1], events[-1].replace("false/true", value)])[0] == 1
    # A duplicate elsewhere cannot compensate for a missing sample.
    assert check(windows, [*events[:5], events[4], *events[6:]])[0] == 1
