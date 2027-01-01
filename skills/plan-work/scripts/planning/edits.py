"""The commands that change a plan."""

import os
import re
import select
import sys
import time

from workbench.records import save

from .files import file_of, locked, open_plans, read, sound
from .parts import names_of, one_line
from .plan import PART, Plan
from .repo import checkout, git
from .state import next_step, state_now


def stdin(what):
    # An open stdin with no text would wait without end.
    text = "" if sys.stdin.isatty() or not select.select([sys.stdin], [], [], 3)[0] else sys.stdin.read().strip()
    return text or sys.exit(f"Give {what} on stdin.")


def indent(text):
    return "\n  ".join(line for line in text.splitlines() if line.strip())


def append_log(plan, entry):
    text = plan.source
    if "Log" not in plan.sections:
        text = text.rstrip("\n") + "\n\n## Log\n\n"
    lines = text.rstrip("\n").split("\n")
    start = next(i for i, line in enumerate(lines) if line.startswith("## ") and line[3:].strip() == "Log")
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    while not lines[end - 1].strip() and end - 1 > start + 1:
        end -= 1
    return "\n".join([*lines[:end], f"- {time.strftime('%Y-%m-%d %H:%M')} {indent(entry)}", *lines[end:], ""])


def create(slug, parent):
    path = file_of(slug)
    body = stdin("the body (see --help)")
    if not body.startswith("## Request"):
        sys.exit("Not saved: the body starts with `## Request`.")
    epic, _, milestone = parent.partition(":")
    head = {"Status": "open", "Parent": parent or "none", "Checkout": checkout(),
            "Branch": git("branch", "--show-current") or "none", "Base": git("rev-parse", "HEAD") or "none"}
    text = "\n".join([f"# Plan: {slug}", "", *(f"{key}: {value}" for key, value in head.items()), "", body, ""])
    with locked(path):
        if os.path.lexists(path):
            sys.exit(f"Not saved: {path} exists. Take another name, or edit that file.")
        if parent:
            whole = read(file_of(epic))
            part = whole.parts.get(milestone) or sys.exit(f"Not saved: give --parent as EPIC:PART, with a part of the epic. {parent!r} is not one.")
            if not whole.open or part["done"] or whole.waits(part):
                sys.exit(f"Not saved: {one_line(part, whole)[2:]}, and the epic is {whole.head.get('Status')}.")
            if other := next((other.slug for other in open_plans() if other.head.get("Parent") == parent), None):
                sys.exit(f"Not saved: {milestone} has the open plan {other}.")
        plan = Plan(path, text)
        if problems := plan.problems():
            sys.exit("Not saved:\n" + "\n".join(problems))
        save(path, text)
    print("\n".join([f"Saved {path}", *next_step(plan)]))


def finish_part(slug, name):
    path = file_of(slug)
    proof = stdin("the result: what changed, and the check with what it showed")
    with locked(path):
        plan = sound(read(path))
        part = plan.parts.get(name) or sys.exit(f"{slug} has no part {name}.")
        if part["done"] or plan.waits(part):
            sys.exit(f"Not saved: {one_line(part, plan)[2:]}")
        lines = plan.source.split("\n")
        start = part["at"]
        end = next((i for i in range(start + 1, len(lines)) if PART.match(lines[i]) or lines[i].startswith("## ")), len(lines))
        while not lines[end - 1].strip():
            end -= 1
        new = [lines[start].replace("- [ ]", "- [x]", 1), *lines[start + 1:end], f"  Result: {indent(proof)}"]
        text = "\n".join([*lines[:start], *new, *lines[end:]])
        save(path, text)
    print("\n".join([f"{name} is done.", *next_step(Plan(path, text))]))


def note(slug):
    path = file_of(slug)
    entry = stdin("the note")
    with locked(path):
        save(path, append_log(read(path), entry))
    print("Kept.")


def move(slug):
    path = file_of(slug)
    with locked(path):
        text = read(path).source
        for key, value in (("Checkout", checkout()), ("Branch", git("branch", "--show-current") or "none")):
            text = re.sub(rf"^{key}: .*$", lambda _, line=f"{key}: {value}": line, text, count=1, flags=re.MULTILINE)
        save(path, text)
    print("\n".join([f"Moved {slug} here.", *state_now(read(path))]))


def close(slug):
    path = file_of(slug)
    before = sound(read(path))
    left = [part for part in before.parts.values() if not part["done"]]
    reason = stdin(f"the reason why {names_of(left)} did not finish") if left else ""
    with locked(path):
        if children := [plan.slug for plan in open_plans() if plan.parent[0] == slug]:
            sys.exit(f"Not closed: {', '.join(children)} is an open plan of this epic.")
        text = path.read_text(encoding="utf-8")
        if text != before.source:
            sys.exit("Not closed: the plan changed meanwhile. Read it again first.")
        text = re.sub(r"^Status: .*$", "Status: closed", text, count=1, flags=re.MULTILINE)
        entry = f"Closed with {names_of(left)} open: {reason}" if left else "Closed."
        save(path, append_log(Plan(path, text), entry))
    epic, part = read(path).parent
    print(f"Closed {slug}." + (f" Next: `done {epic} {part}`, then plan the next milestone with what you learned." if epic else ""))
