"""Fake sessions in the numbers and sizes of a real install: 598 in the search, with 33,866 messages."""

import json
import random
import sqlite3
from contextlib import closing

PROFILES = ("codex-regular", "claude-default", "claude-team1", "agy-default", "agy-1", "agy-2", "grok-default")
SESSIONS, MESSAGES = 598, 33_866
LOG = "12345678-abcd-1234-9876-aabbccddeeff"
LETTERS = "etaoinshrdlucmfw"
COMMON = "the a to and of in is it for that this on with as be not".split()


def uid(number):
    return f"00000000-0000-0000-0000-{number:012d}"


def line(**record):
    return json.dumps(record, separators=(",", ":")).encode() + b"\n"


def codex_message(text):
    return line(type="event_msg", payload={"type": "user_message", "message": text})


def texts():
    """Messages of about 500 characters. A few words are in most of them and most words in few, as in a language."""
    chance = random.Random(1)
    words = ["".join(chance.choices(LETTERS, k=chance.randint(3, 11))) for _ in range(30_000)]
    while True:
        text = [chance.choice(COMMON) if chance.random() < 0.4 else words[int(chance.paretovariate(0.6)) % len(words)]
                for _ in range(85)]
        for word, share in ("search", 0.1), ("workbench", 0.2), ("session history", 0.02):
            if chance.random() < share:
                text[chance.randrange(len(text))] = word
        yield " ".join(text)


def write(home, full_size):
    """All the logs. The full size is about 13 GB, most of it records that have no message."""
    text = texts()
    _codex(home.config("codex-regular"), text)
    _claude([home.config(name) for name in PROFILES[1:3]], text)
    for number, name in enumerate(PROFILES[3:6]):
        _antigravity(home.config(name) / "antigravity-cli", number, text)
    _grok(home.config("grok-default"), text)
    if full_size:
        _pad(home)


def _codex(config, text):
    for i in range(4050):
        folder = config / f"sessions/2026/{i % 12 + 1:02d}/{i % 31 + 1:02d}"
        folder.mkdir(exist_ok=True, parents=True)
        shown = i < 147
        data = [line(type="session_meta", payload={"id": uid(i), "cwd": "/repo", "ephemeral": not shown})]
        data += [codex_message(next(text)) for _ in range((70 + (i < 59)) * shown)]
        (folder / f"{uid(i)}.jsonl").write_bytes(b"".join(data))
    (config / "session_index.jsonl").write_bytes(line(id=uid(1), thread_name="Test title"))


def _claude(configs, text):
    for i in range(451):
        folder = configs[i % 2] / f"projects/{i % 40}"
        folder.mkdir(exist_ok=True, parents=True)
        shown = i < 367
        (folder / f"{uid(i)}.jsonl").write_bytes(b"".join(
            line(type="user", cwd="/repo", message={"content": next(text)}, entrypoint="cli" if shown else "sdk")
            for _ in range(58 + (i < 251) if shown else 1)))


def _antigravity(state, number, text):
    (state / "conversations").mkdir(parents=True)
    with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
        db.execute("""CREATE TABLE conversation_summaries(conversation_id, workspace_uris, title, preview,
            last_modified_time, status, not_fully_idle, killed, nesting_depth, parent_conversation_id, step_count)""")
        for i in range(number, 62, 3):
            db.execute("INSERT INTO conversation_summaries VALUES(?, '[\"file:///repo\"]', 'Test', '', '2025-10-01', "
                       "'', 0, 0, ?, '', 1)", (uid(i), int(i >= 53)))
            if i < 61:
                (state / f"conversations/{uid(i)}.db").touch()
            logs = state / f"brain/{uid(i)}/.system_generated/logs"
            logs.mkdir(parents=True)
            (logs / "transcript_full.jsonl").write_bytes(b"".join(
                line(status="DONE", type="USER_INPUT", source="USER_EXPLICIT", content=next(text))
                for _ in range(37 + (i < 10))))
        db.commit()


def _grok(config, text):
    for i in range(31):
        folder = config / "agent-host/sessions" / uid(i)
        folder.mkdir(parents=True)
        (folder / "meta.json").write_bytes(line(sessionId=uid(i), workspacePaths=[f"/repo{i % 7}"], title="Example",
                                                updatedAtMs=1_800_000_000_000))
    for i in range(7):
        folder = config / f"sessions/%2Frepo{i}"
        folder.mkdir(parents=True)
        (folder / "prompt_history.jsonl").write_bytes(b"".join(
            line(session_id=uid(j), is_bash=False, prompt=next(text)) for j in range(i, 9, 7)))


def _pad(home):
    """Add tool results to the shown sessions, which a refresh has to read past."""
    codex = home.config("codex-regular").glob("sessions/*/*/*/*.jsonl")
    _expand([path for path in codex if path.stem < uid(147)], 7_646_994_690)
    claude = [path for name in PROFILES[1:3] for path in home.config(name).glob("projects/*/*.jsonl")]
    _expand([path for path in claude if path.stem < uid(367)], 4_421_260_982)
    agy = [path for name in PROFILES[3:6] for path in home.config(name).glob("antigravity-cli/brain/*/*/*/*.jsonl")]
    _expand([path for path in agy if path.parents[2].name < uid(53)], 96_101_513)


def _expand(paths, size):
    size -= sum(path.stat().st_size for path in paths)
    record = b'{"type":"tool_result","content":"' + b"x" * 65_499 + b'"}\n'
    for path in paths:
        with path.open("ab") as log:
            log.writelines([record] * (size // len(paths) // len(record)))


def large_log(home):
    """A Codex log of 100 MB, almost all of it the output of tools."""
    path = home.config("codex-regular") / "sessions/large.jsonl"
    output = line(type="response_item", payload={"type": "function_call_output", "output": "x" * 8_000})
    with path.open("xb") as log:
        log.write(line(type="session_meta", payload={"id": LOG, "cwd": "/repo"}) + codex_message("start"))
        log.writelines([output] * (100_000_000 // len(output)))
    return path
