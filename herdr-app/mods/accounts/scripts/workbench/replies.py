"""What the tools say of the usage and the login of an account, in one shape for all of them."""

import json
import time
from datetime import datetime, timezone

MAX_EPOCH = 253402300799  # the last second of the year 9999
UNKNOWN = (None, None)


def window(used, reset):
    if type(used) not in (int, float) or not 0 <= used <= 100:
        return UNKNOWN
    if type(reset) is not int or not 0 < reset <= MAX_EPOCH:
        reset = None
    return round(used), reset


def text(value):
    """A printable string with a value, else None."""
    if not isinstance(value, str):
        return None
    return "".join(c if c.isprintable() else " " for c in value).strip() or None


def epoch(value):
    if isinstance(value, str):
        try:
            date = datetime.fromisoformat(value.replace("Z", "+00:00"))
            if date.tzinfo:
                return int(date.timestamp())
        except (ValueError, OverflowError, OSError):
            pass
    return None


def objects(items):
    return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []


# The usage: a row for each pool, with the percent and the reset of 5 hours and of a week.


def codex_limits(data):
    by_id = data.get("rateLimitsByLimitId")
    limits = by_id.get("codex") if isinstance(by_id, dict) else None
    if not isinstance(limits, dict):
        limits = data.get("rateLimits")
    if not isinstance(limits, dict) or limits.get("limitId") not in ("codex", None):
        return []
    # A weekly-only account can return the week in primary.
    windows = {}
    for entry in objects([limits.get("primary"), limits.get("secondary")]):
        if entry.get("windowDurationMins") in (300, 10080):
            windows[entry["windowDurationMins"]] = window(entry.get("usedPercent"), entry.get("resetsAt"))
    return [windows.get(300, UNKNOWN) + windows.get(10080, UNKNOWN)]


def agy_usage(process):
    reply = json.load(process.stdout)
    if process.wait() or not isinstance(reply, dict) or reply.get("status") != "SUCCESS":
        return []
    command = reply.get("command")
    if not isinstance(command, dict) or command.get("name") != "usage":
        return []
    data = command.get("data")
    if not isinstance(data, dict):
        return []
    windows = {}
    for group in objects(data.get("groups")):
        for bucket in objects(group.get("buckets")):
            name, period, remaining = bucket.get("id"), bucket.get("window"), bucket.get("remaining_fraction")
            if (period in ("5h", "weekly") and name in (f"gemini-{period}", f"3p-{period}")
                    and type(remaining) in (int, float) and 0 <= remaining <= 1):
                windows[name] = window((1 - remaining) * 100, epoch(bucket.get("reset_time")))
    return [windows.get(f"{pool}-5h", UNKNOWN) + windows.get(f"{pool}-weekly", UNKNOWN) for pool in ("gemini", "3p")]


def grok_usage(process):
    """Grok reports one limit with its period, which is weekly for a plan, and no 5-hour window."""
    reply = json.load(process.stdout)
    if process.wait() or not isinstance(reply, dict) or reply.get("status") != "ok":
        return [], {}
    week = UNKNOWN
    if reply.get("period") == "weekly":
        week = window(reply.get("usedPercent"), epoch(reply.get("resetsAt")))
    return [UNKNOWN + week], {"plan": text(reply.get("plan"))}


# The login: its state, ok or out, with the email and the plan if they are known. None if unclear.


def codex_account(data):
    if "account" not in data:
        return None
    account = data["account"]
    if account is None:
        return {"state": "out"}
    if not isinstance(account, dict):
        return None
    return {"state": "ok", "account": text(account.get("email")), "plan": text(account.get("planType"))}


def claude_login(process):
    reply = json.load(process.stdout)
    if not isinstance(reply, dict) or type(reply.get("loggedIn")) is not bool:
        return None
    if not reply["loggedIn"]:
        return {"state": "out"}
    if process.wait():
        return None
    ends = reply.get("loginExpiresAt")
    if isinstance(ends, str):
        try:
            expiry = datetime.fromisoformat(ends.replace("Z", "+00:00"))
            if expiry.tzinfo is None and len(ends) == 10:
                expiry = expiry.replace(tzinfo=timezone.utc)
            if expiry.timestamp() <= time.time():
                return {"state": "out"}
        except (ValueError, OverflowError, OSError):
            pass
    return {"state": "ok", "account": text(reply.get("email"))}


def codex_login(process):
    output = process.stdout.read().lower().splitlines()
    code = process.wait()
    if code == 0:
        return {"state": "ok"}
    return {"state": "out"} if code == 1 and b"not logged in" in output else None


def grok_login(process):
    reply = json.load(process.stdout)
    if not isinstance(reply, dict) or type(reply.get("isAuthenticated")) is not bool:
        return None
    if not reply["isAuthenticated"]:
        return {"state": "out"}
    if process.wait():
        return None
    user = reply.get("userInfo")
    return {"state": "ok", "account": text(user.get("email")) if isinstance(user, dict) else None}


LOGIN_READERS = {"claude": claude_login, "codex": codex_login, "grok": grok_login}
