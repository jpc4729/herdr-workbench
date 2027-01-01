"""What Claude Code keeps of an account in its own state file: who is signed in, and the usage of its last answer."""

import re
import time

from .records import CONTROL, parse_json
from .replies import epoch


def state_file(found):
    # Claude Code keeps the state of its default folder beside it.
    beside = found.linked and found.config.name == ".claude"
    return found.config.parent / ".claude.json" if beside else found.config / ".claude.json"


def state(found, opener=None):
    with open(state_file(found), "rb", opener=opener) as file:
        value = parse_json(file.read().decode())
    if not isinstance(value, dict):
        raise ValueError(f"Invalid state of {found.name}")
    return value


def login(state):
    value = state.get("oauthAccount")
    return value if isinstance(value, dict) else {}


def text(value):
    return CONTROL.sub(" ", value) if isinstance(value, str) else ""


def usage(state, user):
    """The windows of 5 hours and of a week, and when they were saved. The usage of the login before does not count."""
    cache = state.get("cachedUsageUtilization")
    if not isinstance(cache, dict) or cache.get("accountUuid") not in (None, user):
        return (None, None), (None, None), None
    limits = cache.get("utilization")
    five, week = (window(limits.get(name)) if isinstance(limits, dict) else (None, None) for name in ("five_hour", "seven_day"))
    saved = cache.get("fetchedAtMs")
    known = type(saved) in (int, float) and 0 <= saved <= time.time() * 1000
    return five, week, int(saved // 1000) if known else None


def window(value):
    if not isinstance(value, dict) or type(value.get("utilization")) not in (int, float):
        return None, None
    reset = value.get("resets_at")
    # Python 3.9 reads a fraction only with 3 or 6 digits.
    return max(0, min(100, int(value["utilization"]))), epoch(re.sub("[.][0-9]+", "", reset)) if isinstance(reset, str) else None
