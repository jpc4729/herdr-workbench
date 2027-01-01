"""All accounts for the window: those that are ready, with their login and usage, and the others with what is left of them."""

from contextlib import suppress

from .account import checked, home_of, link_of, login_marker, names, tool_of
from .claude import state_file
from .readings import UNKNOWN, next_ask, reading, used_now
from .records import info, reason
from .root import ACCOUNTS
from .status import email, sessions, state


def accounts(again=False):
    """`again` asks the tools whose answer is old first."""
    ready, others = [], []
    for name in names():
        try:
            found = checked(name, home_of(name))
            status, _ = state(found.home)
            if status != "ready":
                others.append(unfinished(found, status))
            elif login_marker(found) is not None:
                ready.append(found)
        except (OSError, ValueError) as error:
            if info(ACCOUNTS / name):  # else a removal has just ended
                others.append(broken(name, reason(error)))
    readings = [reading(found) for found in ready]
    if again:
        from .refresh import refresh

        if refresh(zip(ready, readings)):
            return accounts()  # one can be gone by now
    shares = same_logins(ready, readings)
    return [row(found, known, shares.get(found.name, "")) for found, known in zip(ready, readings)] + others


def same_logins(ready, readings):
    """For each account whose login another one has too, the first other one."""
    first, shares = {}, {}
    for found, known in zip(ready, readings):
        if known.user:
            other = first.setdefault(known.user, found.name)
            if other != found.name:
                shares[found.name] = other
                shares.setdefault(other, found.name)
    return shares


def row(found, known, shares):
    out = known.state == "out"
    pools = [{"label": pool.label, **windows(found.tool, *(UNKNOWN, UNKNOWN) if out else pool[1:])} for pool in known.pools]
    several = len(pools) > 1
    own = windows(found.tool, UNKNOWN, UNKNOWN) if several else {key: pools[0][key] for key in ("fiveHour", "week")}
    problem = f"Cannot read {state_file(found)}" if known.state == "unreadable" else ""
    return {**blank(found.name), "home": str(found.config), "state": known.state, "problem": problem, "account": known.account,
            "plan": known.plan, **own, "saved": known.saved, "tried": known.tried, "next": next_ask(found, known), "shares": shares,
            "pools": pools if several else []}


def windows(tool, five, week):
    """A reset that passed stays, so that the window can say so."""
    return {key: {"used": used_now(tool, window), "resets": window[1]} for key, window in (("fiveHour", five), ("week", week))}


def unfinished(found, status):
    """An account whose first sign-in or removal did not finish, or that keeps only its history."""
    return {**blank(found.name), "status": status, "account": email(found), "sessions": sessions(found)}


def broken(name, problem):
    """An account that no session may use, and why. With a `home` it uses a folder of the user, and its record can go."""
    home = None
    with suppress(OSError, ValueError):
        home = link_of(home_of(name))
    return {**blank(name), "home": home or "", "state": "unreadable", "problem": problem}


def blank(name):
    tool = tool_of(name)
    return {"tool": tool, "id": name, "home": "", "state": "out", "problem": "", "account": "", "plan": "",
            **windows(tool, UNKNOWN, UNKNOWN), "saved": None, "tried": None, "next": None, "shares": "", "pools": []}
