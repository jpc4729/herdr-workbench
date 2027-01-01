"""The agents of a session, with their runs and the reports of the reviewers."""

from search_index.fields import field, mapping
from search_index.files import open_file

from . import claude, codex
from .log import finish
from .records import record_of

RUNS = 50  # of one agent, the newest
REPORT, REPORT_START = 4000, 160  # characters of a long report: its end has the verdict, its start the first finding


def agents_of(sid, transcripts, notices, reports):
    """The agents in the order of their first runs. `reports`: also what each reviewer said, which costs a look in a
    transcript."""
    found = {}
    # An agent can also have copies of the turns of the session.
    seen = {turn["id"] for transcript in transcripts if not transcript.agent for turn in transcript.log["turns"]}
    by_call = {transcript.log["call"]: transcript.agent for transcript in transcripts}
    for transcript in transcripts:
        for run in transcript.log["launches"]:
            agent = run["agent"] or by_call.get(run["id"])
            # A refused start has no agent. An agent of Codex can also write to the session, which is no agent.
            if not agent or agent == sid or run["id"] in seen:
                continue
            seen.add(run["id"])
            if run["id"] in notices:
                finish(run, notices[run["id"]])
            known = found.setdefault(agent, {"type": run["type"], "name": run["name"], "runs": [], "transcripts": []})
            known["runs"].append(run)
    for transcript in transcripts:
        if transcript.agent:
            _add_own(found.setdefault(transcript.agent, {"type": "", "name": "", "runs": [], "transcripts": []}),
                     transcript, seen)
    for known in found.values():
        known["runs"].sort(key=lambda run: run["start"])
        if reports and known["type"].rpartition("-")[2] == "reviewer":
            _add_report(known)
    return sorted(map(_shown, found.values()), key=lambda agent: agent["runs"][0]["start"])


def _add_own(known, transcript, seen):
    """Add what the transcript of an agent says of it."""
    log = transcript.log
    turns = []
    for turn in log["turns"]:
        if turn["id"] not in seen:
            seen.add(turn["id"])
            turns.append(turn)
    if turns:
        # They are more exact than what its parent saw.
        known["runs"] = turns if not known["transcripts"] else known["runs"] + turns
    elif not known["runs"]:
        # A workflow starts its agents without a call in the record.
        known["runs"].append({"start": log["start"] or 0, "end": log["end"] if log["complete"] else None,
                              "state": "done" if log["complete"] else "running"})
    known["transcripts"].append(transcript)
    known["type"] = log["type"] or known["type"]
    known["name"] = log["name"] or known["name"]


def _add_report(known):
    """Add its report to the last finished run, never that of another run."""
    run = next((run for run in reversed(known["runs"]) if run["state"] == "done"), None)
    if not run:
        return
    text = next((_answer(transcript) for transcript in known["transcripts"] if transcript.log["answer"]
                 and run["start"] <= transcript.log["answer"][0] <= run["end"]), "")
    if text:
        run["report"] = text if len(text) <= REPORT else f"{text[:REPORT_START]}…{text[-REPORT:]}"


def _shown(known):
    return {"type": known["type"], "name": known["name"], "runs": [
        {name: run[name] for name in ("start", "end", "state", "report") if name in run}
        for run in known["runs"][-RUNS:]]}


def _answer(transcript):
    record = record_at(transcript, transcript.log["answer"][1])
    return field(record.get("payload"), "last_agent_message") or claude.text_of(mapping(record.get("message")))


def output_of(transcript, sid):
    """The output of a finished command, which only the transcript has."""
    record = record_at(transcript, transcript.log["steps"][sid]["record"])
    return claude.output(record, sid, transcript.path) if transcript.tool == "claude" else codex.output(record)


def record_at(transcript, position):
    with open_file(transcript.path) as file:
        file.seek(position)
        return record_of(transcript.tool, file.readline())
