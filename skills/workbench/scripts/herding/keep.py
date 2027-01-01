"""The command keep."""

from .failure import fail, outcome
from .hc import deliver, terminal_lock
from .run_files import run_folder
from .terminals import released, snapshot, task_name


@terminal_lock()
def keep_worker(args):
    """Give a live worker to the user: stop refuses it, and it frees its slot."""
    folder = run_folder(args.run)
    live = [
        t
        for t in snapshot(folder)
        if task_name(t) == args.name and t.get("state") == "live"
    ]
    if not live:
        fail(f"not a live worker of run {folder}: {args.name}")
    address = live[0]["address"]
    next_step = (
        f"Tell the user that {args.name} in terminal {address} is theirs. Do not"
        " send to it or stop it. It takes no slot now."
    )
    effects = "none"
    if not released(live[0]):
        deliver("label", ["--json", address, "keep=1"], lambda: None)
        effects = "applied"
    return outcome(next_step, effects, name=args.name, terminal=address), 0
