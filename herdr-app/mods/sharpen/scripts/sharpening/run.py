"""One run: it takes the request of the mod, goes on when the window closes, and leaves its result in the history."""

import fcntl
import os
import signal
import time

from workbench.tools import NAMES

from .call import call
from .failure import Failure
from .history import earlier, prune, read, remove, save
from .reply import split, titled
from .request import check, kept

LIMIT = 9 * 60


def run(path):
    lock(path)
    entry = read(path)
    if not entry or entry["state"] != "queued":
        path.with_suffix(".lock").unlink(missing_ok=True)
        raise Failure("There is no new request with this ID.")
    draft = entry.get("draft")
    if draft is not None:
        from .draft import take

        try:
            entry["prompt"] = take(draft)
        except BaseException:
            remove(path)  # there is no prompt to keep
            raise
    entry = {**kept(entry), "typed": draft is not None}
    save(path, {**entry, "state": "running"})
    prune()
    # The run must outlive the panel, the app and the time limit of a mod's command. The child keeps the lock.
    if os.fork():
        return
    os.setsid()
    null = os.open(os.devnull, os.O_RDWR)
    for fd in range(3):
        os.dup2(null, fd)
    for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(number, interrupted)
    try:
        save(path, {**entry, **outcome(path, entry, draft)})
    finally:
        for suffix in (".stop", ".lock"):
            path.with_suffix(suffix).unlink(missing_ok=True)
        os._exit(0)


def lock(path):
    """This process and its child hold it until they end, so nothing closes the file."""
    fd = os.open(path.with_suffix(".lock"), os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    for _ in range(20):
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return
        except BlockingIOError:
            time.sleep(0.05)  # A list looks at the lock for a moment.
    raise Failure("This prompt already runs.")


def interrupted(_signal, _frame):
    raise Failure("The run was interrupted.")


def outcome(path, entry, draft):
    """How the run ended. The panel must show each end of it."""
    try:
        check(entry)
        turns, typed = earlier(path, entry["thread"])
        done = {"state": "done", **sharpen(entry, path.with_suffix(".stop"), entry["typed"] or typed, turns)}
        if draft is not None:
            from .draft import place

            save(path, {**entry, **done, "state": "running"})  # A crash from here on keeps the result.
            done["kept"] = place(draft, entry["prompt"], done["result"].strip())
        return done
    except Failure as failure:
        return {"state": "failed", "error": str(failure), "stopped": path.with_suffix(".stop").exists()}
    except Exception as error:  # noqa: BLE001
        return {"state": "failed", "error": f"Sharpen failed: {type(error).__name__}"}


def sharpen(entry, stop, draft, turns):
    from .rules import rules

    transcript = repo = None
    unread = ""
    if entry["session"]:
        from .session import context

        transcript = context(entry["session"]["profile"], entry["session"]["id"])
    elif entry["repo"]:
        from .repository import read_repo

        try:
            repo = read_repo(entry["repo"])
        except Failure as failure:
            if not turns:  # A thread outlives its worktree, and its turns already have what the repo gave.
                raise
            unread = f"{failure} This version is from the thread alone."
    text = rules(transcript, repo, draft, turns) + entry["prompt"].strip() + "\n"
    until = time.monotonic() + LIMIT

    def stopped():
        if stop.exists():
            return "You stopped this run."
        return f"The run took more than {round(LIMIT / 60)} minutes." if time.monotonic() > until else ""

    reply, title = titled(call(entry["tool"], text, stopped, entry["model"], entry["effort"], private=transcript is not None))
    result, note = split(reply)
    if not result.strip():
        raise Failure(f"{NAMES[entry['tool']]} gave no result.")
    return {"result": result, "note": "\n".join(filter(None, (note, unread))), "title": title}
