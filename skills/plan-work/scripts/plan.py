"""Plans that outlast a compaction, a session and a tool.

python3 -I plan.py show [SLUG]                     the open plan of this checkout, and what to do next
python3 -I plan.py list                            each open plan of this repo
python3 -I plan.py new SLUG [--parent EPIC:M1] < body.md   save a new plan
python3 -I plan.py brief SLUG PART                 all that the owner of one part needs
python3 -I plan.py done SLUG PART < result.txt     close a part, with what proved it
python3 -I plan.py note SLUG < note.txt            keep a decision, a failed approach or a surprise
python3 -I plan.py move SLUG                       use the plan in this checkout and on this branch
python3 -I plan.py close SLUG                      end the plan. With open parts, give the reason on stdin

Run it in the checkout. Give text only on stdin, with <<'EOF', or the shell runs its backticks.
A plan is state/plans/<owner>/<repo>/SLUG.md in this Workbench installation, one folder for all
accounts and all worktrees of a repo.
It is plain Markdown: edit its text and its open parts in the file.

THE BODY. Indent a line of the user's text that looks like one of these headings.

## Request
The user's exact words, and each later change.

## Done when
- A result that the user can see, with the check that can fail.

## Approvals
The user's exact words with the date, or None. (optional, like the next three)

## Questions
What only the user can decide, your pick, and the parts that wait for the answer.

## Rules
What must stay the same, what is out of scope, and each decision with its reason.

## How to try it
The exact steps to start the program with test data and to use the changed path.

## Parts
- [ ] P1: The thinnest path that works end to end
  Files: src/a.ts, tests/
  After: none
  Check: `npm test a` passes and the page shows the total
  Any other line that the owner needs.
- [ ] P2: The next result
  Files: src/b.ts
  After: P1
  Check: ...

`Files` is one line of paths in the checkout, with commas and no other words.
`After` names the parts that must be done first. Add `user` for a part that waits for the user, such
as `After: P1, user`, and take it out when the answer is there. Parts that share no file can run at
the same time.
In an epic, the parts are milestones, M1 and so on, with no `Files`. Each gets its own plan with
--parent. Its request is one line, because `show` and `brief` also give the epic's.
"""

import contextlib
import fcntl
import functools
import hashlib
import os
import re
import select
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
PLANS = ROOT / "state/plans"
NAMES = ("Request", "Done when", "Approvals", "Questions", "Rules", "How to try it", "Parts", "Log")
SHOWN = NAMES[:-2]
NEEDED = ("Request", "Done when", "Parts")
PART = re.compile(r"- \[([ x])\] ([A-Z]\d+): (.+)")
FIELD = re.compile(r"\s*(Files|After|Check):\s*(.*)")
# A line that means to be a part. In the text of a part, only one with a name counts.
LIKE_PART = re.compile(r"(?:[-*+]|\d+[.)]|#+) *(?:\[|[A-Z]\d+[a-z]?(?::| -))")
LIKE_PART_INSIDE = re.compile(r"\s+(?:[-*+]|\d+[.)]|#+) *(?:\[.?\] *)?[A-Z]\d+[a-z]?(?::| -)")
USER = "the user"
LOG_LINES = 12


