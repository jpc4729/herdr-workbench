"""Keep private daily usage totals of Claude Code and Codex in Workbench.

Usage: workbench-insights.py refresh
       workbench-insights.py report [--days N | --from DAY --to DAY] [--project NAME] [--tool claude|codex]

An error prints one plain line on stderr and exits 1.

refresh reads all history on the first run, after a change in ready accounts or with no cache.
Other runs start at the day before the last one. It prints {"through": DAY, "unread": COUNT}.

report shows saved totals and session details for ready accounts. The period is N days up to today
(default 7), or DAY to DAY, both included. A DAY is a date, YYYY-MM-DD,
in the time zone of the first refresh.

  {"version": 1,
   "refreshed": seconds since 1970 of the last refresh, or null before the first one,
   "unread": transcripts that could not be read,
   "first_day": the oldest day with totals, or null,
   "period": {"from": DAY, "to": DAY, "days": N},
   "previous": {"from": DAY, "to": DAY, "days": N},   the equal period just before
   "filter": {"project": NAME or null, "tool": TOOL or null},
   "projects": [NAME, ...],   all projects in both periods for a filter menu, most tokens first
   "folders": {NAME: [folder, ...], ...},   the known folders of each of those projects
   "total": NUMBERS, "previous_total": NUMBERS,
   "days": [{"day": DAY, NUMBERS...}, ...],   every day of the period, oldest first
   "by": {"tool": ROWS, "project": ROWS, "model": ROWS, "effort": ROWS, "role": ROWS},
   "sessions": [SESSION, ...]}   worth a look, at most 20, the strongest first

  ROWS is [{"name": NAME, NUMBERS..., "previous": NUMBERS}, ...], most tokens first. It also has the
  names that only the previous period has. A role is "you" (your own sessions) or "subagent", which
  includes Workbench workers.

  NUMBERS has these keys, each a whole number, with 0 for none:
    requests, input, cache_read, cache_write, output   Requests to a model and their tokens. The four
                     token parts do not overlap: their sum is the total, and all input is the first three.
    calls, failed    Tool calls of all roles, and those that ended in an error or that a permission
                     rule blocked. A call that you rejected or stopped did not fail.
    sessions, turns, interruptions, compactions   Of your own sessions only. A turn is one prompt
                     from you. A session over several days counts once in a period, and once in each
                     day of "days", so do not add up "days". Likewise for "model" rows.
    corrections      Turns that correct Claude. Claude only, 0 for Codex.
    features, fixed  "feat" commits in the repos of your Claude sessions, by any author, and those
                     with a "fix" commit in the same repo within 48 hours. Claude only.
  Rows of "model" and their "previous" do not have features and fixed. Those of "effort" and "role" have
  only requests and the four token parts.

  SESSION is {"tool": TOOL, "profile": the managed account ID such as "claude-default", "id": the
    exact session ID, "project": NAME, "title": the name of a Claude session or null, "last": UTC time
    of its last record, "reasons": [{"kind": KIND, "count": N}, ...]}. KIND is failed, interruptions,
    compactions or corrections. It is there from 2 interruptions, 2 corrections, 4 compactions, or 20
    failed calls that are 10% of all calls. The counts are of the period and of the main session,
    without its subagents.

Files in <root>/state/workbench/insights: usage.json has the totals. It cannot be
rebuilt after a transcript is gone. sessions.json is a cache with the session IDs, titles and folders.
"""

