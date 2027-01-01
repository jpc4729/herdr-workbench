"""Count the logs of all ready accounts into the saved totals."""

import os

from workbench.account import ready, tool_of
from workbench.root import check_root, is_new

from . import claude, codex, store
from .days import day_before, midnight, today
from .logs import readable
from .merge import managed, merge_day, merge_sessions
from .repositories import Projects, features
from .scans import scan_changed
from .totals import Totals

EVER = "1970-01-01"


def ready_homes():
    """The account of each folder of Claude Code and Codex that can start now."""
    return {str(found.config): found.name for found in ready(("claude", "codex"))}


def refresh():
    if is_new():  # no account yet, and Accounts makes the folder
        return {"through": None, "unread": 0}
    check_root()
    with store.one_refresh():
        homes = ready_homes()
        usage, _ = store.read_usage()
        store.use_zone(usage)
        cache = store.read_cache()
        accounts, through = sorted(map(list, homes.items())), usage["through"]
        # What is new can be older than the last refresh: the logs of another account or folder, and a log that nothing
        # could read before or that moved since.
        all_logs = cache.get("profiles") != accounts or any(not os.path.lexists(path) or readable(path) for path in cache["unread"])
        # The clock can have been ahead.
        start = EVER if all_logs or not through or through > today() else day_before(through)
        scans = read_logs(homes, 0 if start == EVER else nanoseconds(start))
        add(usage, cache, start, homes, scans)

        usage["through"] = today()
        unread = cache["unread"] = unread_logs(cache["unread"], homes, scans)
        # Write the file that permits a shorter scan last. If a save fails, the next refresh must read the same again.
        cache["profiles"] = accounts
        files = [(store.CACHE, cache), (store.USAGE, usage)]
        for path, data in reversed(files) if all_logs else files:
            store.save_json(path, data)
    return {"through": usage["through"], "unread": len(unread)}


def read_logs(homes, since):
    """Each job with its result. A changed session is read whole, with its earlier copies."""
    folders = {tool: [home for home, name in homes.items() if tool_of(name) == tool] for tool in ("claude", "codex")}
    jobs = [*claude.jobs(folders["claude"], since), *codex.jobs(folders["codex"], since)]
    return list(zip(jobs, scan_changed(jobs, nanoseconds(day_before(today())))))


def nanoseconds(day):
    """The start of a day as the time of a file."""
    return int(midnight(day) * 1e9)


def add(usage, cache, start, homes, scans):
    """Count these scans, from the start day on."""
    projects = Projects(cache["places"], cache["repos"], usage.setdefault("names", {}))
    totals = Totals(homes, projects)
    from_claude = [scan for scan in scans if scan[0].tool == "claude"]
    totals.add_claude(from_claude)
    totals.add_codex([scan for scan in scans if scan[0].tool == "codex"])
    days = totals.cells(start)
    for folder in sorted({folder for _, found in from_claude for folder in found["cwds"]}):
        projects.add_repo(folder)
    claude_days = [day for part in (usage["days"], days) for day, rows in part.items() if any(row[0] == "claude" for row in rows["sessions"])]
    if claude_days:
        # A new fix changes the numbers of a feature of up to two days before.
        changed = start if start == EVER else day_before(start, 2)
        for (day, name), numbers in features(cache["repos"], max(min(claude_days), changed)).items():
            days[day]["features"].append([name, *numbers])
    for day, rows in days.items():
        usage["days"][day] = merge_day(usage["days"].get(day, dict.fromkeys(rows, ())), rows)
    cache["sessions"] = merge_sessions(cache["sessions"], totals.sessions, start, homes)


def unread_logs(before, homes, scans):
    tried = {file.path for job, _ in scans for file in job.files}
    failed = {path for job, found in scans for path in (found["unread"] if job.tool == "claude" else () if found else [job.files[0].path])}
    # A later run does not try an old file again. It still counts.
    old = {path for path in before if path not in tried and managed(path, homes) and os.path.lexists(path)}
    return sorted(failed | old)
