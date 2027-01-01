"""What the scans found, by day, project and model. Each fact counts for the session that made it, not for a copy in a fork."""

from collections import Counter, defaultdict

from .days import days_between
from .facts import keep_final
from .families import MAIN, shared_work

TOKENS = ("requests", "input", "cache_read", "cache_write", "output")
WORK = ("turns", "calls", "failed", "interruptions", "compactions", "corrections")
FACTS = {"prompt": "turns", "call": "calls", "failed": "failed", "interruption": "interruptions", "compaction": "compactions"}


class Totals:
    """Each total is a number, except that sessions are sets until cells() gives the saved form."""

    def __init__(self, homes, projects):
        """`homes` has the account of each folder of a tool."""
        self.homes, self.projects = homes, projects
        self.usage = defaultdict(lambda: [0] * len(TOKENS))
        self.work = defaultdict(lambda: [0] * len(WORK))
        self.active = defaultdict(set)
        self.sessions = {}

    def add_claude(self, scans):
        """`scans` has each job with its result."""
        scans = [(job, found) for job, found in scans if found["first"]]
        scans.sort(key=lambda pair: (not pair[0].main, pair[1]["forked"], pair[1]["first"], pair[0].files[0].path))
        final = {}
        for _, found in scans:
            for key, request in found["requests"].items():
                keep_final(final, key, request)
        counted = set()
        for job, found in scans:
            own = job.main and not found["worker"]
            session = "claude", job.files[0].path.rpartition("/")[2][:-len(".jsonl")]
            project = self.projects.name(found["cwd"])
            if own:
                self.open(session, job.files, project, found["title"], found["last"])
                for day in found["days"]:
                    self.seen(session, project, day)
            for fact, (day, model) in found["facts"].items():
                if fact in counted:
                    continue
                counted.add(fact)
                kind, key = fact
                if kind == "request":
                    effort, _ = found["requests"][key]
                    self.request(day, session, project, model, effort, own, final[key][-1])
                else:
                    self.fact(kind, day, session, project, model, own)
                    if own and kind == "prompt" and found["prompts"][key]:
                        self.count("corrections", day, session, project, model, own)

    def add_codex(self, scans):
        roles, requests, facts = shared_work([found for _, found in scans if found])
        files, folders, last, final = defaultdict(list), {}, {}, {}
        for job, found in scans:
            if found:
                thread = found["thread"]
                files[thread] += job.files
                folders[thread] = folders.get(thread) or found["cwd"]
                last[thread] = max(last.get(thread, ""), found["last"] or "")
                for key, request in found["requests"].items():
                    keep_final(final, key, request)
        for (thread, (kind, key)), (day, model) in facts.items():
            own = roles.get(thread, MAIN) == MAIN
            session = "codex", thread
            project = self.projects.name(folders[thread])
            if own:
                if session not in self.sessions:
                    self.open(session, files[thread], project, None, last[thread])
                self.seen(session, project, day)
            if kind == "request":
                model, effort, _ = requests[thread, key]
                self.request(day, session, project, model, effort, own, final[key][-1])
            else:
                self.fact(kind, day, session, project, model, own)

    def open(self, session, files, project, title, last):
        # The newest file owns the link, but any copy can supply the title or counts.
        path = max(files, key=lambda file: file.changed).path
        self.sessions[session] = {
            "path": path, "profile": self.account(path), "project": project, "title": title, "last": last or "", "days": {},
            "sources": sorted({self.account(file.path) for file in files}),
        }

    def account(self, path):
        return next(name for home, name in self.homes.items() if path.startswith(f"{home}/"))

    def seen(self, session, project, day, model=""):
        """A session was active on a day, with a model or, for an empty one, at all."""
        self.active[session, project, model].add(day)

    def request(self, day, session, project, model, effort, own, tokens):
        cell = self.usage[day, session[0], project, model, effort, "you" if own else "subagent"]
        for index, number in enumerate((1, *tokens)):
            cell[index] += number
        if own:
            self.seen(session, project, day, model)

    def fact(self, kind, day, session, project, model, own):
        """Prompts and stops count only in your own sessions."""
        if own or kind in ("call", "failed"):
            self.count(FACTS[kind], day, session, project, model, own)

    def count(self, field, day, session, project, model, own):
        """Only your own sessions have counts by session."""
        index = WORK.index(field)
        self.work[day, session[0], project, model or "unknown"][index] += 1
        if own:
            self.sessions[session]["days"].setdefault(day, [0] * len(WORK))[index] += 1

    def cells(self, start):
        """The saved form of each day from start. A session keeps the number of days since it was
        last active, 0 for the first time, so that a period can count it once."""
        days = defaultdict(lambda: {"usage": [], "work": [], "sessions": [], "features": []})
        for kind, cells in (("usage", self.usage), ("work", self.work)):
            for (day, *key), numbers in cells.items():
                if day >= start:
                    days[day][kind].append([*key, *numbers])
        gaps = Counter()
        for ((tool, _), project, model), active in self.active.items():
            before = None
            for day in sorted(active):
                gaps[day, tool, project, model, days_between(before, day) if before else 0] += 1
                before = day
        for (day, *key), count in gaps.items():
            if day >= start:
                days[day]["sessions"].append([*key, count])
        return days
