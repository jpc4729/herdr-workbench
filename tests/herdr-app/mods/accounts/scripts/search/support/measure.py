"""Measure searches and refreshes of search.py with fake sessions.

    /usr/bin/python3 -ISB tests/herdr-app/mods/accounts/scripts/search/support/measure.py [--full-size]

Each number is of a new process, and each line has the load of the Mac. The limits are for a quiet one, and the program
ends with an error if search.py misses one. --full-size writes about 13 GB to TMPDIR, and removes it at the end.
"""

import argparse
import json
import os
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fixture
from home import Home

WORDS = ("search", "session history", "workbench", "the")
# On macOS this first finds the Python of Xcode, which takes 10 ms of each start.
PYTHON = "/usr/bin/python3"


def command(home, **fields):
    return [PYTHON, *home.command()[1:], json.dumps(fields)]


def request(home, **fields):
    """The answer and its time in milliseconds."""
    start = time.perf_counter()
    done = subprocess.run(command(home, **fields), env=home.environment, capture_output=True, check=True, timeout=900)
    elapsed = (time.perf_counter() - start) * 1000
    answer = json.loads(done.stdout)
    assert not done.stderr and "error" not in answer, (fields["op"], answer)
    return answer, elapsed


class Report:
    def __init__(self):
        self.missed = []

    def add(self, name, times, limit):
        times = sorted(times)
        misses = sum(elapsed >= limit for elapsed in times)
        if misses > len(times) // 20:  # 95 of 100
            self.missed.append(name)
        print(f"{name:10} n {len(times):3}  median {statistics.median(times):8.1f}  "
              f"p95 {times[(len(times) * 95 + 99) // 100 - 1]:8.1f}  max {times[-1]:8.1f} ms  "
              f"over {limit} ms: {misses}  load {os.getloadavg()[0]:.1f}", flush=True)


def first_index(home, report):
    """The first refresh, with searches at the same time."""
    start = time.perf_counter()
    refresh = subprocess.Popen(command(home, op="refresh", stage="main"), env=home.environment, stdout=subprocess.DEVNULL)
    times = []
    while refresh.poll() is None:
        answer, elapsed = request(home, op="query", q="search", limit=30)
        # A search has all sessions or none.
        assert not answer["rows"] or refresh.wait() == 0
        times.append(elapsed)
    assert refresh.returncode == 0
    report.add("first", [(time.perf_counter() - start) * 1000], 600_000)
    report.add("meanwhile", times, 1000)


def searches(home, report):
    times = []
    for word in WORDS:
        fields = {"op": "query", "q": word, "limit": 30, "sort": "best", "live": [], "offset": 0}
        assert request(home, **fields)[0]["counts"]["all"]
        times += [request(home, **fields)[1] for _ in range(25)]
    report.add("query", times, 100)


def insights(home, report):
    """The first page of each list, as the window asks for it."""
    times = []
    for fields in [{"view": view, "q": q} for view in ("prompts", "sessions") for q in ("", "the")]:
        assert len(request(home, op="insights", **fields)[0]["rows"]) == 30
        times += [request(home, op="insights", **fields)[1] for _ in range(10)]
    report.add("insights", times, 300)


def refreshes(home, report):
    def run(name, count, limit, changed, before=lambda number: None):
        times = []
        for number in range(count):
            before(number)
            answer, elapsed = request(home, op="refresh", stage="main")
            assert answer["changed"] == changed
            times.append(elapsed)
        report.add(name, times, limit)

    def append(number):
        with log.open("ab") as file:
            file.write(fixture.codex_message(f"added {number}"))

    run("unchanged", 20, 300, False)
    log = fixture.large_log(home)
    run("large log", 1, 600_000, True)
    run("append", 20, 1000, True, append)
    hit, = request(home, op="query", q="added", limit=30)[0]["rows"]
    assert hit["count"] == 20
    log.unlink()
    run("remove", 1, 600_000, True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--full-size", action="store_true")
    options = parser.parse_args()
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as folder:
        folder = os.path.realpath(folder)
        if options.full_size and shutil.disk_usage(folder).free < 20 * 1024 ** 3:
            sys.exit("The full size needs 20 GiB of free space")
        home = Home(Path(folder), fixture.PROFILES)
        fixture.write(home, options.full_size)
        report = Report()
        first_index(home, report)
        searches(home, report)
        insights(home, report)
        refreshes(home, report)
        with home.tables() as db:
            assert db.execute("PRAGMA quick_check").fetchone() == ("ok",)
            found = tuple(db.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                          for table in ("sessions", "messages"))
        assert found == (fixture.SESSIONS, fixture.MESSAGES), found
    if report.missed:
        sys.exit("Over the limit: " + ", ".join(report.missed))


if __name__ == "__main__":
    main()
