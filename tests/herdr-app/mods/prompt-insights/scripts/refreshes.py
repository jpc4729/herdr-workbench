"""Check what a later refresh of insights.py reads and keeps: gone, moved, new and damaged logs, a stop and two at once."""

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import NOW, STOP, at, claude, codex, codex_item, codex_prompt, codex_usage, day, named, put, reply, result, run, some

# A refresh with another program between its list of the logs and its reads.
MEANWHILE = """
import runpy, sys
sys.argv = sys.argv[1:]
started = runpy.run_path(sys.argv[0], run_name="started")
from token_counts import refresh
scan = refresh.scan_changed
def meanwhile(*args):
    from pathlib import Path
    old, new = map(Path, sys.argv[1:])
    new.parent.mkdir(exist_ok=True)
    old.rename(new)
    return scan(*args)
refresh.scan_changed = meanwhile
print(started["main"](["refresh"])["unread"])
"""


def test_later_runs(home):
    """A later run starts at the day before the last one, and adds to what is gone."""
    projects = home.path / "accounts/claude-default/.claude/projects/p"
    layout = home.path / "projects/acme/shop"
    (layout / "main").mkdir(parents=True)
    home.git(layout / "main", "init", "-q")
    home.commit(layout / "main", at(9, "10:00:00"), "docs: a")
    home.git(layout / "main", "worktree", "add", "-q", str(layout / "feat-a"))
    sub = home.path / "demo/sub"
    sub.mkdir(parents=True)
    home.git(sub.parent, "init", "-q")

    def session(name, *ago, cwd=layout / "feat-a"):
        lines = [part for n in ago for part in (
            claude("user", at(n, "00:00:00"), "Go.", uuid=f"{name}-{n}", cwd=str(cwd)), reply(at(n, "00:00:01"), f"{name}-{n}", 10, cwd=str(cwd)))]
        return put(projects / f"{name}.jsonl", lines)

    def requests():
        return {row["day"]: row["requests"] for row in home.ask("report", "--project", "acme/shop")["days"] if row["requests"]}

    first = session("a", 6, 1, 0)
    session("sub", 1, cwd=sub)
    home.ask("refresh")
    assert requests() == {day(6): 1, day(1): 1, day(0): 1}
    assert {row["name"] for row in home.ask("report")["by"]["project"]} == {"acme/shop", "demo"}
    # The folders are gone. A known one keeps its project, and a new one gets it from the layout.
    shutil.rmtree(layout)
    shutil.rmtree(sub.parent)
    first.unlink()
    session("b", 6, 1)
    session("c", 1, cwd=layout / "feat-b")
    home.ask("refresh")
    # Day 6 of b is not read. On day 1, b and c are more than the one request of a.
    assert requests() == {day(6): 1, day(1): 2, day(0): 1}, requests()
    assert {row["name"] for row in home.ask("report")["by"]["project"]} == {"acme/shop", "demo"}
    # With no cache, the next run reads all history again and finds b and d on day 6.
    session("d", 6)
    home.ask("refresh")
    assert requests()[day(6)] == 1
    (home.store / "sessions.json").write_text("damaged")
    home.ask("refresh")
    assert requests()[day(6)] == 2, requests()
    # A refresh long ago leaves more days to read.
    usage = json.loads(home.saved())
    usage["through"] = day(4)
    (home.store / "usage.json").write_text(json.dumps(usage))
    session("e", 6, 5, 3)
    home.ask("refresh")
    assert (requests()[day(5)], requests()[day(3)], requests()[day(6)]) == (1, 1, 2), requests()


def test_open_prompt(home):
    """A prompt with no reply yet moves to the model that answers it, and counts once."""
    lines = [
        claude("user", at(1, "10:00:00"), "Go.", uuid="p1"), reply(at(1, "10:01:00"), "r1", 1),
        claude("user", at(1, "10:02:00"), "Undo that.", uuid="p2"), reply(at(1, "10:03:00"), "r2", 1, model="claude-fable-5-2"),
    ]
    for shown in (1, 2, 3, 4):
        put(home.path / "accounts/claude-default/.claude/projects/p/s.jsonl", lines[:shown])
        home.ask("refresh")
    report = home.ask("report")
    assert (report["total"]["turns"], report["total"]["corrections"]) == (2, 1), report["total"]
    assert {row["name"]: (row["turns"], row["corrections"]) for row in report["by"]["model"]} == {
        "claude-opus-5-5": (1, 0), "claude-fable-5-2": (1, 1)
    }, report["by"]["model"]


