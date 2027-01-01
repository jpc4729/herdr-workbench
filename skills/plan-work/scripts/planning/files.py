"""The plan files of this repo."""

import contextlib
import fcntl
import functools
import os
import re
import sys
import tempfile

from .plan import Plan
from .repo import PLANS, checkout, checkouts, folder, git


def file_of(slug):
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,60}", slug):
        sys.exit(f"Bad plan name {slug!r}: use lowercase letters, digits and '-'.")
    path = folder() / f"{slug}.md"
    return path if os.path.lexists(path) else next((old for old in older_files() if old.stem == slug), path)


@functools.cache
def older_files():
    """The plans that this repo saved before it had this remote."""
    # Git gives a submodule by its Git folder, not by its checkout.
    places, here = {checkout(), *checkouts()}, folder()
    return [path for path in sorted(PLANS.glob("*/*/*.md")) if path.parent != here
            and not any(part.is_symlink() for part in (path, path.parent, path.parent.parent))
            and started_here(head_of(path), places)]


def started_here(head, places):
    """Another repo can take the path of an old checkout, but it does not have the first commit of the plan."""
    if head.get("Checkout") not in places:
        return False
    base = head.get("Base", "none")
    return base == "none" or bool(re.fullmatch(r"[0-9a-f]{40,64}", base) and git("rev-parse", "--verify", "--quiet", f"{base}^{{commit}}"))


def head_of(path):
    try:
        return Plan(path, path.read_text(encoding="utf-8")).head
    except (OSError, UnicodeDecodeError):
        return {}


def read(path):
    if path.is_symlink():
        sys.exit("The plan must not be a link.")
    try:
        plan = Plan(path, path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        sys.exit(f"No plan {path.stem} in {path.parent}. `list` gives the open ones.")
    return plan if "Checkout" in plan.head else sys.exit(f"{path} has an older format. Read the file: this script leaves it alone.")


def sound(plan):
    """Stop before a step that a closed or broken plan would get wrong."""
    if not plan.open:
        sys.exit(f"{plan.slug} is closed. To go on, set `Status: open` in {plan.path}.")
    if problems := plan.problems():
        sys.exit("\n".join([f"Fix {plan.path} first:", *problems]))
    return plan


def open_plans():
    return [plan for plan in all_plans() if plan.open]


def all_plans():
    plans = []
    for path in [*sorted(folder().glob("*.md")), *older_files()]:
        if path.is_symlink():
            continue
        with contextlib.suppress(OSError, UnicodeDecodeError):
            plan = Plan(path, path.read_text(encoding="utf-8"))
            # Older plans have no such header. Leave them alone.
            if "Checkout" in plan.head:
                plans.append(plan)
    return plans


def write(path, text):
    # Another session must never read half a plan.
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, prefix=".", delete=False) as file:
        file.write(text)
    os.replace(file.name, path)


@contextlib.contextmanager
def locked(path):
    """Hold the lock in the plan's own folder, which clones with different remotes can share."""
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        lock = os.open(path.parent / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    except OSError as error:
        sys.exit(f"Not saved: cannot open the lock file of the plans: {error.strerror}.")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield
    finally:
        os.close(lock)
