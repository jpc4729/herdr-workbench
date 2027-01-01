"""The saved totals of a period. insights.py describes the answer."""

from collections import Counter, defaultdict

from workbench.root import check_place, state_folder

from . import store
from .days import day_before, days_between, today
from .merge import accessible
from .refresh import ready_homes
from .totals import TOKENS, WORK

LONGEST = 3660  # days
FEATURES = ("features", "fixed")
NUMBERS = (*TOKENS, "sessions", *WORK, *FEATURES)
# The numbers that each breakdown has.
BREAKDOWNS = {
    "tool": NUMBERS, "project": NUMBERS, "model": (*TOKENS, "sessions", *WORK), "effort": TOKENS, "role": TOKENS
}
# Any one of these counts makes a session worth a look. A long session also has more failed calls.
WORTH = {"interruptions": 2, "corrections": 2, "compactions": 4, "failed": 20}
WORTH_FAILED_SHARE = 0.1
# One very long session must not hide the ones with several reasons.
WORTH_CAP = 3
WORTH_ROWS = 20


def report(days, first, last, project, tool):
    check_place()
    state_folder("insights", check=True)
    usage, saved = store.read_usage()
    store.use_zone(usage)
    first, last = period(days, first, last, min(usage["days"], default=None))
    cache = store.read_cache()
    count = days_between(first, last) + 1
    before = day_before(first, count), day_before(first)
    total, by_day, by = summarise(usage["days"], first, last, project, tool)
    previous_total, _, previous = summarise(usage["days"], *before, project, tool)
    _, _, everything = summarise(usage["days"], before[0], last, None, None)
    projects = [row["name"] for row in paired(everything["project"], {}, TOKENS)]
    folders = {name: [] for name in projects}
    for folder, (_, name) in sorted(cache["places"].items()):
        if name in folders:
            folders[name].append(folder)
    return {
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
        "days": by_day,
        "by": {field: paired(by[field], previous[field], names) for field, names in BREAKDOWNS.items()},
        "sessions": worth_a_look(cache["sessions"], first, last, project, tool),
    }


def period(days, first, last, oldest):
    if first or last:
        if days is not None or not first or not last:
            raise ValueError("Use --days, or --from and --to together.")
    else:
        days = 7 if days is None else days
        if not 0 <= days <= LONGEST:
            raise ValueError(f"Use 1 to {LONGEST} days, or 0 for all.")
        last = today()
        first = day_before(last, days - 1) if days else min(oldest or last, last)
    if not 0 <= days_between(first, last) < LONGEST:
        raise ValueError(f"Use a period of 1 to {LONGEST} days.")
    return first, last


def numbers(**more):
    return {**more, **dict.fromkeys(NUMBERS, 0)}


def summarise(days, first, last, project, tool):
    """The total, the days and the rows of each breakdown, for one period."""
    total = numbers()
    by_day = []
    by = {field: defaultdict(numbers) for field in BREAKDOWNS}

    def wanted(name, kind):
        return project in (None, name) and tool in (None, kind)

    day = first
    while day <= last:
        here = numbers(day=day)
        by_day.append(here)
        rows = days.get(day, {})
        for kind, name, model, effort, role, *values in rows.get("usage", ()):
            if wanted(name, kind):
                keys = (("tool", kind), ("project", name), ("model", model), ("effort", effort), ("role", role))
                tally((total, here, *(by[field][key] for field, key in keys)), TOKENS, values)
        for kind, name, model, *values in rows.get("work", ()):
            if wanted(name, kind):
                tally((total, here, by["tool"][kind], by["project"][name], by["model"][model]), WORK, values)
        for kind, name, model, gap, count in rows.get("sessions", ()):
            if not wanted(name, kind):
                continue
            # The session counted before in this period if its last active day is also in it.
            fresh = not gap or day_before(day, gap) < first
            if model:
                by["model"][model]["sessions"] += count if fresh else 0
            else:
                here["sessions"] += count
                tally((total, by["tool"][kind], by["project"][name]) if fresh else (), ["sessions"], [count])
        for name, *values in rows.get("features", ()):
            if wanted(name, "claude"):
                tally((total, here, by["tool"]["claude"], by["project"][name]), FEATURES, values)
        day = day_before(day, -1)
    return total, by_day, by


def tally(rows, names, values):
    for row in rows:
        for name, value in zip(names, values):
            row[name] += value


def paired(now, before, names):
    """The rows of a breakdown, the most tokens first."""
    def pick(found, name):
        row = found.get(name) or numbers()
        return {field: row[field] for field in names}

    def tokens(row):
        return sum(row[name] for name in TOKENS[1:])

    rows = [{"name": name, **pick(now, name), "previous": pick(before, name)} for name in {*now, *before}]
    return sorted(rows, key=lambda row: (-tokens(row), -tokens(row["previous"]), row["name"]))


def worth_a_look(sessions, first, last, project, tool):
    homes = ready_homes() if sessions else {}
    found = []
    for key, row in sessions.items():
        kind, _, uid = key.partition(":")
        if project not in (None, row["project"]) or tool not in (None, kind) or not accessible(row, homes):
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
            session = {"tool": kind, "id": uid, **{name: row[name] for name in ("profile", "project", "title", "last")}, "reasons": reasons}
            found.append((sum(weights.values()), session))
    found.sort(key=lambda pair: (-pair[0], pair[1]["id"]))
    return [session for _, session in found[:WORTH_ROWS]]