def test_late_fix(home):
    """A fix can come after the last refresh of the day of its feature, and a rebase moves no feature."""
    repo = home.path / "shop"
    repo.mkdir()
    home.git(repo, "init", "-q")
    home.commit(repo, at(3, "12:00:00"), "feat: a")
    put(home.path / "accounts/claude-default/.claude/projects/p/s.jsonl", [claude("user", at(4, "12:00:00"), "Go.", uuid="p", cwd=str(repo)), reply(at(0, "00:00:00"), "r", 1)])
    home.ask("refresh")
    some(named(home.ask("report")["by"]["project"], "shop"), requests=1, input=1, cache_read=20, cache_write=300, output=1, sessions=1, turns=1, features=1)
    home.commit(repo, at(1, "11:00:00"), "fix: a")
    # Each of these characters ends a line for Python, and none does for Git.
    home.commit(repo, at(1, "12:00:00"), "docs: a \u2028\tfix: secret words \r\tfix: more")
    home.git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "rebase", "--root", "--force-rebase")
    home.ask("refresh")
    total = home.ask("report")["total"]
    assert (total["features"], total["fixed"]) == (1, 1), total


def test_read_again(home):
    """Another time zone, a new repo and a fork do not count the same work again."""
    projects, web = home.path / "accounts/claude-default/.claude/projects/p", home.path / "code/app/web"
    web.mkdir(parents=True)
    old = [
        claude("user", at(5, "10:00:00"), "Go.", uuid="p1", cwd=str(web)), reply(at(5, "10:01:00"), "r1", 1),
        claude("user", at(5, "10:02:00"), STOP, uuid="i1"), claude("user", at(5, "10:03:00"), STOP, uuid="i2"),
    ]
    parent = put(projects / "parent.jsonl", old)
    home.ask("refresh")
    # The totals start again, but the cache stays.
    (home.store / "usage.json").unlink()
    os.utime(parent, (NOW.timestamp() - 5 * 86400,) * 2)
    put(projects / "s.jsonl", [claude("user", at(1, "23:00:00"), "Go.", uuid="p2", cwd=str(web)), reply(at(1, "23:01:00"), "r2", 1)])
    home.ask("refresh")
    before = home.ask("report")
    counts = ("requests", "turns", "interruptions", "sessions")
    assert [before["total"][name] for name in counts] == [2, 2, 2, 2], before["total"]

    home.env["TZ"] = "Asia/Tokyo"
    home.git(web.parent, "init", "-q")
    forked = [json.dumps({**json.loads(line), "forkedFrom": {"sessionId": "parent"}}) for line in old]
    put(projects / "fork.jsonl", [*forked, claude("user", at(0, "00:00:00"), "On.", uuid="p3", cwd=str(web)), reply(at(0, "00:00:01"), "r3", 1)])
    home.ask("refresh")
    after = home.ask("report")
    assert after["period"] == before["period"], after["period"]
    assert [after["total"][name] for name in counts] == [3, 3, 2, 3], after["total"]
    assert [row["name"] for row in after["by"]["project"]] == ["web"], after["by"]["project"]
    assert [row["id"] for row in after["sessions"]] == ["parent"], after["sessions"]
    # A rebuilt cache changes no name, and the totals hold no path.
    (home.store / "sessions.json").unlink()
    shutil.rmtree(web.parent)
    home.ask("refresh")
    again = home.ask("report")
    assert (again["total"], again["by"]["project"]) == (after["total"], after["by"]["project"]), again
    assert str(home.path) not in home.saved().decode()


