"""The transcripts of a session and of its agents, also those of agents of agents."""

import os
import re
from collections import namedtuple
from contextlib import suppress
from functools import partial

from search_index.fields import field, number
from search_index.files import Inventory, mark, open_child, open_folder, small_record
from search_index.messages import UUID

Transcript = namedtuple("Transcript", "tool agent path log")  # `agent` is empty for the session itself.
LOG, FACTS = ".jsonl", ".meta.json"  # of Claude Code, which keeps the facts of an agent beside its transcript
AGENT = re.compile(r"agent-(.*)\.jsonl", re.DOTALL)
# A rewound thread goes on in another file, which has the ID of that part after the ID of the thread.
ROLLOUT = re.compile(rf"rollout-[^_]*({UUID.pattern})(?:_.*)?\.jsonl")


def read(tool, config, sid, saved):
    return _claude(config, sid, saved) if tool == "claude" else _codex(config, sid, saved)


def _claude(config, sid, saved):
    projects = config + "/projects"
    try:
        with os.scandir(projects) as entries:
            folders = sorted(entry.path for entry in entries if entry.is_dir(follow_symlinks=False))
    except FileNotFoundError:
        return []  # Claude Code writes nothing before the first prompt.
    found = []
    files = Inventory()
    for folder in folders:
        path = f"{folder}/{sid}{LOG}"
        if not os.path.lexists(path):
            continue
        found.append(Transcript("claude", "", path, saved.read("claude", path, mark(path))))
        with open_folder(folder) as parent, open_child(parent, sid) as own:
            if own is not None:
                # An agent of a workflow is two folders deeper.
                files.tree(own, f"{folder}/{sid}", "subagents", 2, (LOG, FACTS))
    if files.unread:
        raise PermissionError("Cannot read all agents")
    agents = []
    for path in files.marks:
        # A workflow also keeps a journal there.
        if name := AGENT.fullmatch(os.path.basename(path)):
            facts = path[:-len(LOG)] + FACTS
            log = saved.read("claude", path, f"{files.marks[path]} {files.marks.get(facts)}", partial(_facts, facts))
            agents.append(Transcript("claude", name[1], path, log))
    # An agent can start with a copy of the records of its parent, so parents are first.
    return found + sorted(agents, key=lambda one: (one.log["depth"], one.agent, one.path))


def _facts(path):
    facts = {}
    with suppress(OSError, ValueError, RecursionError):
        facts = small_record(path)
    return {"type": field(facts, "agentType"), "name": field(facts, "description"), "call": field(facts, "toolUseId"),
            "depth": number(facts.get("spawnDepth"), -1)}


def _codex(config, sid, saved):
    files = Inventory()
    with open_folder(config) as folder:
        for name in "sessions", "archived_sessions":
            files.tree(folder, config, name, 3, LOG)
    if any(path.endswith("/") for path in files.unread):
        raise PermissionError("Cannot read all folders")
    rollouts = {}
    for path in sorted((*files.marks, *files.unread), key=os.path.basename):
        if name := ROLLOUT.fullmatch(os.path.basename(path)):
            rollouts.setdefault(name[1], []).append(path)
    found = []
    known = {sid}
    waiting = [sid]
    for thread in waiting:  # It grows with each agent that this finds.
        for path in rollouts.get(thread, ()):
            if path in files.unread:
                raise PermissionError("Cannot read a transcript")
            log = saved.read("codex", path, files.marks[path])
            # A split or an archived copy can keep its name after its contents change, and an agent can also write to
            # its parent or to another session.
            if log["thread"] != thread or thread != sid and log["parent"] not in known:
                continue
            found.append(Transcript("codex", "" if thread == sid else thread, path, log))
            for launch in log["launches"]:
                if launch["agent"] not in known:
                    known.add(launch["agent"])
                    waiting.append(launch["agent"])
    if not found:
        raise FileNotFoundError("No transcript of the session")
    return found
