"""What the last answer of a tool says of an account, in one shape for all tools. This asks no tool."""

import os
import time
from collections import namedtuple

from . import claude, saved_usage
from .account import has_login_file
from .ask import limits_env, stamp_file
from .records import info

ANY_AGE = float("inf")
UNKNOWN = (None, None)
# Each window is the percent used and the time of its reset, in seconds.
Pool = namedtuple("Pool", "label five week")
# `state` is ok, out, unreadable, or empty before the first answer. `saved` is the time of the usage and `tried` that of
# the last question. Only a Claude login has a `user`, which can be the same in two accounts.
Reading = namedtuple("Reading", "state account plan pools saved tried user", defaults=("", "", (Pool("", UNKNOWN, UNKNOWN),), None, None, ""))


def reading(found, max_age=ANY_AGE):
    signed_in = can_ask(found)
    if found.tool == "claude":
        known = claude_reading(found) if signed_in else Reading("out")
        return known._replace(tried=claude_tried(found))
    labels = saved_usage.POOLS[found.tool]
    if not signed_in:
        return Reading("out", pools=[Pool(label, UNKNOWN, UNKNOWN) for label in labels.values()])
    env = limits_env(found, check=True)
    values, saved = saved_usage.read(found.tool, env, max_age)
    login = saved_usage.saved_account(found.tool, env)
    if login.get("state") == "out":
        values = {}  # An account that cannot run must not look like the one with the most left.
    pools = [Pool(label, *(values[pool][:2], values[pool][2:]) if pool in values else (UNKNOWN, UNKNOWN))
             for pool, label in labels.items()]
    return Reading(login.get("state", ""), login.get("account") or "", login.get("plan") or "", pools, saved,
                   saved_usage.tried(found.tool, env))


def can_ask(found):
    return not info(found.home / ".pending") and has_login_file(found)


def next_ask(found, known):
    """When a refresh can ask the tool again, in seconds, or None if it never does. Claude Code needs a readable login."""
    if not can_ask(found) or found.tool == "claude" and known.state != "ok":
        return None
    return max(last or 0 for last in (known.saved, known.tried)) + saved_usage.PAUSE


def claude_reading(found):
    try:
        state = claude.state(found, saved_usage.open_cache)
    except FileNotFoundError:
        return Reading("out")
    except (OSError, ValueError, RecursionError, OverflowError):
        return Reading("unreadable")
    login = claude.login(state)
    user = claude.text(login.get("accountUuid"))
    if not user:
        return Reading("out")
    names = (claude.text(login.get(key)) for key in ("emailAddress", "displayName", "organizationName"))
    five, week, saved = claude.usage(state, user)
    return Reading("ok", next(filter(None, names), ""), claude.text(login.get("planDisplayName")), [Pool("", five, week)],
                   saved, user=user)


def claude_tried(found):
    try:
        with open(stamp_file(found), "rb", opener=saved_usage.open_cache) as stamp:
            asked = os.fstat(stamp.fileno()).st_mtime
    except OSError:
        return None
    return int(asked) if asked <= time.time() else None


def used_now(tool, window):
    """The percent, without that of a window that ended. Claude Code saves its usage in each session, so then it is 0."""
    used, resets = window
    if resets is None or resets > time.time():
        return used
    return 0 if tool == "claude" else None