def test_moved_session(home):
    """A session that Codex archives keeps its earlier days."""
    name = "rollout-2026-11-01T00-00-00-m.jsonl"
    lines = [codex_prompt(at(5, "10:00:00"), "u1", "Go."), codex_usage(at(5, "10:01:00"), "q1", 7)]
    lines += [codex("event_msg", at(5, f"10:0{n}:00"), type="turn_aborted", turn_id=f"t{n}", reason="interrupted") for n in (2, 3)]
    path = put(home.path / "accounts/codex-default/.codex/sessions" / name, [*lines, codex_prompt(at(1, "10:00:00"), "u2", "On."), codex_usage(at(1, "10:01:00"), "q2", 7)])
    home.ask("refresh")
    before = home.ask("report")["sessions"]
    assert [row["reasons"] for row in before] == [[{"kind": "interruptions", "count": 2}]], before
    (home.path / "accounts/codex-default/.codex/archived_sessions").mkdir()
    path.rename(home.path / "accounts/codex-default/.codex/archived_sessions" / name)
    home.ask("refresh")
    assert home.ask("report")["sessions"] == before


def output(home):
    return home.ask("report")["total"]["output"]


def old_log(home, name, out, ago=6):
    """A log that only a full read finds."""
    path = home.codex(name, [codex_usage(at(ago, "10:00:00"), name, out)])
    os.utime(path, (1, 1))
    return path


def test_moved_while_reading(home):
    """Codex can archive a session after the refresh listed it. The next one finds it, and later ones do not read all again."""
    home.ask("refresh")
    path = home.codex("moved", [codex_usage(at(4, "10:00:00"), "q", 7)])
    archived = home.config("codex-default") / "archived_sessions" / path.name
    for lost in (False, True):
        done = subprocess.run([sys.executable, "-ISB", "-c", MEANWHILE, home.command()[2], path, archived], env=home.env, capture_output=True, text=True, check=True)
        assert (done.stdout, done.stderr) == ("1\n", ""), done
        os.utime(archived, (1, 1))
        if lost:
            archived.unlink()
        assert home.ask("refresh")["unread"] == 0 and output(home) == 7
        late = old_log(home, "late", 100)
        assert home.ask("refresh")["unread"] == 0 and output(home) == 7, "a short refresh"
        late.unlink()
        if not lost:
            archived.rename(path)
            os.utime(path)
    # A log that was damaged and then moved is new at its next place too.
    broken = home.codex("broken", [codex_usage(at(5, "10:00:00"), "b", 5)])
    broken.chmod(0)
    assert home.ask("refresh")["unread"] == 1 and output(home) == 7
    broken.chmod(0o600)
    os.utime(broken, (1, 1))
    broken.rename(archived)
    assert home.ask("refresh")["unread"] == 0 and output(home) == 12


def test_odd_records(home):
    """A field with another type than ever costs only itself: no error, no unread log and nothing of the other logs."""
    ts, odd = at(1, "10:00:00"), ({"a": [1]}, ["x"], 5, 1.5, -1, True, "\ud800", float("inf"))
    claude_log = [claude("user", ts, "Go.", uuid="p", cwd="/gone"), reply(ts, "r", 1, "c", uuid="a", cwd="/gone"), result(ts, "c", uuid="e", toolDenialKind="x"),
                  claude("user", ts, [{"type": "text", "text": "Go."}]), json.dumps({"type": "ai-title", "aiTitle": "T"}),
                  json.dumps({"type": "attachment", "timestamp": ts, "attachment": {"prompt": "Later.", "origin": {"kind": "human"}}}),
                  json.dumps({"type": "system", "subtype": "compact_boundary", "timestamp": ts, "uuid": "k"}),
                  reply(ts, "s", 1, cwd="/gone", forkedFrom={"sessionId": "x"})]
    split = json.loads(reply(ts, "t", 1))
    split["message"]["usage"]["cache_creation"] = {"ephemeral_5m_input_tokens": 1, "ephemeral_1h_input_tokens": 1}
    claude_log.append(json.dumps(split))
    codex_log = [codex("session_meta", ts, id="x", cwd="/gone", agent_role="r", source={"subagent": {"thread_spawn": {"agent_role": "w"}}}),
                 codex("session_meta", ts, id="y"), codex("turn_context", ts, effort="high", model="m"), codex_prompt(ts, "u", "Go."),
                 codex("event_msg", ts, type="user_message", id="v", message="Go."), codex("response_item", ts, type="message", role="user", id="w", content="Go."),
                 codex_item(ts, "CommandExecution", id="c", status="failed"), codex_usage(ts, "q", 1), codex("compacted", ts, window_id="w"),
                 codex("event_msg", ts, type="turn_aborted", turn_id="t", reason="interrupted")]

    def changed(value):
        """The value with each odd one at each place in it."""
        yield from odd
        places = list(value.items()) if isinstance(value, dict) else list(enumerate(value)) if isinstance(value, list) else ()
        for key, inner in places:
            for other in changed(inner):
                copy = value.copy()
                copy[key] = other
                yield copy

    count = 0
    for kind, log in (("claude", claude_log), ("codex", codex_log)):
        for at_line, line in enumerate(log):
            for row in changed(json.loads(line)):
                count += 1
                # Each one is in a log of its own, with a good record after it.
                last = reply(ts, f"good{count}", 1000) if kind == "claude" else codex_usage(ts, f"good{count}", 1000)
                getattr(home, kind)(f"{count}", [*log[:at_line], json.dumps(row), *log[at_line + 1:], last])
    home.claude("deep", ["[" * 100_000, reply(ts, "deep", 1000)])
    assert home.ask("refresh")["unread"] == 0
    report = home.ask("report")
    assert report["total"]["output"] // 1000 == count + 1 > 800, (count, report["total"])
    assert "Infinity" not in home.saved().decode()
    old_log(home, "late", 5000)
    home.ask("refresh")
    assert home.ask("report")["total"] == report["total"], "a short refresh"


