"""The last line of a review, and the report of a Workbench reviewer."""

import json
import os
import re
from pathlib import Path

from saved_sets import saver
from search_index.files import open_file, small_record

from .form import FILE_BYTES

VERDICTS = re.compile(r"(?:^|\n)VERDICT: (ready|not ready) \| (.+)$")


def workbench_review(owner, name, run):
    """Only herd.py knows the latest attempt and round. A message starts a round even before it has a report."""
    logs = Path(run) / "logs"
    rounds = logs / f"{name}.rounds.json"
    try:
        with open_file(rounds) as file:
            numbers = json.loads(file.read(FILE_BYTES))
            start = os.fstat(file.fileno()).st_mtime_ns
        attempt = max(map(int, numbers))
        number = numbers[str(attempt)]
        if attempt < 1 or any(type(n) is not int or n < 1 for n in numbers.values()):
            raise ValueError
        if not saver.owns(owner, small_record(logs / f"{name}.a{attempt}.reviewer.json")):
            return None, "this Workbench reviewer belongs to another session."
        with open_file(logs / f"{name}.a{attempt}.r{number}.md") as file:
            end = os.fstat(file.fileno()).st_mtime_ns
            data = file.read(FILE_BYTES + 1)
        if len(data) > FILE_BYTES or end < start or small_record(rounds) != numbers:
            raise ValueError
        # A send writes its message before it records the round.
        next_message = 1 + sum(n - 1 for n in numbers.values())
        if os.path.lexists(logs / f"{name}.msg.{next_message}.md"):
            raise ValueError
        said = data.decode()
    except (OSError, ValueError, TypeError, KeyError, RecursionError):
        return None, "cannot read the latest report of this Workbench reviewer. Check the run folder and wait for the report."
    if re.search(r"(?m)^[#*_`> -]*Waiting:", said):
        return None, "this reviewer has not finished."
    return verdict(said, start // 1_000_000, end // 1_000_000)


def verdict(said, start, at):
    said = said.strip()
    if found := VERDICTS.search(said):
        report = said[:found.start()].strip()
        if len(report) > 4160:
            report = f"{report[:160]}…{report[-4000:]}"
        return {"start": start, "at": at, "ready": found[1] == "ready", "reason": found[2], "report": report}, ""
    return None, "the last report of this agent does not end with a line `VERDICT: ready | reason` or `VERDICT: not ready | reason`."
