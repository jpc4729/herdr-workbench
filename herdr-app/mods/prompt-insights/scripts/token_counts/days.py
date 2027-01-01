"""Dates, in the time zone that store.use_zone() sets."""

from datetime import date, datetime, timedelta, timezone
from functools import lru_cache


@lru_cache(maxsize=256)
def local_day(ts):
    """The day of a record. A missing zone means UTC."""
    stamp = datetime.fromisoformat(ts[:-1] if ts.endswith("Z") else ts)
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone().date().isoformat()


def today():
    return date.today().isoformat()


def day_before(day, count=1):
    return (date.fromisoformat(day) - timedelta(days=count)).isoformat()


def days_between(first, last):
    return (date.fromisoformat(last) - date.fromisoformat(first)).days


def midnight(day):
    """The start of a day, in seconds since 1970."""
    return datetime.combine(date.fromisoformat(day), datetime.min.time()).astimezone().timestamp()
