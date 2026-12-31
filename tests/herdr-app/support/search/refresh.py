"""Compare fresh processes on isolated synthetic logs. Run with Apple Python in private scratch.

Pass a trusted workbench-search test binary. --before takes the archived prototype source
folder. --full-size writes about 13 GB to TMPDIR and removes the fixture on exit.
"""

import argparse
import json
import os
import shutil
import sqlite3
import statistics
import subprocess
import tempfile
import time
from contextlib import closing
from pathlib import Path

SID = "12345678-abcd-1234-9876-aabbccddeeff"
READER = Path(__file__).resolve().with_name("reader.py")


def uid(i):
    return f"00000000-0000-0000-0000-{i:012d}"


def line(**record):
    return json.dumps(record, separators=(",", ":")).encode() + b"\n"


def message(text):
    return line(type="event_msg", payload={"type": "user_message", "message": text})


def inputs(folder, full_size):
    # Use the file, session and message counts of the earlier four-tool trial.
    profiles = {}
    for name in ("codex-test", "claude-a", "claude-b", "agy-a", "agy-b", "agy-c", "grok-test"):
        config = folder / "fixtures" / name / "config"
        config.mkdir(parents=True)
        profiles[name] = config
    text = "Search these saved messages for notes about the workbench. " * 9
    codex = profiles["codex-test"]
    for i in range(4050):
        logs = codex / "sessions" / "2026" / f"{i % 12 + 1:02d}" / f"{i % 31 + 1:02d}"
        logs.mkdir(exist_ok=True, parents=True)
        data = line(type="session_meta", payload={"id": uid(i), "cwd": "/repo", "ephemeral": i >= 147})
        if i < 147:
            data += message(text) * (70 + (i < 59))
        (logs / f"{uid(i)}.jsonl").write_bytes(data)
    (codex / "session_index.jsonl").write_bytes(line(id=uid(1), thread_name="Test title"))
    for i in range(451):
        logs = profiles[("claude-a", "claude-b")[i % 2]] / "projects" / str(i % 40)
        logs.mkdir(exist_ok=True, parents=True)
        data = line(type="user", cwd="/repo", message={"content": text},
                    entrypoint="cli" if i < 367 else "sdk")
        (logs / f"{uid(i)}.jsonl").write_bytes(data * (58 + (i < 251) if i < 367 else 1))
    for n, name in enumerate(("agy-a", "agy-b", "agy-c")):
        state = profiles[name] / "antigravity-cli"
        (state / "conversations").mkdir(parents=True)
        with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
            db.execute("""CREATE TABLE conversation_summaries(
                conversation_id, workspace_uris, title, preview, last_modified_time, status,
                not_fully_idle, killed, nesting_depth, parent_conversation_id, step_count)""")
            for i in range(n, 62, 3):
                db.execute("""INSERT INTO conversation_summaries VALUES(
                    ?, '["file:///repo"]', 'Test', '', '2025-10-01', '', 0, 0, ?, '', 1)""",
                           (uid(i), int(i >= 53)))
                if i < 61:
                    (state / "conversations" / f"{uid(i)}.db").touch()
                logs = state / "brain" / uid(i) / ".system_generated/logs"
                logs.mkdir(parents=True)
                data = line(status="DONE", type="USER_INPUT", source="USER_EXPLICIT", content=text)
                (logs / "transcript_full.jsonl").write_bytes(data * (37 + (i < 10)))
            db.commit()
    grok = profiles["grok-test"]
    for i in range(31):
        session = grok / "agent-host/sessions" / uid(i)
        session.mkdir(parents=True)
        (session / "meta.json").write_bytes(line(sessionId=uid(i), workspacePaths=[f"/repo{i%7}"],
                                                 title="Example", updatedAtMs=1800000000000))
    for i in range(7):
        project = grok / "sessions" / f"%2Frepo{i}"
        project.mkdir(parents=True)
        (project / "prompt_history.jsonl").write_bytes(b"".join(
            line(session_id=uid(j), is_bash=False, prompt=text) for j in range(i, 9, 7)))
    if full_size:
        pad_inputs(profiles)
    return "".join(f"{key}\t{path}\n" for key, path in profiles.items())


