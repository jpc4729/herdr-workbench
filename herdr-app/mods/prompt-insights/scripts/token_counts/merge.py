"""Merge a new count into what is saved. A log that is gone lowers the new numbers, and must not lower the saved ones.

One case still counts twice: a fork that has another project in the records that it copied. When its parent is gone, a
refresh that reads all logs counts these for that project too.
"""

import os
from collections import defaultdict

from .totals import WORK

MODEL_CAN_CHANGE = ("turns", "interruptions", "compactions", "corrections")


def larger_group(old, new):
    """The rows with the larger sum, and the new ones if both are equal."""
    return new if sum(new.values()) >= sum(old.values()) else old


def merge_day(old, new):
    """Keep the larger of each number."""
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


def merge_sessions(old, new, start, homes):
    """The rows of the cache. A scan has all records of a session only from start."""
    # An archived rollout can move. Keep its earlier days while its accounts remain connected.
    available = {key: row for key, row in old.items() if accessible(row, homes)}
    sessions = {key: row for key, row in available.items() if managed(row["path"], homes) and os.path.isfile(row["path"])}
    for (tool, uid), row in new.items():
        key = f"{tool}:{uid}"
        # The earlier days of a new session are the ones that a fork copied.
        previous = available.get(key, {})
        before = {day: counts for day, counts in previous.get("days", {}).items() if day < start}
        if before:
            row["sources"] = sorted({*row["sources"], *previous["sources"]})
        row["days"] = {**{day: counts for day, counts in row["days"].items() if day >= start}, **before}
        sessions[key] = row
    return sessions


def managed(path, homes):
    """If the path is in the folder of an account that is ready, with no link on the way."""
    return any(path.startswith(f"{home}/") for home in homes) and os.path.realpath(path) == path


def accessible(row, homes):
    """If all accounts that a session came from are ready."""
    return bool(row.get("sources")) and set(homes.values()).issuperset([row["profile"], *row["sources"]])
