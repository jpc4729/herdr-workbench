"""The files of a run: its rounds, turns and messages.

Each start of a task is a new attempt, and each message starts a new round of
that attempt. Each round has its own report file,
`logs/<name>.a<attempt>.r<round>.md`. The label `attempt` and the file
`logs/<name>.rounds.json` give a worker's current round. `logs/handled.json`
keeps the hash of each report that the coordinator handled, and
`logs/failed-starts.json` the failed starts of each task. A worker can write
a short note to `logs/<name>.progress.md`. `logs/<name>.turns.json` keeps the
turn that hc confirmed at a send, and `logs/<name>.a<attempt>.resume` the one
resume of an attempt. `logs/<name>.a<attempt>.r<round>.unconfirmed` names the
message of a send that hc did not confirm and the worker's turn before it.
`logs/<name>.a<attempt>.last-stall` names the stall that got its last notice, and
`logs/<name>.a<attempt>.silent-start` the terminal whose silent start did.
`logs/<name>.a<attempt>.reviewer.json` identifies the session that asked for the review.
`logs/<name>.a<attempt>.owns.json` holds the paths that an attempt owns, and
`logs/acked-work.json` the state of those paths at the ack of each report.
`logs/<name>.a<attempt>.brief-told` holds the hash of the brief at the last
message to an attempt. A worker with the label `handoff` or `keep` belongs to
the user. The lock of `herd.py wait` is in the shared `herdr-core/locks` directory.
The first start creates `logs/run.md` as a marker for safe cleanup.
"""

import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

from .failure import fail
from .names import RUN_ID
from .terminals import attempt_of, task_name

BRIEF_HASH_LENGTH = 8
FAILED_STARTS = "failed-starts.json"
ACKED_WORK = "acked-work.json"


def run_folder(text, *, cleaning=False):
    folder = Path(text).resolve()
    if not RUN_ID.fullmatch(folder.name):
        fail(
            f"the run folder's name has a character outside A-Z a-z 0-9 . _ -: {folder}"
        )
    logs = folder / "logs"
    if not logs.is_dir():
        fail(f"the run folder does not exist or has no logs folder: {folder}")
    # Clean lists links as blockers instead, along with any active workers.
    if not cleaning and (logs.is_symlink() or any(p.is_symlink() for p in logs.iterdir())):
        fail(f"the run must have its own logs directory without links: {logs}")
    return folder


def read_json(path):
    """A JSON object from a file that herd.py writes, or {} if there is no file."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except ValueError:
        raise ValueError(f"not valid JSON: {path}")
    if isinstance(data, dict):
        return data
    raise ValueError(f"not a JSON object: {path}")


def write_json(path, data):
    """Replace the file in one step, so that a reader never sees half of it."""
    temporary = path.with_name(f"{path.name}.tmp")
    with temporary.open("x", encoding="utf-8") as file:
        json.dump(data, file)
    temporary.replace(path)


def rounds_file(logs, name):
    return logs / f"{name}.rounds.json"


def rounds(logs, name):
    """The current round of each attempt of a task, as {attempt: round}."""
    path = rounds_file(logs, name)
    try:
        return {int(attempt): int(number) for attempt, number in read_json(path).items()}
    except (TypeError, ValueError):
        raise ValueError(f"invalid rounds file: {path}")


@dataclass(frozen=True)
class Round:
    """One worker's turn and files. A send or resume advances its round, a restart its attempt."""

    logs: Path
    name: str
    attempt: int
    number: int

    @classmethod
    def current(cls, logs, terminal):
        name, attempt = task_name(terminal), attempt_of(terminal)
        return cls(logs, name, attempt, rounds(logs, name).get(attempt, 1))

    def next(self):
        return Round(self.logs, self.name, self.attempt, self.number + 1)

    def report(self, number=None):
        # hc does not tell when a turn started. A separate file keeps old reports out of new rounds.
        number = self.number if number is None else number
        return self.logs / f"{self.name}.a{self.attempt}.r{number}.md"

    @property
    def turns(self):
        return self.logs / f"{self.name}.turns.json"

    @property
    def told_brief(self):
        return self.logs / f"{self.name}.a{self.attempt}.brief-told"

    @property
    def unconfirmed(self):
        return self.report().with_suffix(".unconfirmed")

    def record(self):
        current = rounds(self.logs, self.name)
        current[self.attempt] = self.number
        write_json(rounds_file(self.logs, self.name), dict(sorted(current.items())))

    def record_message(self):
        """A delivered message starts a round and tells the worker about the current brief."""
        self.record()
        self.told_brief.write_text(brief_hash(self.logs, self.name), encoding="utf-8")

    def record_turn(self, turn):
        """The turn hc gave at delivery, or zero for the new terminal of a resume."""
        data = read_json(self.turns)
        data[str(self.attempt)] = {"round": self.number, "turn": turn}
        write_json(self.turns, data)

    def record_resume(self):
        self.record_message()
        self.record_turn(0)

    def has_user_turns(self, terminal):
        """More turns than the coordinator sent. A background job can also add a turn,
        so this hint never changes a next step, slot or stop.
        """
        if terminal["state"] != "live":
            return False
        # hc counts a turn on leaving working. Each round adds one turn, even after
        # an interrupt. Without a delivery record the terminal started at zero in round one.
        entry = read_json(self.turns).get(str(self.attempt), {"round": 1, "turn": 0})
        if not isinstance(entry, dict) or not all(isinstance(entry.get(key), int) for key in ("round", "turn")):
            raise ValueError(f"invalid turns file: {self.turns}")
        expected = entry["turn"] + self.number - entry["round"] + 1
        return terminal["turn"] > expected

    def brief_changed(self, terminal):
        told = first_line(self.told_brief) or terminal["labels"].get("brief")
        return brief_hash(self.logs, self.name) != told

    def unconfirmed_message(self, terminal):
        """The file of an unconfirmed send while the screen can still show its delivery.
        After a new turn a second send could give the worker the same work twice.
        """
        try:
            lines = self.unconfirmed.read_text(encoding="utf-8").splitlines()
        except OSError:
            return None
        return lines[0] if lines[1:] == [str(terminal["turn"])] else None


def write_message(logs, name, text):
    """Write the text to the next free `<name>.msg.<n>.md`. Return (n, path)."""
    pattern = re.compile(rf"{re.escape(name)}\.msg\.([0-9]+)\.md")
    used = [
        int(found[1])
        for path in logs.glob(f"{name}.msg.*.md")
        if (found := pattern.fullmatch(path.name))
    ]
    number = max(used, default=0) + 1
    path = logs / f"{name}.msg.{number}.md"
    with open(path, "x", encoding="utf-8") as file:
        file.write(text)
    return number, path


def first_line(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            return file.readline().strip()
    except OSError:
        return None


def digest(path):
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError:
        return None


def brief_hash(logs, name):
    return (digest(logs / f"{name}.brief.md") or "missing")[:BRIEF_HASH_LENGTH]


def has_ledger(folder):
    ledger = folder / "logs/run.md"
    return ledger.is_file() and not ledger.is_symlink() and not ledger.parent.is_symlink()


def holds(folder, run):
    """Whether a run is the folder, lies in it or shares its logs."""
    if not run or not os.path.isabs(run):
        return False
    path = Path(run)
    logs = path / "logs"
    if logs.exists() and logs.samefile(folder / "logs"):
        return True
    return any(
        place == folder or (place.exists() and os.path.samefile(place, folder))
        for place in (path, *path.parents)
    )
