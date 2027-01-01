"""A drift in the timer is safe. A blind interval or a hidden window is not."""

import sys
import tempfile
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from performance.report import report
from performance.trace import instrument


def check(runs, ticks):
    (runs[1] / "events").write_text("".join(ticks))
    # Both terminals grow equally. Only the final minute changes the difference.
    samples = {t: [(0, t), (0, t + 2 + (t > 3600))] for t in range(3661)}
    with redirect_stdout(StringIO()) as output:
        status = report(runs, 0, samples, 60, 3600)
    return status, output.getvalue()


def counted(mod):
    """A mod calls each import by its own name, and the table counts it by that of Herdr."""
    mod.mkdir()
    (mod / "main.js").write_text("export default class {\n  render() {}\n}\n")
    (mod / "data.js").write_text('import { exec as run, hc, setShared } from "herdr";\n')
    instrument(mod)
    first, *wrappers = (mod / "data.js").read_text().splitlines()
    assert first == 'import { exec as _host_exec, hc as _host_hc, setShared as _host_setShared } from "herdr";'
    assert [line.split("(", 1)[0] for line in wrappers if line] == [f"function {name}" for name in ("run", "hc", "setShared", "_measure")]
    assert '_measure("exec", args[0]); return _host_exec(' in "".join(wrappers)


with tempfile.TemporaryDirectory() as folder:
    counted(Path(folder) / "workbench-test")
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