import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
import stat
import subprocess
import sys
import tempfile
import time
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve()
ROOT = HERE.parents[1]
SETUP = ROOT / "setup.json"
SOURCES = Path((json.loads(SETUP.read_text()) if SETUP.is_file() else {}).get("projects") or ROOT / "projects")
DIRECTORY = ROOT / "state/workbench/insights"
USAGE, CACHE = DIRECTORY / "usage.json", DIRECTORY / "sessions.json"
VERSION = 1
CACHE_PARTS = {"places": dict, "repos": dict, "sessions": dict, "unread": list}
TOKENS = ("requests", "input", "cache_read", "cache_write", "output")
WORK = ("turns", "calls", "failed", "interruptions", "compactions", "corrections")
MODEL_CAN_CHANGE = ("turns", "interruptions", "compactions", "corrections")
FEATURES = ("features", "fixed")
NUMBERS = (*TOKENS, "sessions", *WORK, *FEATURES)
# The numbers that each breakdown has.
BREAKDOWNS = {
    "tool": NUMBERS, "project": NUMBERS, "model": (*TOKENS, "sessions", *WORK), "effort": TOKENS, "role": TOKENS
}
FACTS = {"prompt": "turns", "call": "calls", "failed": "failed", "interruption": "interruptions", "compaction": "compactions"}
# Any one of these counts makes a session worth a look. A long session also has more failed calls.
WORTH = {"interruptions": 2, "corrections": 2, "compactions": 4, "failed": 20}
WORTH_FAILED_SHARE = 0.1
# One very long session must not hide the ones with several reasons.
WORTH_CAP = 3
WORTH_ROWS = 20
FIXED_WITHIN = 48 * 3600


class Problem(Exception):
    """An error whose text is safe to show."""


