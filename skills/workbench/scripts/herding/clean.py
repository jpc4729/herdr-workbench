"""The command clean."""

import os
import re
import stat
from contextlib import ExitStack
from pathlib import Path

from .failure import outcome
from .hc import directory, terminal_lock
from .names import NAME, RUN_NAME, RUN_ROOTS, TEMP_ROOT
from .run_files import ACKED_WORK, FAILED_STARTS, has_ledger, holds, run_folder
from .stop import stop_one
from .terminals import events_snapshot

# Cleanup accepts only Workbench files.
LOG_NAME = re.compile(
    rf"{NAME.pattern}\.(?:"
    r"brief\.md|progress\.md|msg\.[1-9][0-9]*\.md"
    r"|rounds\.json|turns\.json|a[0-9]+\.(?:owns\.json|reviewer\.json|resume|last-stall|silent-start|brief-told|interrupt-ignored"
    r"|r[1-9][0-9]*\.(?:md|unconfirmed)))"
)


def remove_run(root, relative, blocked):
    """Unlink only the known run files, without following links or recursing."""
    with ExitStack() as stack:
        parent = stack.enter_context(directory(root))
        for part in relative.parts[:-1]:
            parent = stack.enter_context(directory(part, parent))
        run = stack.enter_context(directory(relative.name, parent))
        logs = stack.enter_context(directory("logs", run))
        extra = set(os.listdir(run)) - {"logs"}
        names = os.listdir(logs)
        for name in names:
            info = os.stat(name, dir_fd=logs, follow_symlinks=False)
            if not stat.S_ISREG(info.st_mode) or (
                name not in ("run.md", "handled.json", FAILED_STARTS, ACKED_WORK)
                and not LOG_NAME.fullmatch(name)
            ):
                extra.add(f"logs/{name}")
        if extra:
            blocked.append(
                f"unexpected files or links in the run: {', '.join(sorted(extra))}"
            )
        if "run.md" not in names:
            blocked.append("missing logs/run.md ledger")
        if blocked:
            return
        for name in names:
            os.unlink(name, dir_fd=logs)
        os.rmdir("logs", dir_fd=run)
        os.rmdir(relative.name, dir_fd=parent)


@terminal_lock()
def clean(args):
    """Delete a scratch run folder only when no live worker uses it, and
    remove the finished terminals of its runs from hc.

    The snapshot under the lock decides: a terminal that is not finished
    blocks the cleanup, and then nothing is removed. A finished terminal that
    hc does not remove cannot make the run live, so the folder is still
    deleted, and the result gives each terminal with `removed` and the error.
    """
    given = Path(args.run)
    folder = run_folder(args.run, cleaning=True)
    blocked = []
    if given.is_symlink():
        blocked.append(f"the run folder is a symlink: {given}")
    root = given.parent.parent.parent
    if (
        not given.is_absolute()
        or ".." in given.parts
        or root not in RUN_ROOTS
        or folder != root.parent.resolve() / "agents" / given.relative_to(root)
        or not RUN_NAME.fullmatch(given.name)
    ):
        blocked.append(
            f"expected the original scratch herd-<slug> path under {RUN_ROOTS[0]}: {given}"
        )
    if not has_ledger(folder):
        blocked.append("the run must have its own logs/run.md marker")
    # hc ls gives no labels, and its label filter matches only the exact path.
    of_run = [t for t in events_snapshot() if holds(folder, t["labels"].get("herd"))]
    blocked += [
        f"{t['address']} has not confirmed it finished the run"
        for t in of_run
        if t["state"] != "finished"
    ]
    if not blocked:
        remove_run(TEMP_ROOT.resolve(), given.relative_to(root.parent), blocked)
    result = {"run": folder.name, "folder": str(folder), "removed": not blocked}
    if blocked:
        next_step = (
            "Do not delete the folder by hand. Clear each blocker, then run"
            " herd.py clean again."
        )
        return outcome(next_step, "none", **result, terminals=[], blockers=blocked), 1
    # Each one is finished, of any coordinator: its briefs and reports go with the folder.
    terminals = [stop_one(t) for t in of_run]
    next_step = "Report the result of each worker."
    if any(not row["removed"] for row in terminals):
        next_step += (
            " hc did not remove each terminal with `removed: false`. It is"
            " finished, and hc removes it itself in 24 hours: do not run clean again."
        )
    return outcome(next_step, "applied", **result, terminals=terminals), 0