def test_clock_ahead(home):
    """What came after a refresh with a clock that was ahead counts."""
    home.ask("refresh")
    usage = json.loads(home.saved())
    (home.store / "usage.json").write_text(json.dumps({**usage, "through": day(-10)}))
    old_log(home, "since", 7, ago=4)
    assert home.ask("refresh") == {"through": day(0), "unread": 0} and output(home) == 7


def test_other_folder(home):
    """Another folder under the name of an old account can have old logs."""
    home.ask("refresh")
    other = home.path.parent / "other-claude"
    log = put(other / "projects/p/s.jsonl", [reply(at(6, "10:00:00"), "r", 7)])
    os.utime(log, (1, 1))
    shutil.rmtree(home.config("claude-b"))
    (home.config("claude-b").parent / ".linked").write_text(str(other))
    home.ask("refresh")
    assert output(home) == 7


def test_reasons(home):
    for args, reason in (
        (["report", "--days", "-1"], "Use 1 to 3660 days, or 0 for all."),
        (["report", "--from", day(1)], "Use --days, or --from and --to together."),
        (["report", "--from", day(0), "--to", day(1)], "Use a period of 1 to 3660 days."),
        (["report", "--from", "x", "--to", day(1)], "Argument --from: use a date such as 2026-12-31."),
    ):
        assert home.fail(*args) == reason, args
    # Damaged totals can hold days that nothing can rebuild.
    home.ask("refresh")
    for text, reason in (('{"days"', "damaged"), ('{"version":2,"days":{}}', "Another version")):
        (home.store / "usage.json").write_text(text)
        for command in ("refresh", "report"):
            assert reason in home.fail(command)
        assert home.saved().decode() == text


