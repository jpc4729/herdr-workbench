"""The proofs of the session record: the result of a command and the verdict of a reviewer."""

import json

from saved_sets import saver
from saved_sets.common import Failure

from .verdicts import verdict


def answer(live, owner, **asked):
    # A command is private, so the request goes to stdin.
    reply = saver.ask_accounts("work.py", text=json.dumps({"live": live, **asked}))
    if reply.get("status") != "ok" or not saver.owns(owner, reply.get("session")):
        raise Failure("The session record cannot be read now, so the report has no proof. Save again in a moment.")
    return reply


def run_of(reply):
    """The newest finished run of a command, and what is wrong with it."""
    step = reply.get("step")
    if not step:
        return None, "the session record has no finished run of exactly this command. Run it first, in a tool call of its own."
    if step["masked"]:
        return None, "the exit code of this run can be 0 after a failure. Run it as `--help` says."
    # The shell found no program, so nothing was checked.
    if step["exit"] in (126, 127):
        return None, "the shell could not start this command. Correct it and run it again."
    if reply["later"]:
        return None, "a newer run of this command has no result, because it still runs or was stopped. Run it again."
    if reply["mixed"]:
        return None, "this command passed in one folder of the checkout and failed in another one, so its text does not tell which result you mean. Run it again with the folder in it, such as `cd /repo/api && npm test`."
    return {"step": step["id"], **{name: step[name] for name in ("agent", "at", "end", "folder", "exit")}, "here": bool(reply["here"])}, ""


def verdict_of(reply, name):
    """The verdict of the newest run of the reviewer with this name, and what is wrong with it."""
    named = [agent for agent in reply["agents"] if agent["name"].strip() == name]
    runs = [(run["start"], place, run) for place, agent in enumerate(named) for run in agent["runs"]]
    if not runs:
        old = " Or it is one of the oldest, which the record cannot show together with the others." if reply["cut"]["agents"] else ""
        return None, f"no agent of this session has this name. Give the description that you started it with.{old}"
    start, place, run = max(runs, key=lambda one: one[:2])
    if any(other != place and (one["end"] or start + 1) > start for _, other, one in runs):
        return None, "two agents with this name worked at the same time, or one never ended, so the name does not tell which one you mean. A new reviewer needs a name of its own."
    if run["state"] != "done":
        return None, "this reviewer has not finished." if run["state"] == "running" else "the last run of this reviewer was stopped."
    if named[place]["type"].split("-")[-1] != "reviewer":
        return None, "this agent is no `reviewer`, and the record has the verdict of only that type."
    return verdict(run.get("report") or "", start, run["end"] or start)
