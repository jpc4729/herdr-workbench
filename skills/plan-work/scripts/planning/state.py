"""What a plan says of the work now, and the next step."""

import time

from .files import all_plans, file_of, read
from .parts import names_of, together
from .plan import USER
from .repo import checkout, git


def age(path):
    minutes = int((time.time() - path.stat().st_mtime) / 60)
    return f"{minutes} min" if minutes < 120 else f"{minutes // 60} h" if minutes < 2880 else f"{minutes // 1440} days"


def parent_of(plan):
    slug, part = plan.parent
    if not slug or not (path := file_of(slug)).exists():
        return None, None
    epic = read(path)
    return epic, epic.parts.get(part)


def state_now(plan):
    lines = []
    branch, base = git("branch", "--show-current") or "none", plan.head.get("Base", "none")
    if (here := checkout()) != plan.head.get("Checkout"):
        lines.append(f"WARNING: this plan is for the checkout {plan.head.get('Checkout')}, and you are in {here}. If the work moved, run `move {plan.slug}`.")
    elif plan.head.get("Branch", "none") not in ("none", branch):
        lines.append(f"WARNING: the plan started on the branch {plan.head.get('Branch')}, and this checkout is on {branch}. If the work moved, run `move {plan.slug}`.")
    if not git("rev-parse", "--git-dir"):
        return [*lines, "Now: this folder is not in Git."]
    changed = [line.split(maxsplit=1)[-1] for line in git("status", "--porcelain").splitlines()]
    names = f": {', '.join(changed[:5])}{', ...' if changed[5:] else ''}" if changed else ""
    commits = git("rev-list", "--count", f"{base}..HEAD") if base != "none" else ""
    since = f"{commits} commits since the start, " if commits else ""
    lines.append(f"Now: branch {branch}, {since}{len(changed)} changed files{names}.")
    return lines


def next_step(plan):
    if not plan.open:
        return ["Next: nothing. This plan is closed."]
    if plan.problems():
        return ["Next: fix the plan file first."]
    related = [other for other in all_plans() if other.parent[0] == plan.slug]
    children = {other.parent[1]: other.slug for other in related if other.open}
    if children:
        return [f"Next: {part} has its own open plan: `show {slug}`." for part, slug in children.items()]
    ended = [other for other in related if other.parent[1] in plan.parts and not plan.parts[other.parent[1]]["done"]]
    if ended:
        return [f"Next: the plan {other.slug} of {other.parent[1]} is closed. If {other.parent[1]} works, save it with `done {plan.slug} {other.parent[1]}`. Else plan what is left." for other in ended]
    asks = names_of(part for part in plan.parts.values() if USER in plan.waits(part))
    ask = [f"Ask the user what {asks} waits for, if you did not yet. With the answer, take `user` out of `After`."] if asks else []
    if ready := plan.ready():
        batch = together(ready)
        extra = f" {names_of(batch)} share no file and can run at the same time." if len(batch) > 1 else ""
        return [f"Next: {names_of(ready)}.{extra}", *ask]
    if ask:
        return ["Next: nothing can start without the user.", *ask]
    if any(not part["done"] for part in plan.parts.values()):
        return ["Next: no part is ready. Fix `After:` in the plan."]
    return [f"Next: each part is done. Prove each line of `Done when` on the whole result, then `close {plan.slug}`. If only the user can prove a line, give them the steps and leave the plan open."]