@functools.cache
def git(*args):
    path = os.pathsep.join(part for part in os.get_exec_path() if os.path.isabs(part))
    env = {"PATH": path or os.defpath, "HOME": os.environ["HOME"], "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
    # A partial clone must not ask its remote for a commit that it does not have. Only `status` can need an object.
    if args[0] != "status":
        env["GIT_NO_LAZY_FETCH"] = "1"
    done = sp.run(["git", *args], env=env, stdout=sp.PIPE, stderr=sp.DEVNULL, encoding="utf-8", errors="replace", check=False)
    return done.stdout.strip() if done.returncode == 0 else ""


def checkout():
    return git("rev-parse", "--show-toplevel") or os.getcwd()


def checkouts():
    """This checkout and the other worktrees of its repo. The main one comes first."""
    lines = git("worktree", "list", "--porcelain").splitlines()
    return [line.removeprefix("worktree ") for line in lines if line.startswith("worktree ")] or [checkout()]


def local_folder():
    """The folder of a repo with no remote, with a name that only its worktrees share."""
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir") or os.getcwd())
    name = (common.parent if common.name == ".git" else common).name.removeprefix(".") or "root"
    return PLANS / "local" / f"{name}-{hashlib.sha256(os.fsencode(common)).hexdigest()[:8]}"


def folder():
    """<owner>/<repo> of `origin`, else the local folder."""
    url = git("config", "--get", "remote.origin.url").rstrip("/").removesuffix(".git")
    names = re.split(r"[/:]", url)[-2:]
    local = len(names) < 2 or any(name in ("", ".", "..") for name in names)
    path = local_folder() if local else PLANS / names[0] / names[1]
    if any(part.is_symlink() for part in (ROOT / "state", PLANS, path.parent, path)):
        sys.exit("The folder of the plans must not be a link.")
    return path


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


class Plan:
    def __init__(self, path, text):
        self.path, self.slug, self.source = path, path.stem, text
        self.head, self.sections, self.repeated = {}, {}, []
        self.parts, self.twice, self.preface = {}, [], []
        self.read_parts(self.read_sections(text))

    def read_sections(self, text):
        """Collect the header and sections and return the first line of Parts."""
        name, first = None, 0
        for at, line in enumerate(text.split("\n")):
            title = line.removeprefix("## ").strip() if line.startswith("## ") else None
            if title in NAMES and title not in self.sections:
                name = title
                if name == "Parts":
                    first = at + 1
                self.sections[name] = []
            elif name:
                if title in NAMES:
                    self.repeated.append(title)
                self.sections[name].append(line)
            elif match := re.match(r"(Status|Parent|Checkout|Branch|Base): (.*)", line):
                # The first one is the header of the file.
                self.head.setdefault(match[1], match[2].strip())
        return first

    def read_parts(self, first):
        part = None
        for at, line in enumerate(self.sections.get("Parts", []), first):
            if match := PART.match(line):
                part = {"id": match[2], "done": match[1] == "x", "title": match[3].strip(), "at": at, "lines": [line], "fields": {}}
                if match[2] in self.parts:
                    self.twice.append(match[2])
                self.parts[match[2]] = part
            elif part and line.strip():
                part["lines"].append(line)
                # A result can name fields too, and it comes last.
                if line.strip().startswith("Result:"):
                    part["fields"]["Result"] = "yes"
                elif "Result" not in part["fields"] and (match := FIELD.match(line)):
                    part["fields"].setdefault(match[1], match[2].strip())
            elif line.strip():
                self.preface.append(line)

    @property
    def open(self):
        return self.head.get("Status") == "open"

    @property
    def parent(self):
        """The epic and the milestone, or two empty strings."""
        slug, _, part = self.head.get("Parent", "").partition(":")
        return (slug, part) if part else ("", "")

    def text(self, name):
        return "\n".join(self.sections.get(name, [])).strip()

    def after(self, part):
        return re.findall(r"\b[A-Z]\d+\b", part["fields"].get("After", ""))

    def waits(self, part):
        left = [name for name in self.after(part) if name in self.parts and not self.parts[name]["done"]]
        return left + ([USER] if re.search(r"\buser\b", part["fields"].get("After", "")) and not part["done"] else [])

    def ready(self):
        return [part for part in self.parts.values() if not part["done"] and not self.waits(part)]

    def not_parts(self):
        found, result = [], False
        for line in self.sections.get("Parts", []):
            if PART.match(line):
                result = False
            elif LIKE_PART.match(line) or (not result and LIKE_PART_INSIDE.match(line)):
                found.append(line)
            elif line.strip().startswith("Result:"):
                result = True
        return found

    def problems(self):
        found = [f"The section `## {name}` is missing or empty." for name in NEEDED if not self.text(name)]
        found += [f"The heading `## {name}` is there twice. Indent it if it is the user's text." for name in self.repeated]
        found += [f"{name} is there twice." for name in self.twice]
        found += [f"This line is not a part, use `- [ ] P1: title`: {line.strip()}" for line in self.not_parts()]
        found += [f"This part is not under `## Parts`: {line}" for name, lines in self.sections.items() if name not in ("Request", "Parts")
                  for line in lines if PART.match(line)]
        for part in self.parts.values():
            words = re.split(r"[,\s]+", part["fields"].get("After", "none").strip())
            if odd := [word for word in words if not re.fullmatch(r"[A-Z]\d+|user|none|and", word)]:
                found.append(f"{part['id']}: `After` holds only part names, `user` or `none`, not {' '.join(odd)!r}.")
            for name in part["fields"].get("Files", "none").split(","):
                bare = name.strip()
                if not bare or (" " in bare and not re.fullmatch(r"`[^`]+`", bare)) or bare.strip("`").startswith(("/", "~", "..")):
                    found.append(f"{part['id']}: `Files` is one line of paths in the checkout with commas, not {bare!r}.")
            if not part["fields"].get("Check"):
                found.append(f"{part['id']} has no `Check:`.")
            found += [f"{part['id']} waits for {name}, which does not exist." for name in self.after(part) if name not in self.parts]
        if self.text("Parts") and not self.parts:
            found.append("No part has the form `- [ ] P1: title`.")
        # Each round takes away the parts whose needs are met. A circle is what stays.
        left = {name: set(self.after(part)) for name, part in self.parts.items()}
        while free := [name for name, needs in left.items() if needs.isdisjoint(left)]:
            for name in free:
                del left[name]
        if left:
            found.append(f"These parts wait for each other: {', '.join(left)}.")
        return found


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
    if not (ROOT / "herdr-app").is_dir():
        sys.exit("Not saved: run plan.py from the skills of a Workbench installation.")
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


def places(part):
    """The folders and files of a part, with a pattern cut to its folder."""
    names = [name.strip(" `") for name in part["fields"].get("Files", "").split(",")]
    # `[` is part of a real folder name in some web frameworks.
    return [Path(re.split(r"[*?{]", name)[0].rpartition("/")[0] if re.search(r"[*?{]", name) else name) for name in names if name]


def share(one, two):
    a, b = places(one), places(two)
    # A part that names no file can change any file.
    return not a or not b or any(x == y or x in y.parents or y in x.parents for x in a for y in b)


def together(parts):
    chosen = []
    for part in parts:
        if not any(share(part, other) for other in chosen):
            chosen.append(part)
    return chosen


def names_of(parts):
    return ", ".join(part["id"] for part in parts)


def age(path):
    minutes = int((time.time() - path.stat().st_mtime) / 60)
    return f"{minutes} min" if minutes < 120 else f"{minutes // 60} h" if minutes < 2880 else f"{minutes // 1440} days"


def one_line(part, plan):
    waits = plan.waits(part)
    state = "done" if part["done"] else f"waits for {', '.join(waits)}" if waits else "ready"
    return f"- {part['id']} ({state}): {part['title']}"


def section(plan, name, title=None):
    text = plan.text(name)
    return [f"## {title or name}", text, ""] if text else []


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


def result(part):
    lines = part["lines"]
    start = next((i for i, line in enumerate(lines) if line.strip().startswith("Result:")), len(lines))
    return lines[start:] if part["done"] else []


def notes(plan, more=""):
    text = plan.text("Log")
    if not text:
        return []
    entries = re.split(r"\n(?=- )", text)
    older = f", {len(entries) - LOG_LINES} older ones are in {plan.path}" if len(entries) > LOG_LINES else ""
    return [f"## Log{more}{older}", *entries[-LOG_LINES:], ""]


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
        write(path, text)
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
        write(path, text)
    print("\n".join([f"{name} is done.", *next_step(Plan(path, text))]))


def note(slug):
    path = file_of(slug)
    entry = stdin("the note")
    with locked(path):
        write(path, append_log(read(path), entry))
    print("Kept.")


def move(slug):
    path = file_of(slug)
    with locked(path):
        text = read(path).source
        for key, value in (("Checkout", checkout()), ("Branch", git("branch", "--show-current") or "none")):
            text = re.sub(rf"^{key}: .*$", lambda _, line=f"{key}: {value}": line, text, count=1, flags=re.MULTILINE)
        write(path, text)
    print("\n".join([f"Moved {slug} here.", *state_now(read(path))]))


def close(slug):
    path = file_of(slug)
    left = [part for part in sound(read(path)).parts.values() if not part["done"]]
    reason = stdin(f"the reason why {names_of(left)} did not finish") if left else ""
    if children := [plan.slug for plan in open_plans() if plan.parent[0] == slug]:
        sys.exit(f"Not closed: {', '.join(children)} is an open plan of this epic.")
    with locked(path):
        text = path.read_text(encoding="utf-8")
        text = re.sub(r"^Status: .*$", "Status: closed", text, count=1, flags=re.MULTILINE)
        entry = f"Closed with {names_of(left)} open: {reason}" if left else "Closed."
        write(path, append_log(Plan(path, text), entry))
    epic, part = read(path).parent
    print(f"Closed {slug}." + (f" Next: `done {epic} {part}`, then plan the next milestone with what you learned." if epic else ""))


def main(args):
    # Every folder and file of the plans is private, whatever the umask of the terminal.
    os.umask(0o077)
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    if {"--help", "-h"} & set(args):
        print(__doc__)
        return
    # The installer accepts Python 3.9, which has no match statement.
    command, rest = (args[0], args[1:]) if args else ("", [])
    if args == ["show"]:
        print(show_here())
    elif command == "show" and len(rest) == 1:
        print(show(read(file_of(*rest))))
    elif args == ["list"]:
        print("\n".join(listing(open_plans())) or "No open plan in this repo.")
    elif command == "new" and (len(rest) == 1 or len(rest) == 3 and rest[1] == "--parent"):
        create(rest[0], rest[2] if len(rest) == 3 else "")
    elif command == "brief" and len(rest) == 2:
        print(brief(read(file_of(rest[0])), rest[1]))
    elif command == "done" and len(rest) == 2:
        finish_part(*rest)
    elif command == "note" and len(rest) == 1:
        note(*rest)
    elif command == "move" and len(rest) == 1:
        move(*rest)
    elif command == "close" and len(rest) == 1:
        close(*rest)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
