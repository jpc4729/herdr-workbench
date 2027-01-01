"""accounts.py started: the account of a process, from the records that a start leaves."""

import os
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from answers import ask
from home import Fixture


def main(f):
    f.env["PATH"] += ":/usr/bin:/bin"  # for ps
    folder = f.root / "state/workbench/started"
    folder.mkdir(parents=True)

    def started(*pids):
        return ask(f, "started", *map(str, pids))

    def put(pid, words):
        (folder / str(pid)).touch(mode=0o600)
        (folder / str(pid)).write_text(words)
        return folder / str(pid)

    session = subprocess.Popen(["sleep", "60"], start_new_session=True)
    try:
        assert started(session.pid) == {}
        record = put(session.pid, "claude-work worker\n")
        # One call answers for several processes. One of them has no record.
        assert started(session.pid, os.getpid(), 999999) == {str(session.pid): {"account": "claude-work", "role": "worker"}}
        record.write_text("other-work main\n")
        assert started(session.pid) == {} and record.exists()
        # The ID now belongs to a later process than the record.
        record.write_text("claude-work worker\n")
        os.utime(record, (1, 1))
        assert started(session.pid) == {}
    finally:
        session.kill()
        session.wait()

    # wt runs the session of a new worktree, so Herdr names wt, which leads the group. Two accounts there tell nothing.
    group = subprocess.Popen(["sh", "-c", "sleep 60 & echo $!; sleep 60 & echo $!; wait"], stdout=subprocess.PIPE, text=True, start_new_session=True)
    try:
        first, second = (group.stdout.readline().strip() for _ in range(2))
        put(first, "claude-work main\n")
        # The records of ended sessions stay until the next call. These IDs are above those of any process.
        for old in range(100_000_000, 100_000_300):
            put(old, "claude-old main\n")
        put("9" * 40, "claude-old main\n")
        assert started(group.pid) == {str(group.pid): {"account": "claude-work", "role": "main"}}
        assert [path.name for path in folder.iterdir()] == [first] and not record.exists()
        put(second, "codex-work worker\n")
        assert started(group.pid) == {}
    finally:
        os.killpg(group.pid, signal.SIGKILL)
        group.wait()
    for wrong in ((), ("x",), ("1", "-1")):
        ask(f, "started", *wrong, code=1)
    # Behind a link are files that are no records.
    (folder / "9999999").touch()
    folder.symlink_to(folder.rename(f.home / "own"))
    ask(f, "started", "1", code=1)
    assert (folder / "9999999").exists()


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as folder:
        main(Fixture(Path(folder).resolve(), True))
