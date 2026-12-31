"""One quiet terminal, then a line per second and a changed path every five seconds."""

import signal
import sys
import time
from pathlib import Path

job, seconds = sys.argv[1:]
folder = Path(__file__).parent
(folder / f"ready-{job}").touch()
while not (folder / "go").exists():
    time.sleep(.1)
# The monotonic clocks of macOS Python 3.9 have different origins across processes.
start = float((folder / "go").read_text())
previous = None
for tick in range(int(seconds)):
    time.sleep(max(0, start + tick - time.time()))
    print(f"test {job} step {tick}", flush=True)
    if tick % 5 == 0:
        # Keep the number and size of files constant as the trial goes on.
        path = Path(f"job-{job}-{tick // 5 % 2}.txt")
        if previous is not None:
            previous.rename(path)
        else:
            path.write_text(f"job {job}\n")
        previous = path
(folder / f"done-{job}").touch()
signal.pause()  # Stay in the terminal until the preview closes.
