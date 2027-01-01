"""The work that a Codex session shares with its forks and copies. It belongs to the first thread that recorded it."""

from collections import defaultdict

from .facts import keep_final

MAIN = "main session"


def shared_work(parts):
    """The role of each thread, and each request and fact with the thread that owns it."""
    # The first message of a session decides its role. Its file can be older than the days to count.
    roles = {}
    ancestors = defaultdict(set)
    for part in parts:
        ancestors[part["thread"]].update(part["parents"])
        # A subagent header is stronger evidence than a prompt in a headerless copy.
        if part["role"] and part["role"] != "workbench":
            roles[part["thread"]] = part["role"]
        elif part["role"] or part["asked"]:
            roles.setdefault(part["thread"], part["role"] or MAIN)
    # Copies include every ancestor's header. Count parents before children and
    # use the thread id to break ties when only siblings have the shared work.
    parts = sorted(parts, key=lambda part: (len(ancestors[part["thread"]]), part["thread"]))

    relatives = defaultdict(dict)  # for each thread, itself and its forks, in the order of their first part
    requests, facts = {}, {}
    names = prompt_names(parts, ancestors)
    for part in parts:
        thread, renamed = part["thread"], names[part["thread"]]
        # The first one that has the work owns it, else the thread itself.
        owners = [*dict.fromkeys(other for parent in sorted(ancestors[thread]) for other in relatives[parent] if other != thread), thread]
        for request, found in part["requests"].items():
            keep_final(requests, (first_with(request, requests, owners), request), found)
        own = {(kind, renamed.get(key, key) if kind == "prompt" else key): fact for (kind, key), fact in part["facts"].items()}
        for fact, (day, model) in own.items():
            place = first_with(fact, facts, owners), fact
            known = facts.setdefault(place, (day, model))
            facts[place] = min(known[0], day), known[1] or model
        for relative in (thread, *ancestors[thread]):
            relatives[relative][thread] = True
    return roles, requests, facts


def first_with(key, known, owners):
    return next((owner for owner in owners if (owner, key) in known), owners[-1])


def prompt_names(parts, ancestors):
    """For each thread, one name for the records of a prompt that another part or fork can store separately."""
    aliases = defaultdict(list)
    for part in parts:
        for owner in ancestors[part["thread"]] | {part["thread"]}:
            aliases[owner].extend(part["aliases"].items())
    return {thread: joined(pair for owner in sorted(family | {thread}) for pair in aliases[owner])
            for thread, family in ancestors.items()}


def joined(pairs):
    """Joins overlapping pairs, even when no file contains every record format."""
    links = {}

    def last(key):
        while key in links:
            key = links[key]
        return key

    for old, new in pairs:
        left, right = last(old), last(new)
        if left != right:
            links[left] = right
    return {key: last(key) for key in links}