def test_two_and_a_stop(home):
    """Two windows can count at once, and a stop at any moment loses and repeats nothing."""
    # Enough for more than one process.
    for name in range(4):
        home.claude(f"s{name}", [claude("user", at(1, "10:00:00"), "Go.", uuid=f"p{name}"), result(at(1, "10:00:30"), "x" * 12_000_000), reply(at(1, "10:01:00"), f"r{name}", 1)])
    expected = {"requests": 4, "input": 4, "cache_read": 80, "cache_write": 1200, "output": 4, "sessions": 4, "turns": 4}
    for wait in (0.05, 0.1, 0.15, 0.2, 0.3):
        run = subprocess.Popen(home.command("refresh"), env=home.env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(wait)
        run.kill()
        run.wait()
        assert home.ask("report")["total"]["requests"] in (0, 4)
    runs = [subprocess.Popen(home.command("refresh"), env=home.env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(3)]
    assert [(run.communicate()[1], run.returncode) for run in runs] == [(b"", 0)] * 3
    some(home.ask("report")["total"], **expected)
    # Half a file from a stop during a save is not read, and the next save replaces it.
    (home.store / "usage.json-part").write_text('{"days"')
    home.ask("refresh")
    some(home.ask("report")["total"], **expected)
    # A stop between the two saves: the newer totals, with the cache from before.
    cache = (home.store / "sessions.json").read_bytes()
    home.claude("late", [reply(at(1, "11:00:00"), "late", 1)])
    home.ask("refresh")
    (home.store / "sessions.json").write_bytes(cache)
    home.ask("refresh")
    assert home.ask("report")["total"]["requests"] == 5


def test_same_logs(home):
    """A log with the same time and size is not read again. A changed one is, and so are all after an update of the program."""
    path = home.claude("s", [reply(at(1, "10:00:00"), "r", 1)])
    other = home.claude("t", [reply(at(1, "10:00:00"), "t", 1)])
    home.ask("refresh")
    kept = (home.store / "scans").read_bytes()
    home.ask("refresh")
    assert (home.store / "scans").read_bytes() == kept
    with path.open("a") as file:
        file.write(reply(at(1, "10:01:00"), "r2", 5) + "\n")
    home.ask("refresh")
    some(home.ask("report")["total"], requests=3, input=3, cache_read=60, cache_write=900, output=7, sessions=2)
    # The time and the size of this one stay, so only a new program or a damaged file reads its new text.
    for number, forget in enumerate((lambda: os.utime(home.scripts("prompt-insights") / "token_counts/claude.py"),
                                     lambda: (home.store / "scans").write_bytes(kept[:50]),
                                     lambda: (home.store / "scans").rename(home.path / "scans") and (home.store / "scans").symlink_to(home.path / "scans"))):
        info = other.stat()
        other.write_text(other.read_text().replace(f'"output_tokens": {number + 1}', f'"output_tokens": {number + 2}'))
        os.utime(other, ns=(info.st_atime_ns, info.st_mtime_ns))
        home.ask("refresh")
        assert home.ask("report")["total"]["output"] == 7 + number
        forget()
        home.ask("refresh")
        assert home.ask("report")["total"]["output"] == 8 + number


def test_unread(home):
    if not shutil.which("zstd"):
        print("skipped: zstd is not installed")
        return
    # A run without zstd does not read all again, and one with it does.
    rollout = home.codex("2026-11-01T00-00-00-c", [codex_prompt(at(6, "10:00:00"), "u", "Go."), codex_usage(at(6, "10:01:00"), "q", 7)])
    subprocess.run(["zstd", "-q", "--rm", str(rollout)], check=True)
    path, home.env["PATH"] = home.env["PATH"], "/nowhere"
    assert home.ask("refresh") == {"through": day(0), "unread": 1}
    late = old_log(home, "late", 100)
    assert home.ask("refresh")["unread"] == 1 and output(home) == 0
    late.unlink()
    home.env["PATH"] = path
    assert home.ask("refresh") == {"through": day(0), "unread": 0}
    assert home.ask("report", "--tool", "codex")["total"]["output"] == 7
    # A damaged old file counts until it is gone, also in runs that do not try it.
    broken = put(rollout.with_name("rollout-2026-11-02T00-00-00-d.jsonl.zst"), ["not zstd"])
    assert home.ask("refresh")["unread"] == 1
    os.utime(broken, (0, 1))
    assert home.ask("refresh")["unread"] == 1 and home.ask("report")["unread"] == 1
    # When it can be read, its old days count too.
    whole = home.codex("2026-11-02T00-00-00-d", [codex_usage(at(5, "10:01:00"), "d", 5)])
    subprocess.run(["zstd", "-qf", "--rm", str(whole)], check=True)
    os.utime(broken, (0, 1))
    assert home.ask("refresh")["unread"] == 0 and home.ask("report")["total"]["output"] == 12
    broken.write_text("not zstd\n")
    assert home.ask("refresh")["unread"] == 1
    broken.unlink()
    assert home.ask("refresh")["unread"] == 0


if __name__ == "__main__":
    run([test_later_runs, test_open_prompt, test_late_fix, test_read_again, test_moved_session, test_moved_while_reading, test_odd_records, test_clock_ahead, test_other_folder,
         test_reasons, test_two_and_a_stop, test_same_logs, test_unread], "refreshes of insights.py: all tests passed")
