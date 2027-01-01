"""What the commands show, list and brief print."""

import re
import sys

from .files import open_plans, sound
from .parts import one_line, result
from .plan import NAMES
from .repo import checkout
from .state import age, next_step, parent_of, state_now

SHOWN = NAMES[:-2]
LOG_LINES = 12


def section(plan, name, title=None):
    text = plan.text(name)
    return [f"## {title or name}", text, ""] if text else []


def show(plan):
    out = [f"# Plan {plan.slug} ({plan.head.get('Status', 'no status')}), last change {age(plan.path)} ago", str(plan.path), *state_now(plan), *next_step(plan)]
    out += [f"FIX THE PLAN: {problem}" for problem in plan.problems()] + [""]
    epic, milestone = parent_of(plan)
    if epic:
        out += [f"# Epic {epic.slug}"]
        for name in SHOWN:
            out += section(epic, name)
        out += ["## Milestones", *(line for part in epic.parts.values() for line in [one_line(part, epic), *result(part)]), "", *notes(epic, " (epic)")]
        out += [f"# This plan is for {milestone['id']}", *milestone["lines"][1:], ""] if milestone else []
    for name in SHOWN:
        out += section(plan, name)
    out += ["## Parts", *plan.preface]
    ready = plan.ready()
    for part in plan.parts.values():
        # A finished part gives its result, a ready one its whole text and a waiting one its title.
        out += [one_line(part, plan)]
        out += result(part) if part["done"] else part["lines"][1:] if part in ready else []
    return "\n".join([*out, "", *notes(plan)])


def notes(plan, more=""):
    text = plan.text("Log")
    if not text:
        return []
    entries = re.split(r"\n(?=- )", text)
    older = f", {len(entries) - LOG_LINES} older ones are in {plan.path}" if len(entries) > LOG_LINES else ""
    return [f"## Log{more}{older}", *entries[-LOG_LINES:], ""]


def listing(plans):
    lines = []
    for plan in plans:
        done = sum(part["done"] for part in plan.parts.values())
        where = "here" if plan.head["Checkout"] == checkout() else plan.head["Checkout"]
        epic = f", {plan.head['Parent']}" if plan.parent[0] else ""
        lines.append(f"- {plan.slug}: {done} of {len(plan.parts)} parts done, last change {age(plan.path)} ago, {where} ({plan.head.get('Branch')}{epic})")
    return lines


def show_here():
    plans = open_plans()
    here = [plan for plan in plans if plan.head["Checkout"] == checkout()]
    parents = {plan.parent[0] for plan in here}
    here = [plan for plan in here if plan.slug not in parents]
    if len(here) == 1:
        others = [plan for plan in plans if plan is not here[0] and plan.slug != here[0].parent[0]]
        return "\n".join([show(here[0]), *(["", "Other open plans of this repo:", *listing(others)] if others else [])])
    if not plans:
        return "No open plan in this repo."
    return "\n".join(["Open plans. If one is the work at hand, run `show SLUG`. If none is, leave them. Ask only if the user wants to go on and it is not clear with which.", *listing(plans)])


def brief(plan, name):
    part = sound(plan).parts.get(name) or sys.exit(f"{plan.slug} has no part {name}.")
    if (state := state_now(plan))[0].startswith("WARNING"):
        sys.exit(state[0])
    if part["done"] or plan.waits(part):
        sys.exit(f"{name} is not ready: {one_line(part, plan)[2:]}")
    epic, _ = parent_of(plan)
    out = [f"# Your part: {name} of the plan {plan.slug}", f"Checkout: {plan.head.get('Checkout')}, branch {plan.head.get('Branch')}", "", *part["lines"], ""]
    for source in filter(None, (epic, plan)):
        for title in ("Request", "Questions", "Rules", "How to try it"):
            out += section(source, title, f"{title} (epic)" if source is epic else None)
        out += ["## Done before", *(line for other in epic.parts.values() if other["done"] for line in [one_line(other, epic), *result(other)]), ""] if source is epic else []
        out += notes(source, " (epic)" if source is epic else "")
    before = [plan.parts[other] for other in plan.after(part) if other in plan.parts]
    for other in before:
        out += [f"## {other['id']} is done: {other['title']}", *other["lines"][1:], ""]
    return "\n".join([*out, "Do only this part, and change only its files. The rest of the request is for other owners.",
                      "Commit nothing. If the part needs an approval, stop there and report it.",
                      "Do not edit the plan. Report what you changed, the check with its result, and what the plan got wrong."])