def load_stats():
    path = HERE.with_name("agent-stats.py")
    if not path.is_file() or path.is_symlink():
        raise Problem("agent-stats.py is missing. Reinstall Workbench.")
    # The scan processes find the module by name.
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location("agent_stats", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["agent_stats"] = module
    spec.loader.exec_module(module)
    return module


def day_before(day, count=1):
    return (date.fromisoformat(day) - timedelta(days=count)).isoformat()


def midnight(day):
    return datetime.combine(date.fromisoformat(day), datetime.min.time()).astimezone()


# Store


@contextmanager
def locked():
    fd = os.open(DIRECTORY / "refresh.lock", os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise Problem("The lock file of Insights is not a regular file.")
        fcntl.flock(fd, fcntl.LOCK_EX)
        yield
    finally:
        os.close(fd)


def save(path, data):
    with tempfile.NamedTemporaryFile(dir=DIRECTORY, delete=False) as tmp:
        tmp.write(json.dumps(data, sort_keys=True, separators=(",", ":")).encode())
        tmp.flush()
        os.fsync(tmp.fileno())
    try:
        os.replace(tmp.name, path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


def read_usage():
    """The saved totals and when they were saved. Never replace a file that cannot be read."""
    try:
        with USAGE.open(encoding="utf-8") as file:
            usage, saved = json.load(file), os.fstat(file.fileno()).st_mtime
    except FileNotFoundError:
        return {"version": VERSION, "through": None, "days": {}}, None
    except ValueError:
        usage = None
    if not isinstance(usage, dict) or not isinstance(usage.get("days"), dict):
        raise Problem(f"The saved totals are damaged. Move {USAGE} away to start again.")
    if usage.get("version") != VERSION:
        raise Problem("Another version of Insights saved these totals. Update Workbench.")
    return usage, saved


def use_zone(usage):
    """Date everything in the time zone of the first refresh. In another zone, the days that are read
    again would get other numbers and count twice."""
    if not usage.get("zone"):
        _, found, name = os.path.realpath("/etc/localtime").partition("/zoneinfo/")
        usage["zone"] = os.environ.get("TZ") or (name if found else "UTC")
    os.environ["TZ"] = usage["zone"]  # also for the scan processes
    time.tzset()


def empty_cache():
    return {"version": VERSION, **{key: kind() for key, kind in CACHE_PARTS.items()}}


def read_cache():
    """The cache, or None if the next refresh must rebuild it."""
    try:
        cache = json.loads(CACHE.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return None
    if not isinstance(cache, dict) or cache.get("version") != VERSION:
        return None
    if not all(isinstance(cache.get(key), kind) for key, kind in CACHE_PARTS.items()):
        return None
    return cache


# Refresh


class Projects:
    """Names of folders. Each name stays, also when the folder is gone or becomes a repo: under a new
    name, the days that are read again would count twice. The totals keep the names with a code of the
    folder, not its path, because a lost cache must not change them."""

    def __init__(self, stats, places, names):
        self.stats, self.places, self.names = stats, places, names
        self.checked = set()

    def repo(self, cwd):
        """The [shared Git folder or None, name] of a folder."""
        known = self.places.get(cwd)
        # A folder can become a repo between two refreshes.
        if cwd not in self.checked and (not known or not known[0]):
            self.checked.add(cwd)
            found = self.stats.repo_at(cwd)
            if found or not known:
                common, name = found or (None, None)
                self.places[cwd] = known = [common, self.keep(cwd, name or self.guess(Path(cwd)))]
        return known

    def keep(self, folder, name):
        return self.names.setdefault(hashlib.sha256(folder.encode(errors="surrogateescape")).hexdigest()[:16], name)

    def guess(self, path):
        try:
            parts = path.relative_to(SOURCES).parts
        except ValueError:
            parts = ()
        if len(parts) > 1:
            return "/".join(parts[:2])
        # A worktree that an agent made inside its repo.
        parent = next((folder for folder in path.parents if folder.is_dir()), None)
        found = self.stats.repo_at(str(parent)) if parent and not path.is_dir() else None
        return (found[1] if found else path.name) or "unknown"

    def name(self, cwd):
        return self.repo(cwd)[1] if cwd else "unknown"


class Totals:
    """Totals by day. Each one is a number, except that sessions are sets until they are saved."""

    def __init__(self):
        self.usage = defaultdict(lambda: [0] * len(TOKENS))
        self.work = defaultdict(lambda: [0] * len(WORK))
        self.active = defaultdict(set)
        self.sessions = {}

    def request(self, day, tool, project, model, effort, role, tokens):
        cell = self.usage[day, tool, project, model, effort, role]
        for index, number in enumerate((1, *tokens)):
            cell[index] += number

    def add(self, field, day, session, project, model, own):
        """Count one thing in its day. Only your own sessions have counts by session."""
        index = WORK.index(field)
        self.work[day, session[0], project, model or "unknown"][index] += 1
        if own:
            days = self.sessions[session]["days"]
            days.setdefault(day, [0] * len(WORK))[index] += 1

    def open(self, session, paths, homes, project, title, stats):
        path = max(paths, key=lambda candidate: stats.file_stat(candidate)[0])
        # The newest file owns the link, but any copy can supply the title or counts.
        self.sessions[session] = {
            "path": path, "profile": profile(path, homes), "project": project, "title": title, "last": "", "days": {},
            "sources": sorted({profile(candidate, homes) for candidate in paths}),
        }

    def seen(self, session, project, day, model=""):
        """A session was active on a day, with a model or, for an empty one, at all."""
        self.active[session, project, model].add(day)

    def cells(self, start):
        """The saved form of each day from start. A session keeps the number of days since it was
        last active, 0 for the first time, so that a period can count it once."""
        days = defaultdict(lambda: {"usage": [], "work": [], "sessions": [], "features": []})
        for kind in ("usage", "work"):
            for (day, *key), numbers in getattr(self, kind).items():
                if day >= start:
                    days[day][kind].append([*key, *numbers])
        gaps = Counter()
        for ((tool, _), project, model), active in self.active.items():
            before = None
            for day in sorted(active):
                gap = (date.fromisoformat(day) - date.fromisoformat(before)).days if before else 0
                gaps[day, tool, project, model, gap] += 1
                before = day
        for (day, *key), count in gaps.items():
            if day >= start:
                days[day]["sessions"].append([*key, count])
        return days


def profile(path, homes):
    return next(name for home, name in homes.items() if Path(path).is_relative_to(home))


def add_claude(totals, claude, projects, stats, homes):
    """Give each request, call and prompt to the session that made it, not to a copy in a fork."""
    claude = [(job, r) for job, r in claude if r["first"]]
    claude.sort(key=lambda pair: (not pair[0].main, pair[1]["detail"]["forked"], pair[1]["first"], pair[0].path))
    tokens = {}
    for _, r in claude:
        for rid, found in r["detail"]["tokens"].items():
            if rid not in tokens or found[-1] > tokens[rid][-1]:
                tokens[rid] = found
    counted = set()
    for job, r in claude:
        detail = r["detail"]
        own = job.main and not r["workbench"]
        session = "claude", job.session
        project = projects.name(detail["cwd"])
        if own:
            totals.open(session, (job.path, *job.copies), homes, project, detail["title"], stats)
            totals.sessions[session]["last"] = detail["last"] or ""
            for day in detail["days"]:
                totals.seen(session, project, day)
        for fact, (day, model) in detail["facts"].items():
            if fact in counted:
                continue
            counted.add(fact)
            kind, key = fact
            if kind == "request":
                _, effort, *_ = r["requests"][key]
                totals.request(day, "claude", project, model, effort, "you" if own else "subagent", tokens[key])
                if own:
                    totals.seen(session, project, day, model)
            elif own or kind in ("call", "failed"):
                totals.add(FACTS[kind], day, session, project, model, own)
                if kind == "prompt" and r["prompts"][key]:
                    totals.add("corrections", day, session, project, model, own)


def add_codex(totals, codex, projects, stats, homes):
    roles, requests, facts = stats.codex_work([r for _, r in codex if r])
    paths, folders, last, tokens = defaultdict(list), {}, {}, {}
    for path, r in codex:
        if r:
            thread, detail = r["thread"], r["detail"]
            paths[thread].append(path)
            folders[thread] = folders.get(thread) or detail["cwd"]
            last[thread] = max(last.get(thread, ""), detail["last"] or "")
            for rid, found in detail["tokens"].items():
                if rid not in tokens or found[-1] > tokens[rid][-1]:
                    tokens[rid] = found
    for (thread, (kind, key)), (day, model) in facts.items():
        own = roles.get(thread, stats.MAIN) == stats.MAIN
        session = "codex", thread
        project = projects.name(folders[thread])
        if own:
            if session not in totals.sessions:
                totals.open(session, paths[thread], homes, project, None, stats)
                totals.sessions[session]["last"] = last[thread]
            totals.seen(session, project, day)
        if kind == "request":
            model, effort, *_ = requests[thread, key]
            totals.request(day, "codex", project, model, effort, "you" if own else "subagent", tokens[key])
            if own:
                totals.seen(session, project, day, model)
        elif own or kind in ("call", "failed"):
            totals.add(FACTS[kind], day, session, project, model, own)


def add_features(days, repos, start, stats):
    """Count feat commits by the day they were written, which a rebase does not change."""
    counts = defaultdict(lambda: [0, 0])
    since = int(midnight(start).timestamp())
    for common, name in repos.items():
        log = stats.git(["--git-dir", common, "log", "--no-ext-diff", "--no-textconv", "--branches", f"--since=@{since}", "--format=%at%x09%s"])
        feats, fixes = [], []
        # A rebased branch can hold a second copy of a commit.
        for entry in sorted(set((log or "").splitlines())):
            stamp, _, subject = entry.partition("\t")
            if stats.FEAT.match(subject):
                feats.append(int(stamp))
            elif stats.FIX.match(subject):
                fixes.append(int(stamp))
        for made in feats:
            day = datetime.fromtimestamp(made).date().isoformat()
            if day >= start:
                counts[day, name][0] += 1
                counts[day, name][1] += any(0 <= fix - made <= FIXED_WITHIN for fix in fixes)
    for (day, name), numbers in counts.items():
        days[day]["features"].append([name, *numbers])


def larger_group(old, new):
    """The rows with the larger sum, and the new ones if both are equal."""
    return new if sum(new.values()) >= sum(old.values()) else old


def merge_day(old, new):
    """Keep the larger of each number, as a transcript that is gone lowers the new one."""
    merged = {}
    for kind, names in (("usage", 5), ("work", 3), ("features", 1)):
        rows = {tuple(row[:names]): row[names:] for row in old[kind]}
        for row in new[kind]:
            key = tuple(row[:names])
            rows[key] = [max(pair) for pair in zip(row[names:], rows.get(key, row[names:]))]
        merged[kind] = rows
    # A prompt gets another model when its reply arrives. Take these numbers for all models together.
    work = merged["work"]
    for tool, project in {key[:2] for key in work}:
        keys = [key for key in work if key[:2] == (tool, project)]
        for field in MODEL_CAN_CHANGE:
            at = 3 + WORK.index(field)
            before, now = ({tuple(row[:3]): row[at] for row in part["work"] if row[:2] == [tool, project]} for part in (old, new))
            chosen = larger_group(before, now)
            for key in keys:
                work[key][at - 3] = chosen.get(key, 0)
    merged = {kind: [[*key, *numbers] for key, numbers in sorted(rows.items()) if any(numbers)] for kind, rows in merged.items()}
    # A lost day moves a session to another gap.
    groups = {}
    for part in (old, new):
        found = defaultdict(dict)
        for tool, project, model, gap, count in part["sessions"]:
            found[tool, project, model][gap] = count
        for key, gaps in found.items():
            groups[key] = larger_group(groups.get(key, {}), gaps)
    merged["sessions"] = [[*key, gap, count] for key, gaps in sorted(groups.items()) for gap, count in sorted(gaps.items())]
    return merged


def merge_sessions(old, totals, start, homes):
    """The cache rows. A scan has all records of a session only from start."""
    ready = set(ready_profiles(homes))
    # An archived rollout can move. Keep its earlier days while its accounts remain connected.
    available = {key: row for key, row in old.items() if accessible(row, ready)}
    sessions = {key: row for key, row in available.items() if managed(row["path"], homes) and os.path.isfile(row["path"])}
    for (tool, uid), row in totals.sessions.items():
        key = f"{tool}:{uid}"
        # The earlier days of a new session are the ones that a fork copied.
        previous = available.get(key, {})
        before = {day: counts for day, counts in previous.get("days", {}).items() if day < start}
        if before:
            row["sources"] = sorted(set(row["sources"]).union(previous["sources"]))
        row["days"] = {**{day: counts for day, counts in row["days"].items() if day >= start}, **before}
        sessions[key] = row
    return sessions


def managed(path, homes):
    file = Path(path)
    return any(file.is_relative_to(home) for group in homes.values() for home in group) and os.path.realpath(file) == path


def ready_profiles(homes):
    return sorted(name for group in homes.values() for name in group.values())


def accessible(row, ready):
    return row["profile"] in ready and bool(row.get("sources")) and ready.issuperset(row["sources"])


def refresh(stats):
    with locked():
        homes = stats.managed_homes()
        usage, _ = read_usage()
        use_zone(usage)
        today = date.today().isoformat()
        cache = read_cache() or empty_cache()
        profiles = ready_profiles(homes)
        # Imported transcripts can be older than the last refresh.
        changed_accounts = cache.get("profiles") != profiles
        start = oldest = "1970-01-01"
        if not changed_accounts and usage["through"]:
            start = day_before(min(usage["through"], today))
        begin = datetime.fromtimestamp(0, timezone.utc) if start == oldest else midnight(start)
        claude, codex, skipped = stats.read_transcripts(begin, homes)

        projects = Projects(stats, cache["places"], usage.setdefault("names", {}))
        # The totals can be new while the cache is not.
        for folder, name in [*((cwd, name) for cwd, (_, name) in cache["places"].items()), *cache["repos"].items()]:
            projects.keep(folder, name)
        totals = Totals()
        add_claude(totals, claude, projects, stats, homes["claude"])
        add_codex(totals, codex, projects, stats, homes["codex"])
        days = totals.cells(start)
        for cwd in sorted({cwd for _, r in claude for cwd in r["cwds"]}):
            common, name = projects.repo(cwd)
            if common:
                cache["repos"][common] = projects.keep(common, name)
        claude_days = [
            day for part in (usage["days"], days) for day, rows in part.items() if any(row[0] == "claude" for row in rows["sessions"])
        ]
        if claude_days:
            # A new fix changes the numbers of a feature of up to two days before.
            changed = start if start == oldest else day_before(start, 2)
            add_features(days, cache["repos"], max(min(claude_days), changed), stats)
        for day, rows in days.items():
            empty = {kind: [] for kind in rows}
            usage["days"][day] = merge_day(usage["days"].get(day, empty), rows)

        # Without zstd, read the same days again until it is there.
        if not skipped:
            usage["through"] = today
        tried = {path for job, _ in claude for path in (job.path, *job.copies)} | {path for path, _ in codex}
        failed = {path for _, r in claude for path in r["detail"]["unread"]}
        failed.update(path for path, r in codex if r is None)
        failed.update(skipped)
        # A later run does not try an old file again. It still counts.
        failed.update(path for path in cache["unread"] if path not in tried and managed(path, homes) and os.path.lexists(path))
        cache["unread"] = sorted(failed)
        cache["sessions"] = merge_sessions(cache["sessions"], totals, start, homes)
        # Write the marker that permits an incremental scan last. If a save fails,
        # the next refresh must retry the account change or the previous date range.
        if changed_accounts:
            cache["profiles"] = None if failed else profiles
            save(USAGE, usage)
            save(CACHE, cache)
        else:
            save(CACHE, cache)
            save(USAGE, usage)
    return {"through": usage["through"], "unread": len(failed)}


# Report


def numbers(**more):
    return {**more, **dict.fromkeys(NUMBERS, 0)}


def tally(row, names, values):
    for name, value in zip(names, values):
        row[name] += value


def summarise(days, first, last, project, tool):
    """The total, the days and the rows of each breakdown, for one period."""
    total = numbers()
    by_day = {}
    by = {field: defaultdict(numbers) for field in BREAKDOWNS}

    def wanted(name, kind):
        return project in (None, name) and tool in (None, kind)

    day = first
    while day <= last:
        by_day[day] = here = numbers(day=day)
        rows = days.get(day, {})
        for kind, name, model, effort, role, *values in rows.get("usage", ()):
            if wanted(name, kind):
                keys = (("tool", kind), ("project", name), ("model", model), ("effort", effort), ("role", role))
                for row in (total, here, *(by[field][key] for field, key in keys)):
                    tally(row, TOKENS, values)
        for kind, name, model, *values in rows.get("work", ()):
            if wanted(name, kind):
                for row in (total, here, by["tool"][kind], by["project"][name], by["model"][model]):
                    tally(row, WORK, values)
        for kind, name, model, gap, count in rows.get("sessions", ()):
            if not wanted(name, kind):
                continue
            # The session counted before in this period if its last active day is also in it.
            fresh = not gap or day_before(day, gap) < first
            if model:
                by["model"][model]["sessions"] += count if fresh else 0
            else:
                here["sessions"] += count
                for row in (total, by["tool"][kind], by["project"][name]) if fresh else ():
                    row["sessions"] += count
        for name, *values in rows.get("features", ()):
            if wanted(name, "claude"):
                for row in (total, here, by["tool"]["claude"], by["project"][name]):
                    tally(row, FEATURES, values)
        day = day_before(day, -1)
    return total, list(by_day.values()), by


def tokens_of(row):
    return sum(row[name] for name in TOKENS[1:])


def paired(now, before, names):
    def pick(found, name):
        row = found.get(name) or numbers()
        return {field: row[field] for field in names}

    rows = [{"name": name, **pick(now, name), "previous": pick(before, name)} for name in {*now, *before}]
    return sorted(rows, key=lambda row: (-tokens_of(row), -tokens_of(row["previous"]), row["name"]))


def worth_a_look(sessions, first, last, project, tool):
    found = []
    for key, row in sessions.items():
        kind, _, uid = key.partition(":")
        if project not in (None, row["project"]) or tool not in (None, kind):
            continue
        counts = Counter()
        for day, values in row["days"].items():
            if first <= day <= last:
                counts.update(dict(zip(WORK, values)))
        weights = {name: min(WORTH_CAP, counts[name] / limit) for name, limit in WORTH.items() if counts[name] >= limit}
        if counts["failed"] < WORTH_FAILED_SHARE * counts["calls"]:
            weights.pop("failed", None)
        if weights:
            reasons = [{"kind": name, "count": counts[name]} for name in sorted(weights, key=lambda name: -weights[name])]
            weight = sum(weights.values())
            session = {"tool": kind, "id": uid, **{name: row[name] for name in ("profile", "project", "title", "last")}}
            found.append((weight, {**session, "reasons": reasons}))
    found.sort(key=lambda pair: (-pair[0], pair[1]["id"]))
    return [session for _, session in found[:WORTH_ROWS]]


def report(first, last, project, tool):
    usage, saved = read_usage()
    cache = read_cache() or empty_cache()
    sessions = cache["sessions"]
    if sessions:
        ready = set(ready_profiles(load_stats().managed_homes()))
        sessions = {key: row for key, row in sessions.items() if accessible(row, ready)}
    count = (date.fromisoformat(last) - date.fromisoformat(first)).days + 1
    before = day_before(first, count), day_before(first)
    total, days, by = summarise(usage["days"], first, last, project, tool)
    previous_total, _, previous = summarise(usage["days"], *before, project, tool)
    _, _, everything = summarise(usage["days"], before[0], last, None, None)
    projects = [row["name"] for row in paired(everything["project"], {}, TOKENS)]
    folders = {name: [] for name in projects}
    for cwd, (_, name) in sorted(cache["places"].items()):
        if name in folders:
            folders[name].append(cwd)
    return {
        "version": VERSION,
        "refreshed": saved and int(saved),
        "unread": len(cache["unread"]),
        "first_day": min(usage["days"], default=None),
        "period": {"from": first, "to": last, "days": count},
        "previous": {"from": before[0], "to": before[1], "days": count},
        "filter": {"project": project, "tool": tool},
        "projects": projects,
        "folders": folders,
        "total": total,
        "previous_total": previous_total,
        "days": days,
        "by": {field: paired(by[field], previous[field], names) for field, names in BREAKDOWNS.items()},
        "sessions": worth_a_look(sessions, first, last, project, tool),
    }


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Problem(f"{message[:1].upper()}{message[1:]}.")


def day_argument(text):
    try:
        return datetime.strptime(text, "%Y-%m-%d").date().isoformat()
    except ValueError:
        raise argparse.ArgumentTypeError("use a date such as 2026-12-31") from None


def main(arguments):
    parser = Parser(description="Daily usage totals of Claude Code and Codex.")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("refresh")
    options = commands.add_parser("report")
    options.add_argument("--days", type=int)
    options.add_argument("--from", dest="first", type=day_argument)
    options.add_argument("--to", dest="last", type=day_argument)
    options.add_argument("--project")
    options.add_argument("--tool", choices=("claude", "codex"))
    args = parser.parse_args(arguments)
    for folder in (ROOT / "state", DIRECTORY.parent, DIRECTORY):
        if args.command == "refresh":
            folder.mkdir(mode=0o700, exist_ok=True)
        if folder.is_symlink():
            raise Problem(f"{folder} is a link. Use a real folder.")
    for path in (USAGE, CACHE):
        if path.is_symlink() or (path.exists() and (not path.is_file() or path.stat().st_nlink != 1)):
            raise Problem(f"{path.name} must be a regular file without links.")
    if args.command == "refresh":
        DIRECTORY.chmod(0o700)
        return refresh(load_stats())
    use_zone(read_usage()[0])
    today = date.today().isoformat()
    if args.first or args.last:
        if args.days is not None or not args.first or not args.last:
            raise Problem("Use --days, or --from and --to together.")
        first, last = args.first, args.last
    else:
        count = 7 if args.days is None else args.days
        if not 1 <= count <= 3660:
            raise Problem("Use 1 to 3660 days.")
        first, last = day_before(today, count - 1), today
    if not first <= last <= day_before(first, -3660):
        raise Problem("Use a period of 1 to 3660 days.")
    return report(first, last, args.project, args.tool)


if __name__ == "__main__":
    try:
        print(json.dumps(main(sys.argv[1:]), separators=(",", ":")))
    except Problem as problem:
        sys.exit(str(problem))
    except subprocess.SubprocessError:
        sys.exit("Insights could not list Workbench accounts.")
    except OSError as error:
        # The path in the full error can be private.
        sys.exit(f"Insights could not read or save its data: {error.strerror or 'unknown error'}.")
    except (ValueError, TypeError, LookupError, OverflowError, RuntimeError) as error:
        sys.exit(f"Insights could not process its data ({type(error).__name__}).")
elif __name__ == "__mp_main__":
    # A scan process imports this file, then looks up the functions of agent-stats.py by name.
    load_stats()