def pad_inputs(profiles):
    # Match the seven-profile trial's logical source bytes, with valid ignored records.
    # Spread the work across visible sessions so the parser consumes every added line.
    def expand(all_files, chosen, size):
        remaining = size - sum(p.stat().st_size for p in all_files)
        block = b'{"type":"tool_result","content":"' + b"x" * 65499 + b'"}\n'
        for i, path in enumerate(chosen):
            count = remaining // (len(chosen) - i)
            remaining -= count
            with path.open("ab") as target:
                for _ in range(count // len(block)):
                    target.write(block)
                tail = count % len(block)
                if tail:
                    target.write(b" " * (tail - 1) + b"\n")
    codex = profiles["codex-test"]
    expand(codex.rglob("*.jsonl"), [p for p in codex.glob("sessions/*/*/*/*.jsonl")
                                    if p.stem < uid(147)], 7646994690)
    claude = [p for name in ("claude-a", "claude-b") for p in profiles[name].rglob("*.jsonl")]
    expand(claude, [p for p in claude if p.stem < uid(367)], 4421260982)
    agy = [p for name in ("agy-a", "agy-b", "agy-c") for p in profiles[name].rglob("*") if p.is_file()]
    logs = [p for p in agy if p.suffix == ".jsonl"]
    expand(logs, [p for p in logs if p.parents[2].name < uid(53)], 96101513)
    # Only the existence of conversation databases is used by local search.
    for i, path in enumerate(p for p in agy if p.parent.name == "conversations"):
        with path.open("r+b") as db:
            db.truncate(627343360 // 61 + (i < 627343360 % 61))
    for path in (p for p in agy if p.name == "conversation_summaries.db"):
        with closing(sqlite3.connect(path)) as db:
            db.execute("CREATE TABLE padding AS SELECT zeroblob(2100000)")
            db.commit()
    grok = [p for p in profiles["grok-test"].rglob("*") if p.is_file()]
    with grok[0].open("ab") as dest:
        dest.write(b" " * (37195 - sum(p.stat().st_size for p in grok)))


def create_log(path):
    header = line(type="session_meta", payload={"id": SID, "cwd": "/repo"}) + message("start")

    def padding(length):
        prefix = b'{"type":"response_item","payload":{"type":"function_call_output","output":"'
        return prefix + b"x" * (length - len(prefix) - 4) + b'"}}\n'

    block = padding(8192) * 128
    with path.open("xb") as log:
        log.write(header + padding(8192 - len(header)) + block[8192:])
        for _ in range(99):
            log.write(block)
    assert path.stat().st_size == 100 * 1024 * 1024


def setup(folder, options):
    manifest = inputs(folder, options.full_size)
    paths = [p for p in (folder / "fixtures").rglob("*") if p.is_file()]
    print("sources", len(paths), "bytes", sum(p.stat().st_size for p in paths), flush=True)
    assert len(paths) == 4666
    apps = {}
    for name in (("rust", "fresh2", "new") if options.before else ("rust", "new")):
        root = folder / name
        cache = root / "cache/workbench-search"
        cache.mkdir(parents=True)
        (root / "profiles").write_text(manifest)
        if name == "rust":
            binary = root / "bin/workbench-search"
            binary.parent.mkdir()
            shutil.copyfile(options.rust, binary)
            binary.chmod(0o700)
            fake = binary.parent / "workbench"
            fake.write_text('#!/bin/sh\n[ "$1" = --recovery-accounts ] || exit 64\n'
                            'exec /bin/cat "$WORKBENCH_ROOT/profiles"\n')
            fake.chmod(0o700)
            apps[name] = ([binary], cache / "index.sqlite3")
        else:
            script = READER if name == "new" else folder / "proto2.py"
            if name == "fresh2":
                for source in ("proto2", "build2", "parse2"):
                    shutil.copyfile(options.before / f"{source}.py.txt", folder / f"{source}.py")
                (folder / "profiles").write_text(manifest)
            apps[name] = (["/usr/bin/python3", "-I", "-S", "-B", script], cache / "trial.sqlite3")
    return apps


def benchmark(folder, apps):
    home = folder / "home"
    home.mkdir()
    (folder / "empty").mkdir()
    log = folder / "fixtures/codex-test/config/sessions/trial.jsonl"
    request = json.dumps({"op": "refresh", "stage": "main"}).encode()

    failures = []

    def run(phase, count, expected, limit=None):
        times = {name: [] for name in apps}
        names = list(apps)
        for i in range(count):
            if phase == "append":
                with log.open("ab") as f:
                    f.write(message(f"added {i}"))
            for name in names:
                env = {"HOME": str(home), "WORKBENCH_ROOT": str(folder / name),
                           "PATH": str(folder / "empty"), "TMPDIR": str(folder)}
                command, db = apps[name]
                start = time.perf_counter()
                result = subprocess.run(command, input=request, capture_output=True, env=env, cwd=home,
                                        timeout=600, check=True)
                times[name].append((time.perf_counter() - start) * 1000)
                assert not result.stderr, (name, result.stderr)
                assert json.loads(result.stdout).get("changed") is expected, (name, result.stdout)
                if phase == "append":
                    with closing(sqlite3.connect(db.as_uri() + "?immutable=1", uri=True)) as con:
                        texts = con.execute("SELECT text FROM messages WHERE key=? ORDER BY at",
                                            ("codex-test:" + SID,)).fetchall()
                        assert texts == [("start",)] + [(f"added {j}",) for j in range(i + 1)]
            names.append(names.pop(0))
        for name, samples in times.items():
            misses = sum(t >= limit for t in samples) if limit else "-"
            if name == "new" and limit and misses:
                failures.append(phase)
            print(phase, name, count, f"median {statistics.median(samples):.1f} ms",
                  f"max {max(samples):.1f} ms", "misses", misses, flush=True)

    run("first", 1, True)
    run("unchanged", 15, False, 300)
    create_log(log)
    run("create", 1, True)
    run("append", 9, True, 1000)
    log.unlink()
    run("remove", 1, True)
    prior = None
    for name, (_, path) in apps.items():
        with closing(sqlite3.connect(path.as_uri() + "?immutable=1", uri=True)) as con:
            assert con.execute("PRAGMA quick_check").fetchone() == ("ok",)
            rows = con.execute("SELECT * FROM sessions ORDER BY key").fetchall()
            messages = con.execute("SELECT * FROM messages ORDER BY key,at").fetchall()
            print(name, len(rows), len(messages), sum(len(m[3]) for m in messages), flush=True)
            assert (len(rows), len(messages)) == (598, 33866)
            assert prior is None or prior == (rows, messages)
            prior = rows, messages
    assert not failures, failures


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("rust", type=Path)
    parser.add_argument("--before", type=Path)
    parser.add_argument("--full-size", action="store_true")
    options = parser.parse_args()
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp).resolve()
        if options.full_size and shutil.disk_usage(folder).free < 20 * 1024**3:
            raise OSError("The full-size trial needs 20 GiB of free space")
        benchmark(folder, setup(folder, options))
