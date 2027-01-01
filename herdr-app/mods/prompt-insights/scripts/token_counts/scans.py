"""Many logs at once. A log that is the same as in the last refresh is not read again.

The results are in marshal, the format of compiled modules, because they have sets, and pairs as keys.
"""

import marshal
import os
import subprocess
import sys
from pathlib import Path

from workbench.records import record, save

from . import claude, codex
from .store import SCANS

PROCESSES = 4
# The start of the processes takes longer than to read less than this here.
WORTH_PROCESSES = 32 * 1024 * 1024
PROGRAM = Path(__file__).parents[1] / "insights.py"


def scan(job):
    tool, main, files = job
    paths = [path for path, *_ in files]
    return claude.scan(main, paths) if tool == "claude" else codex.scan(*paths)


def scan_changed(jobs, recent):
    """The result of each job. The next refresh gets those of the logs that changed since `recent`, because it lists no older ones."""
    known = kept()
    new = [job for job in jobs if job not in known]
    found = {**known, **dict(zip(new, scan_all(new)))}
    # A log that could not be read can be readable later, with no change of its time.
    whole = {plain(job): found[job] for job in jobs
             if found[job] and not found[job].get("unread") and any(file.changed >= recent for file in job.files)}
    if whole.keys() != known.keys():
        save(SCANS, marshal.dumps((scanner(), whole)))
    return [found[job] for job in jobs]


def kept():
    """The results of the last refresh, if the same program made them in the same time zone."""
    try:
        made_by, found = marshal.loads(record(SCANS))
    except (OSError, EOFError, TypeError, ValueError):
        return {}
    return found if made_by == scanner() else {}


def scanner():
    return os.environ["TZ"], [(path.name, path.stat().st_mtime_ns) for path in sorted(Path(__file__).parent.glob("*.py"))]


def plain(job):
    return job.tool, job.main, tuple(map(tuple, job.files))


def size(job):
    return sum(file.size for file in job.files)


def scan_all(jobs):
    if sum(map(size, jobs)) < WORTH_PROCESSES:
        return list(map(scan, jobs))
    shares, sizes = [[] for _ in range(PROCESSES)], [0] * PROCESSES
    for job in sorted(jobs, key=size, reverse=True):
        smallest = sizes.index(min(sizes))
        shares[smallest].append(job)
        sizes[smallest] += size(job)
    running = [subprocess.Popen([sys.executable, "-ISB", PROGRAM, "scan"], stdin=subprocess.PIPE, stdout=subprocess.PIPE) for _ in shares]
    for process, share in zip(running, shares):
        process.stdin.write(marshal.dumps(list(map(plain, share))))
        process.stdin.close()
    found = {}
    for process, share in zip(running, shares):
        output = process.stdout.read()
        if process.wait():
            raise RuntimeError
        found.update(zip(share, marshal.loads(output)))
    return [found[job] for job in jobs]


def scan_share():
    """One of the processes. If the refresh is stopped, it ends after its share."""
    sys.stdout.buffer.write(marshal.dumps(list(map(scan, marshal.load(sys.stdin.buffer)))))
