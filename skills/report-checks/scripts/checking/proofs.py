"""The proof of each check, or why it has none."""

from saved_sets.common import Failure

from .record import answer, run_of, verdict_of
from .verdicts import workbench_review

OR_NOTE = "Or give a note in place of it."


def prove(live, owner, folder, places):
    commands = {check["command"]["text"]: None for _, check in places if check["command"]}
    for command in commands:
        commands[command] = run_of(answer(live, owner, command=command, folder=folder))
    native = any(check["review"] and "run" not in check["review"] for _, check in places)
    session = answer(live, owner, reports=True) if native else {}
    problems = []
    for where, check in places:
        kind = next((name for name in ("command", "review") if check[name]), None)
        if not kind:
            continue
        if kind == "command":
            found, problem = commands[check["command"]["text"]]
        elif "run" in check["review"]:
            found, problem = workbench_review(owner, **check["review"])
        else:
            found, problem = verdict_of(session, check["review"]["name"])
        if problem:
            problems.append(f"{where}: {problem} {OR_NOTE}")
            continue
        check[kind].update(found)
        check["failed"] = found["exit"] != 0 if kind == "command" else not found["ready"]
    if problems:
        raise Failure("\n".join(["Nothing saved, because the proof is missing or unclear:", *problems]))
