"""The files in state/workbench/insights.

usage.json has the totals. It cannot be rebuilt after a log is gone.
sessions.json is a cache with the session IDs, titles and folders.
scans has what the last refresh found in each log that it read.
"""

import json
import os
import time

from workbench.records import locked, open_record, save
from workbench.root import ROOT, state_folder

FOLDER = ROOT / "state/workbench/insights"
USAGE, CACHE, SCANS = FOLDER / "usage.json", FOLDER / "sessions.json", FOLDER / "scans"
VERSION = 1
CACHE_PARTS = {"places": dict, "repos": dict, "sessions": dict, "unread": list}


def one_refresh():
    """One at a time, also with another window."""
    return locked(state_folder("insights") / "refresh.lock")


def save_json(path, data):
    save(path, json.dumps(data, sort_keys=True, separators=(",", ":")))


def read_usage():
    """The saved totals and when they were saved. Never replace a file that cannot be read."""
    with open_record(USAGE) as file:
        if not file:
            return {"version": VERSION, "through": None, "days": {}}, None
        saved = os.fstat(file.fileno()).st_mtime
        try:
            usage = json.load(file)
        except ValueError:
            usage = None
    if not isinstance(usage, dict) or not isinstance(usage.get("days"), dict):
        raise ValueError(f"The saved totals are damaged. Move {USAGE} away to start again.")
    if usage.get("version") != VERSION:
        raise ValueError("Another version of Insights saved these totals. Update Workbench.")
    return usage, saved


def use_zone(usage):
    """Date everything in the time zone of the first refresh. In another zone, the days that are read
    again would get other numbers and count twice."""
    if not usage.get("zone"):
        _, found, name = os.path.realpath("/etc/localtime").partition("/zoneinfo/")
        usage["zone"] = os.environ.get("TZ") or (name if found else "UTC")
    os.environ["TZ"] = usage["zone"]  # also for the processes of a scan
    time.tzset()


def read_cache():
    """The cache. An empty one has no accounts, so the next refresh reads all logs."""
    with open_record(CACHE) as file:
        try:
            cache = json.load(file) if file else None
        except ValueError:
            cache = None
    if isinstance(cache, dict) and cache.get("version") == VERSION and all(isinstance(cache.get(key), kind) for key, kind in CACHE_PARTS.items()):
        return cache
    return {"version": VERSION, **{key: kind() for key, kind in CACHE_PARTS.items()}}
