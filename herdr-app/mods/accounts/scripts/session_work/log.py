"""What one transcript says, as plain values that JSON can keep.

Only the lines before change it, so a saved log goes on with later lines and is then the same as after a first read.
What another file says of an agent comes from there with each change.
A step is one call of a tool. A run of an agent, a turn and a step all begin as `running`, and end as `done`, or as
`stopped` if they were refused, killed or interrupted and so have no result.
"""

import hashlib

OUTPUT = 64 * 1024  # characters of the end of an output


def new_log():
    return {
        # Codex says in the first record which thread this is and, for an agent, its parent, type and name. Claude Code
        # has a file for each agent, with the call that started it and how many agents are above it.
        "thread": "", "parent": "", "type": "", "name": "", "call": "", "depth": -1,
        "start": None, "end": None,
        "complete": False,  # the last turn ended by itself
        "steps": {},
        "launches": [],  # the runs of the agents that this one started
        "turns": [],  # its own runs, which only Codex records
        "notices": {},  # the ends of background work, which can be that of another transcript
        "tasks": {},  # the step of each background command by the ID of its task
        "going": {},  # Codex calls without an answer, then processes without a result
        "waiting": [],  # the commands of Claude Code that began and have no result yet
        "answer": None,  # when the last turn gave its final answer, and where that record starts
    }


def new_step(kind, at):
    return {"kind": kind, "at": at, "end": None, "state": "running"}


def new_command(text, cwd, at):
    text = text.strip()
    # A file name can come even at the end of a long command. Keep each word only once.
    names = " ".join(dict.fromkeys(text.replace("/", " ").split()))
    return {**new_step("command", at), "names": names, "script": script(text), "cwd": cwd, "exit": None}


def new_edit(paths, at):
    return {**new_step("edit", at), "files": [path for path in paths if path[:1] == "/" and "\0" not in path]}


def script(text):
    """The same for the same whole command, even when the names are the same."""
    return hashlib.sha256(text.strip().encode()).hexdigest()[:32]


def new_run(sid, at):
    return {"id": sid, "start": at, "end": None, "state": "running"}


def close(work, end, state):
    if work and work["state"] == "running":
        work.update(end=end, state=state)


def finish(work, notice):
    """End background work with what a notice says of it. A command that ended with no code has no result."""
    state = notice["state"]
    if work["state"] == "running" and "exit" in work:
        work["exit"] = notice["exit"]
        state = "stopped" if notice["exit"] is None else state
    close(work, notice["at"], state)


def last(launches, name, value):
    """The newest launch with this value, or None."""
    return next((launch for launch in reversed(launches) if launch[name] == value), None)


def launch(log, agent, sid, at, **facts):
    """Start an agent, or a new run of it. A message to an agent at work belongs to the run that it has."""
    before = last(log["launches"], "agent", agent)
    if before and before["state"] == "running":
        return
    facts = {"type": "", "name": "", **{name: before[name] for name in ("type", "name") if before}, **facts}
    log["launches"].append({**new_run(sid, at), "agent": agent, **facts})
