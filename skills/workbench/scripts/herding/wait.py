"""The command wait."""

import fcntl
import os
import re
import shlex
from contextlib import contextmanager

from .caller import caller_wait_step
from .failure import TELL_BAD_RECORD, fail, outcome
from .hc import SnapshotError, hc_json, lock_folder
from .run_files import first_line, run_folder
from .status import (
    START_CHECK_SECONDS,
    now_ms,
    printed,
    record_notices,
    run_status,
    run_step,
    silent_start,
    silent_start_file,
)
from .terminals import attempt_of, coordinator, released, snapshot, task_name

WAIT_SECONDS = 1800


def no_news(child):
    """Whether a child in an hc wait result carries no news.

    After a timeout hc lists each live child as `running`. A direct launch has
    no launch task, so its idle prompt at startup also ends the wait.
    """
    if child.get("reason") == "running":
        return True
    return (
        child.get("reason") == "status"
        and child.get("status") == "idle"
        and child.get("turn") == 0
    )


@contextmanager
def wait_lock(address):
    """Let one herd.py wait of a coordinator run at a time.

    hc wait takes the news of all the coordinator's children, so a second wait
    would take news that the first one must give.
    """
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", address)
    path = lock_folder() / f"wait-{safe}.lock"
    lock = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            fail(
                f"another herd.py wait of {address} runs",
                "Do not start a second wait. Use the result of the wait that runs.",
                code="wait_running",
            )
        yield
    finally:
        os.close(lock)


def wait(args):
    """The next news of the caller's children, once: the coordinator starts it again."""
    folder = run_folder(args.run)
    with wait_lock(coordinator()):
        return wait_once(folder, args.timeout)


def hc_wait(folder, timeout):
    """The result of one `hc wait` for any child, which takes the news it gives."""
    consumed = (
        "Do not start a new wait yet: hc can have taken news. Run herd.py"
        f" status --run {shlex.quote(str(folder))} first. Do not assume that"
        " there was no news."
    )
    # A timeout and news both end hc wait. Only its `reason` tells them apart.
    try:
        news = hc_json(
            "wait",
            "--children",
            "any",
            "--json",
            "--timeout",
            str(timeout),
            check=False,
            extra_seconds=timeout,
        )
    except ValueError as error:
        # A timeout, a signal or a cut reply: hc wait started and can have taken news.
        fail(str(error), consumed, "unknown")
    if "error" in news:
        # hc refused the wait, so it took no news.
        fail(f"hc wait failed: {news['error']}")
    if (
        news.get("reason") not in ("children", "message", "timeout")
        or not isinstance(news.get("children"), list)
        or any(
            not isinstance(c, dict)
            or not isinstance(c.get("terminal"), str)
            or not c["terminal"]
            for c in news["children"]
        )
    ):
        fail(f"invalid hc wait result: {news}", consumed, "unknown")
    return news


def new_silent_start(folder):
    """Whether a worker of the run has a silent start without a notice yet."""
    logs, now = folder / "logs", now_ms()
    return any(
        silent_start(t, now)
        and not released(t)
        and first_line(silent_start_file(logs, task_name(t), attempt_of(t))) != t["address"]
        for t in snapshot(folder)
    )


def next_news(folder, timeout):
    """Wait for news in parts, as hc gives no news of a worker that stays silent
    after its start. Only a timeout, which holds no news, leads to the next part."""
    part = START_CHECK_SECONDS
    while True:
        news = hc_wait(folder, min(part, timeout))
        timeout -= part
        if news["reason"] != "timeout" or timeout <= 0 or new_silent_start(folder):
            return news


def wait_once(folder, wait_seconds):
    keep_waiting = caller_wait_step(folder)
    before = [t for t in snapshot(folder) if not released(t)]
    live = any(terminal.get("state") == "live" for terminal in before)
    # With no live worker only unseen news is left, such as the last exit, and
    # hc gives that at once.
    news = next_news(folder, wait_seconds if live else 1)
    # hc waits on all children. A worker can start or exit during the wait.
    addresses = {t["address"] for t in before}
    try:
        current = run_status(folder, with_reports=True)
    except (OSError, ValueError) as error:
        # The wait already consumed the news. Return it even if status failed.
        current = None
        failure = str(error)
        bad_record = isinstance(error, SnapshotError)
    else:
        addresses.update(w["terminal"] for w in current["workers"])
    children = [c for c in news["children"] if not no_news(c)]
    news["children"] = [c for c in children if c["terminal"] in addresses]
    # hc gives news once, so the news of the caller's other children goes back too.
    news["other"] = [c for c in children if c["terminal"] not in addresses]
    if current is None:
        next_step = (
            "Do not wait again for this news: it is in `wait`. Run herd.py status"
            " when hc works again."
        )
        if bad_record:
            next_step = f"{TELL_BAD_RECORD} {next_step}"
        return outcome(next_step, "none", wait=news, status=None, error=failure), 1
    next_step = run_step(current["workers"], keep_waiting)
    if (
        news["reason"] in ("timeout", "children")
        and not news["children"]
        and not any(w["state"] == "live" for w in current["workers"])
    ):
        news["reason"] = "no_workers"
        next_step = "Do not start another wait: no worker is live and no news is left."
    if news["other"]:
        next_step += (
            " Handle also the news in `wait.other`, which no later wait gives again."
            " If it is from another run, find that run with herd.py runs."
        )
    result = outcome(next_step, "none", wait=news, status=printed(current))
    record_notices(folder, current)
    return result, 0
