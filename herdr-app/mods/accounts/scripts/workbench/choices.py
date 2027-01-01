"""The accounts that can start, with the usage that was saved, and the one to start first."""

import math
import time

from .account import account, names
from .readings import reading, used_now
from .saved_usage import DAY


def choices(folder):
    """For the window. The accounts of the project of this folder come before the others."""
    from .projects import project

    # The window must not choose an account if it cannot tell which one is right.
    try:
        own, problem = project(folder), None
    except (OSError, ValueError) as error:
        own, problem = [], str(error)
    ready = {chosen["id"] for chosen in own if not chosen["problem"]}
    rows = [{**row, "project": row["id"] in ready} for row in startable()]
    first = lowest([row for row in rows if row["project"]] or rows)
    return {"rows": rows, "picked": first and first["id"], "project": own, "problem": problem}


def startable():
    """The accounts that a session can start in."""
    rows = []
    for name in names():
        try:
            with account(name) as found:
                known = reading(found, DAY)
        except (OSError, ValueError):
            continue
        first, *others = [cells(found.tool, pool) for pool in known.pools]
        # A second pool without usage says nothing, and then the first one needs no label.
        others = [other for pool, other in zip(known.pools[1:], others) if any(used is not None for used, _ in pool[1:])]
        rows.append({"id": name, "tool": found.tool, "state": known.state, **first, "label": first["label"] if others else "", "pools": others})
    return rows


def cells(tool, pool):
    five, week = (used_now(tool, window) for window in pool[1:])
    # The reset of the window that is used more, and of the week if both are the same.
    resets = pool.week[1] if week is not None and week >= (five or 0) else pool.five[1]
    left = resets - int(time.time()) if resets else 0
    return {"label": pool.label, "fiveHour": five, "week": week, "resets": span(left) if left > 0 else None}


def lowest(rows):
    """Known usage comes before unknown, and else the order of the accounts counts."""
    return min(rows, key=lambda row: max((used for used in (row["fiveHour"], row["week"]) if used is not None), default=math.inf),
               default=None)


def span(left):
    if left < 3600:
        return f"{left // 60}m"
    days, hours = divmod(left // 3600, 24)
    if not days:
        return f"{hours}h"
    return f"{days}d {hours}h" if hours else f"{days}d"
