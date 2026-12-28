"""Check the saved daily totals of workbench-insights.py on homes with made transcripts.

Each expected number is a literal worked out by hand from the transcripts below.
"""

import hashlib
import json
import os
import shutil
import runpy
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

CLI = Path(__file__).resolve().parents[1]
SCRIPT = CLI / "helpers/workbench-insights.py"
STATS = CLI / "helpers/agent-stats.py"
install = runpy.run_path(str(CLI / "tests/support/insights-fixture.py"))["install"]
ZONE = timezone(timedelta(hours=-3))
NOW = datetime.now(ZONE)
SECRET = "zebra-prompt"
BRIEF = "Workbench worker task: fix.\n\nBrief: /r/b.md. Report: /r/fix.a1.r1.md. Coordinator: t1. Mode: send."


def day(ago):
    return (NOW.date() - timedelta(days=ago)).isoformat()


def at(ago, clock):
    """The UTC timestamp of a local clock time some days ago."""
    moment = datetime.fromisoformat(f"{day(ago)}T{clock}").replace(tzinfo=ZONE).astimezone(timezone.utc)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def put(path, lines):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")
    return path


def claude(kind, ts, content, **extra):
    return json.dumps({"type": kind, "timestamp": ts, "message": {"content": content}, **extra})


def reply(ts, rid, out, *calls, model="claude-opus-5-5", **extra):
    usage = {"input_tokens": 1, "cache_read_input_tokens": 20, "cache_creation_input_tokens": 300, "output_tokens": out}
    content = [{"type": "tool_use", "id": call, "name": "Bash", "input": {}} for call in calls]
    message = {"model": model, "usage": usage, "content": content, "stop_reason": "end_turn"}
    return json.dumps({"type": "assistant", "timestamp": ts, "requestId": rid, "effort": "high", "message": message, **extra})


def result(ts, call, error=True, **extra):
    return claude("user", ts, [{"type": "tool_result", "tool_use_id": call, "is_error": error, "content": SECRET}], **extra)


def codex(kind, ts, **payload):
    return json.dumps({"timestamp": ts, "type": kind, "payload": payload})


def codex_item(ts, kind, **item):
    return codex("event_msg", ts, type="item_completed", item={"type": kind, **item})


def codex_usage(ts, rid, out):
    usage = {"input_tokens": 100, "cached_input_tokens": 60, "cache_write_input_tokens": 10, "output_tokens": out}
    return codex("token_usage_record", ts, response_id=rid, model="gpt-6.3-astra", usage=usage)


def codex_prompt(ts, uid, text):
    return codex_item(ts, "UserMessage", id=uid, content=[{"type": "text", "text": text}])


class Home:
    """A temp home with its own state folder, clock zone and helper."""

    def __init__(self, folder):
        self.path = folder.resolve()
        self.bin = install(self.path, "claude-default", "claude-b", "codex-default")
        self.script = Path(shutil.copy(SCRIPT, self.bin))
        shutil.copy(STATS, self.bin)
        self.store = self.path / "state/workbench/insights"
        self.env = {
            "HOME": str(self.path.parent), "PATH": os.environ["PATH"], "TZ": "Etc/GMT+3",
            "XDG_STATE_HOME": str(self.path.parent / "other"), "GIT_CONFIG_GLOBAL": "/dev/null",
            "CLAUDE_CONFIG_DIR": str(self.path.parent / ".claude"), "CODEX_HOME": str(self.path.parent / ".codex"),
        }

    def run(self, *args):
        return subprocess.run([sys.executable, "-I", str(self.script), *args], env=self.env, capture_output=True, text=True, check=False)

    def ask(self, *args):
        done = self.run(*args)
        assert done.returncode == 0 and not done.stderr, (args, done)
        return json.loads(done.stdout)

    def fail(self, *args):
        """The plain reason of an error: one line, with no output."""
        done = self.run(*args)
        assert done.returncode == 1 and not done.stdout and done.stderr.count("\n") == 1, (args, done)
        assert "Traceback" not in done.stderr, done
        return done.stderr.strip()

    def saved(self):
        return (self.store / "usage.json").read_bytes()

    def git(self, repo, *args, **env):
        subprocess.run(["git", "-C", str(repo), *args], env={**self.env, **env}, check=True, capture_output=True)

    def commit(self, repo, moment, subject):
        self.git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-m", subject,
                 GIT_AUTHOR_DATE=moment, GIT_COMMITTER_DATE=moment)


def some(row, **expected):
    """Compare the named numbers of a row, and require 0 for its other ones."""
    found = {key: value for key, value in row.items() if value and key not in ("name", "day", "previous")}
    assert found == expected, (found, expected)


def named(rows, name):
    return next(row for row in rows if row["name"] == name)


def check_totals(folder):
    """C4, C5, C6, C8, C9: every number of one Claude and one Codex family of sessions."""
    home = Home(folder)
    shop = home.path / "code/shop"
    shop.mkdir(parents=True)
    home.git(shop, "init", "-q", "-b", "trunk")
    # The first is older than the first Claude day. One feature gets its fix in time, one an hour too late.
    for moment, subject in (
        (at(9, "10:00:00"), "feat: early"), (at(5, "08:00:00"), "feat(ui): a"), (at(4, "08:00:00"), "fix: a"),
        (at(3, "09:00:00"), "feature: b"), (at(1, "10:00:00"), "fix: b"), (at(1, "11:00:00"), "docs: c"),
    ):
        home.commit(shop, moment, subject)
    where = {"cwd": str(shop)}
    main = [
        json.dumps({"type": "ai-title", "aiTitle": "Checkout bug", "sessionId": "s1"}),
        claude("user", at(5, "21:00:00"), f"{SECRET} one", uuid="p1", **where),
        reply(at(5, "21:01:00"), "r1", 4, "t1", uuid="a1", **where),
        reply(at(5, "21:01:00"), "r1", 4000, "t2", "t3", uuid="a2", **where),
        # A rule blocked t2 and the user rejected t3. Only the first is a failed call.
        result(at(5, "21:02:00"), "t1", uuid="e1"),
        result(at(5, "21:02:01"), "t2", toolDenialKind="permission-rule", uuid="e2"),
        result(at(5, "21:02:02"), "t3", toolDenialKind="user-rejected", uuid="e3"),
        claude("user", at(5, "21:03:00"), f"That is wrong. {SECRET}", uuid="p2", **where),
        claude("user", at(5, "21:04:00"), "[Request interrupted by user]", uuid="i1"),
        claude("user", at(5, "21:05:00"), "[Request interrupted by user for tool use]", uuid="i2"),
        json.dumps({"type": "system", "subtype": "compact_boundary", "timestamp": at(5, "21:06:00"), "uuid": "c1"}),
        # It is already the next day in UTC, and 21:00 to 23:59 is one local day.
        reply(at(5, "23:30:00"), "r2", 4000, uuid="a3", model="claude-fable-5-2", **where),
        claude("user", at(4, "09:00:00"), f"{SECRET} three", uuid="p3", **where),
        reply(at(4, "09:01:00"), "r3", 4000, "t4", uuid="a4", **where),
        result(at(4, "09:02:00"), "t4", error=False),
    ]
    projects = home.path / "accounts/claude-default/.claude/projects/p"
    put(projects / "s1.jsonl", main)
    # A second profile has a copy, and a fork repeats the first records before its own.
    put(home.path / "accounts/claude-b/.claude/projects/p/s1.jsonl", main[:9])
    copied = [json.dumps({**json.loads(line), "forkedFrom": {"sessionId": "s1"}}) for line in main[1:11]]
    put(projects / "s2.jsonl", [*copied, claude("user", at(4, "10:00:00"), "Go.", uuid="p4", **where), reply(at(4, "10:01:00"), "r4", 4000, **where)])
    agent = [claude("user", at(5, "21:01:30"), "Look.", **where), reply(at(5, "21:01:40"), "r5", 4000, "t5", **where), result(at(5, "21:01:50"), "t5")]
    put(projects / "s1/subagents/agent-x.jsonl", agent)
    put(projects / "w1.jsonl", [claude("user", at(5, "22:00:00"), BRIEF, **where), reply(at(5, "22:01:00"), "r6", 4000, **where)])

    rollouts = home.path / "accounts/codex-default/.codex/sessions/2026"
    thread = [
        codex("session_meta", at(5, "12:00:00"), id="c1", source="cli", cwd=str(shop)),
        codex("event_msg", at(5, "12:00:00"), type="task_started", turn_id="turn1"),
        codex("turn_context", at(5, "12:00:00"), effort="xhigh", model="gpt-6.3-astra"),
        codex_prompt(at(5, "12:00:01"), "u1", f"That is wrong. {SECRET}"),
        codex_item(at(5, "12:01:00"), "CommandExecution", id="x1", status="failed", aggregated_output=SECRET),
        codex_item(at(5, "12:01:01"), "McpToolCall", id="x2", status="completed"),
        codex_item(at(5, "12:01:02"), "Reasoning", id="x3"),
        codex("response_item", at(5, "12:01:03"), type="custom_tool_call", name="exec", call_id="x4"),
        codex_usage(at(5, "12:02:00"), "q1", 5),
        codex_usage(at(5, "12:02:01"), "q1", 7),
        codex("compacted", at(5, "12:03:00"), window_id="w1", message=SECRET),
        codex_item(at(5, "12:03:00"), "ContextCompaction", id="x5"),
        codex("event_msg", at(5, "12:04:00"), type="turn_aborted", turn_id="turn1", reason="interrupted"),
    ]
    fork = [codex("session_meta", at(4, "12:00:00"), id="c2", source="cli", cwd=str(shop)), *thread, codex_prompt(at(4, "12:01:00"), "u2", "Go."), codex_usage(at(4, "12:02:00"), "q2", 7)]
    who = {"subagent": {"thread_spawn": {"agent_role": "worker"}}}
    child = [codex("session_meta", at(5, "12:00:00"), id="c3", source=who, cwd=str(shop)), codex_prompt(at(5, "12:00:01"), "u3", "Do it."), codex_usage(at(5, "12:01:00"), "q3", 7)]
    whole = put(rollouts / "rollout-2026-11-01T00-00-00-c1.jsonl", thread)
    put(rollouts / "rollout-2026-11-02T00-00-00-c2.jsonl", fork)
    put(rollouts / "rollout-2026-11-03T00-00-00-c3.jsonl", child)
    (rollouts / "rollout-2026-11-04T00-00-00-gone.jsonl").symlink_to("gone")
    if shutil.which("zstd"):
        subprocess.run(["zstd", "-q", "--rm", str(whole)], check=True)

    before = {path: hashlib.sha256(path.read_bytes()).hexdigest() for path in home.path.glob("accounts/*/.c*/**/*.*") if path.is_file()}
    assert home.ask("report")["refreshed"] is None
    assert home.ask("refresh") == {"through": day(0), "unread": 1}
    assert before == {path: hashlib.sha256(path.read_bytes()).hexdigest() for path in before}, "a transcript changed"

    report = home.ask("report", "--days", "7")
    assert report["unread"] == 1 and report["first_day"] == day(5) and report["projects"] == ["shop"], report
    assert list(report["folders"]) == ["shop"] and str(shop) in report["folders"]["shop"], report["folders"]
    assert report["period"] == {"from": day(6), "to": day(0), "days": 7}, report["period"]
    assert report["previous"] == {"from": day(13), "to": day(7), "days": 7}, report["previous"]
    assert abs(report["refreshed"] - datetime.now().timestamp()) < 60, report["refreshed"]
    by = report["by"]
    # Claude: 6 requests, each with 1 + 20 + 300 + 4000 tokens. Codex: 3, each with 30 + 60 + 10 + 7.
    some(named(by["tool"], "claude"), requests=6, input=6, cache_read=120, cache_write=1800, output=24000, sessions=2, turns=4,
         calls=5, failed=3, interruptions=2, compactions=1, corrections=1, features=2, fixed=1)
    some(named(by["tool"], "codex"), requests=3, input=90, cache_read=180, cache_write=30, output=21, sessions=2, turns=2,
         calls=2, failed=1, interruptions=1, compactions=1)
    everything = dict(requests=9, input=96, cache_read=300, cache_write=1830, output=24021, sessions=4, turns=6, calls=7, failed=4,
                      interruptions=3, compactions=2, corrections=1, features=2, fixed=1)
    some(report["total"], **everything)
    some(named(by["project"], "shop"), **everything)
    some(report["previous_total"])
    some(named(by["role"], "you"), requests=6, input=64, cache_read=200, cache_write=1220, output=16014)
    some(named(by["role"], "subagent"), requests=3, input=32, cache_read=100, cache_write=610, output=8007)
    some(named(by["effort"], "xhigh"), requests=2, input=60, cache_read=120, cache_write=20, output=14)
    # The prompt before the interruption had its reply from the other model.
    some(named(by["model"], "claude-fable-5-2"), requests=1, input=1, cache_read=20, cache_write=300, output=4000, sessions=1, turns=1, corrections=1)
    some(named(by["model"], "claude-opus-5-5"), requests=5, input=5, cache_read=100, cache_write=1500, output=20000, sessions=2, turns=3,
         calls=5, failed=3, interruptions=2, compactions=1)
    assert set(by["effort"][0]) == {"name", "requests", "input", "cache_read", "cache_write", "output", "previous"}, by["effort"]
    days = {row["day"]: row for row in report["days"]}
    assert list(days) == [day(ago) for ago in range(6, -1, -1)], list(days)
    some(days[day(5)], requests=6, input=64, cache_read=200, cache_write=1220, output=16014, sessions=2, turns=3, calls=6, failed=4,
         interruptions=3, compactions=2, corrections=1, features=1, fixed=1)
    # s1 is active on both days and counts in each, but once in the period.
    some(days[day(4)], requests=3, input=32, cache_read=100, cache_write=610, output=8007, sessions=3, turns=3, calls=1)
    some(days[day(3)], features=1)

    both = [{"kind": "interruptions", "count": 2}]
    assert report["sessions"] == [
        {"tool": "claude", "id": "s1", "profile": report["sessions"][0]["profile"], "project": "shop", "title": "Checkout bug", "last": at(4, "09:02:00"), "reasons": both}
    ], report["sessions"]
    assert report["sessions"][0]["profile"] in ("claude-default", "claude-b")

    # Filters, and a period that starts in the middle of a session.
    later = home.ask("report", "--from", day(4), "--to", day(4), "--tool", "claude", "--project", "shop")
    some(later["total"], requests=2, input=2, cache_read=40, cache_write=600, output=8000, sessions=2, turns=2, calls=1)
    some(later["previous_total"], requests=4, input=4, cache_read=80, cache_write=1200, output=16000, sessions=1, turns=2, calls=4, failed=3,
         interruptions=2, compactions=1, corrections=1, features=1, fixed=1)
    assert not later["sessions"] and later["filter"] == {"project": "shop", "tool": "claude"}, later
    some(named(later["by"]["model"], "claude-fable-5-2")["previous"], requests=1, input=1, cache_read=20, cache_write=300, output=4000, sessions=1, turns=1, corrections=1)
    some(home.ask("report", "--project", "other")["total"])
    assert home.ask("report", "--project", "other")["projects"] == ["shop"]

    for path, mode in ((home.store, 0o700), (home.store / "usage.json", 0o600), (home.store / "sessions.json", 0o600)):
        assert path.stat().st_mode & 0o777 == mode, path
    assert {path.name for path in home.store.iterdir()} == {"usage.json", "sessions.json", "refresh.lock"}
    saved = home.saved().decode()
    # The short ones can be part of a random name, so look for the whole value.
    for text in (SECRET, "Checkout", str(home.path), '"s1"', '"c1"', '"r1"', '"turn1"'):
        assert text not in saved, text
    cache = (home.store / "sessions.json").read_text()
    assert SECRET not in cache and "Checkout bug" in cache

    # A second run gives the same store. So does a rebuild of the cache, and a run after some or all transcripts are gone.
    first, cached = home.saved(), json.loads(cache)
    home.ask("refresh")
    assert home.saved() == first and json.loads((home.store / "sessions.json").read_text()) == cached
    # A copy that lost the reply to a prompt gives this turn to another model, and no number of the day changes.
    for number, removed in enumerate(((), (projects / "s1.jsonl",), (home.path / "accounts/claude-default/.claude", home.path / "accounts/claude-b/.claude", home.path / "accounts/codex-default/.codex"))):
        for path in removed:
            shutil.rmtree(path) if path.is_dir() else path.unlink()
        (home.store / "sessions.json").unlink()
        home.ask("refresh")
        assert number or home.saved() == first
        after = home.ask("report")
        assert after["total"] == report["total"] and after["days"] == report["days"], number
        for field in ("tool", "project", "effort", "role"):
            assert after["by"][field] == report["by"][field], (number, field)
    assert home.ask("report")["total"] == report["total"] and not home.ask("report")["sessions"]


def check_later_runs(folder):
    """C7: a later run starts at the day before the last one, and adds to what is gone."""
    home = Home(folder)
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


def check_open_prompt(folder):
    """C7: a prompt with no reply yet moves to the model that answers it, and counts once."""
    home = Home(folder)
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


def check_late_fix(folder):
    """C8: a fix can come after the last refresh of the day of its feature, and a rebase moves no feature."""
    home = Home(folder)
    repo = home.path / "shop"
    repo.mkdir()
    home.git(repo, "init", "-q")
    home.commit(repo, at(3, "12:00:00"), "feat: a")
    put(home.path / "accounts/claude-default/.claude/projects/p/s.jsonl", [claude("user", at(4, "12:00:00"), "Go.", uuid="p", cwd=str(repo)), reply(at(0, "00:00:00"), "r", 1)])
    home.ask("refresh")
    some(named(home.ask("report")["by"]["project"], "shop"), requests=1, input=1, cache_read=20, cache_write=300, output=1, sessions=1, turns=1, features=1)
    home.commit(repo, at(1, "11:00:00"), "fix: a")
    home.git(repo, "-c", "user.name=t", "-c", "user.email=t@example.com", "rebase", "--root", "--force-rebase")
    home.ask("refresh")
    total = home.ask("report")["total"]
    assert (total["features"], total["fixed"]) == (1, 1), total


def check_sessions(folder):
    """C9: the list of sessions follows the limits, names no prompt and holds no worker."""
    home = Home(folder)
    projects = home.path / "accounts/claude-default/.claude/projects/p"

    def session(name, failed, calls, title, first="Fix the login page today"):
        ids = [f"{name}{number}" for number in range(calls)]
        lines = [claude("user", at(1, "10:00:00"), first, uuid=f"p{name}", cwd="/nowhere/demo"), reply(at(1, "10:01:00"), f"r{name}", 1, *ids)]
        lines += [result(at(1, "10:02:00"), uid) for uid in ids[:failed]]
        put(projects / f"{name}.jsonl", [*lines, json.dumps({"type": "ai-title", "aiTitle": title})])

    session("few", 19, 40, "Few")
    session("low", 20, 201, "Low share")
    session("many", 20, 200, "Fix the login…")
    session("more", 40, 100, "Login page")
    session("worker", 40, 100, "Worker", first=BRIEF)
    home.ask("refresh")
    found = [(row["id"], row["title"], row["profile"], row["reasons"]) for row in home.ask("report")["sessions"]]
    assert found == [
        ("more", "Login page", "claude-default", [{"kind": "failed", "count": 40}]),
        ("many", None, "claude-default", [{"kind": "failed", "count": 20}]),
    ], found


def check_read_again(folder):
    """C7: another time zone, a new repo and a fork do not count the same work again."""
    home = Home(folder)
    projects, web = home.path / "accounts/claude-default/.claude/projects/p", home.path / "code/app/web"
    web.mkdir(parents=True)
    stop = "[Request interrupted by user]"
    old = [
        claude("user", at(5, "10:00:00"), "Go.", uuid="p1", cwd=str(web)), reply(at(5, "10:01:00"), "r1", 1),
        claude("user", at(5, "10:02:00"), stop, uuid="i1"), claude("user", at(5, "10:03:00"), stop, uuid="i2"),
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


def check_moved_session(folder):
    """C9: a session that Codex archives keeps its earlier days."""
    home = Home(folder)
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


def check_errors(folder):
    """C3, C5, C9: the installed layout, plain errors, and a report that needs no transcript code."""
    home = Home(folder)
    installed, script = home.bin, home.script
    (installed / STATS.name).unlink()
    put(home.path / "accounts/claude-default/.claude/projects/p/s.jsonl", [claude("user", at(1, "10:00:00"), "Go.", uuid="p"), reply(at(1, "10:01:00"), "r", 1)])
    assert home.ask("report")["total"]["requests"] == 0
    assert home.fail("refresh") == "agent-stats.py is missing. Reinstall Workbench."
    shutil.copy(STATS, installed)
    home.ask("refresh")
    assert home.ask("report")["total"]["requests"] == 1
    assert {path.name for path in installed.iterdir()} == {"agent-stats.py", "workbench-insights.py", "workbench", "workbench-core"}

    for args, reason in (
        (["report", "--days", "0"], "Use 1 to 3660 days."),
        (["report", "--from", day(1)], "Use --days, or --from and --to together."),
        (["report", "--from", day(0), "--to", day(1)], "Use a period of 1 to 3660 days."),
        (["report", "--from", "x", "--to", day(1)], "Argument --from: use a date such as 2026-12-31."),
    ):
        assert home.fail(*args) == reason, args
    # Two runs at the same time wait for each other.
    runs = [subprocess.Popen([sys.executable, "-I", str(script), "refresh"], env=home.env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(2)]
    assert [run.communicate()[1] for run in runs] == [b"", b""] and [run.returncode for run in runs] == [0, 0]
    # Damaged totals can hold days that nothing can rebuild.
    (home.store / "usage.json").write_text('{"days"')
    for command in ("refresh", "report"):
        assert "damaged" in home.fail(command)
    assert home.saved() == b'{"days"'
    (home.store / "usage.json").unlink()
    home.store.chmod(0o755)
    home.ask("refresh")
    assert home.store.stat().st_mode & 0o777 == 0o700
    if shutil.which("zstd"):
        # The days stay open for a run that has zstd.
        rollout = put(home.path / "accounts/codex-default/.codex/sessions/rollout-2026-11-01T00-00-00-c.jsonl", [codex_prompt(at(6, "10:00:00"), "u", "Go."), codex_usage(at(6, "10:01:00"), "q", 7)])
        subprocess.run(["zstd", "-q", "--rm", str(rollout)], check=True)
        (home.store / "usage.json").unlink()
        for name in ("bash", "dirname"):
            (installed / name).symlink_to(shutil.which(name))
        path, home.env["PATH"] = home.env["PATH"], str(installed)
        assert home.ask("refresh") == {"through": None, "unread": 1}
        home.env["PATH"] = path
        assert home.ask("refresh") == {"through": day(0), "unread": 0}
        assert home.ask("report", "--tool", "codex")["total"]["output"] == 7
        # A damaged old file counts until it is gone, also in runs that do not try it.
        broken = put(home.path / "accounts/codex-default/.codex/sessions/rollout-2026-11-02T00-00-00-d.jsonl.zst", ["not zstd"])
        assert home.ask("refresh")["unread"] == 1
        os.utime(broken, (0, 1))
        assert home.ask("refresh")["unread"] == 1 and home.ask("report")["unread"] == 1
        broken.unlink()
        assert home.ask("refresh")["unread"] == 0


def check_account_changes(folder):
    home = Home(folder)
    accounts = home.path / "accounts"
    pending = accounts / "claude-b/.pending"
    pending.touch()
    auth = accounts / "codex-default/.codex/auth.json"
    auth.unlink()
    home.ask("refresh")

    # Imports retain their original modification times, even after the first refresh.
    stamp = at(5, "10:00:00")
    stop = "[Request interrupted by user]"
    claude_file = put(accounts / "claude-b/.claude/projects/p/imported.jsonl", [
        json.dumps({"type": "ai-title", "aiTitle": "Imported conversation"}),
        claude("user", stamp, "Go.", uuid="p"), reply(stamp, "r", 3),
        claude("user", stamp, stop, uuid="i1"), claude("user", stamp, stop, uuid="i2"),
    ])
    codex_file = put(accounts / "codex-default/.codex/sessions/rollout-imported.jsonl", [
        codex("session_meta", stamp, id="other"), codex_usage(stamp, "q", 7),
        codex("event_msg", stamp, type="turn_aborted", turn_id="t1"),
        codex("event_msg", stamp, type="turn_aborted", turn_id="t2"),
    ])
    for path in (claude_file, codex_file):
        os.utime(path, (1, 1))
    pending.unlink()
    auth.write_text("{}")
    # One file is unreadable during the first scan. Removing the extra link leaves its mtime unchanged.
    link = home.path / "alias"
    os.link(codex_file, link)
    assert home.ask("refresh")["unread"] == 1
    assert home.ask("report")["total"]["output"] == 3
    link.unlink()
    assert home.ask("refresh")["unread"] == 0
    report = home.ask("report")
    assert report["total"]["output"] == 10
    assert {row["profile"] for row in report["sessions"]} == {"claude-b", "codex-default"}

    # Reports keep aggregate counts but must not show session details from a lost login.
    pending.touch()
    assert [row["id"] for row in home.ask("report")["sessions"]] == ["other"]
    auth.unlink()
    hidden = home.ask("report")
    assert not hidden["sessions"] and hidden["total"] == report["total"]
    home.ask("refresh")
    pending.unlink()
    home.ask("refresh")
    assert [row["title"] for row in home.ask("report")["sessions"]] == ["Imported conversation"]


def check_copied_session(folder):
    home = Home(folder)
    accounts = home.path / "accounts"
    stamp = at(1, "10:00:00")
    rows = [claude("user", stamp, "Go.", uuid="p"), reply(stamp, "r", 3)]
    rows.extend(claude("user", stamp, "[Request interrupted by user]", uuid=key) for key in ("i1", "i2"))
    source = put(accounts / "claude-b/.claude/projects/p/copied.jsonl", [
        json.dumps({"type": "custom-title", "customTitle": "Private source title"}), *rows,
    ])
    os.utime(source, (1, 1))
    put(accounts / "claude-default/.claude/projects/p/copied.jsonl", rows)
    home.ask("refresh")
    row, = home.ask("report")["sessions"]
    assert (row["profile"], row["title"]) == ("claude-default", "Private source title")
    (accounts / "claude-b/.pending").touch()
    assert not home.ask("report")["sessions"]
    home.ask("refresh")
    row, = home.ask("report")["sessions"]
    assert row["profile"] == "claude-default" and not row["title"]


def check_linked_account(folder):
    """An account in a folder of the user has its own ID, not the name of the home."""
    home = Home(folder)
    account = home.path / "accounts/claude-b"
    own = home.path.parent / ".claude-b"
    (account / ".claude").rename(own)
    (account / ".linked").write_text(f"{own}\n")
    stamp = at(1, "10:00:00")
    rows = [claude("user", stamp, "Go.", uuid="p"), reply(stamp, "r", 3)]
    rows.extend(claude("user", stamp, "[Request interrupted by user]", uuid=key) for key in ("i1", "i2"))
    put(own / "projects/p/linked.jsonl", rows)
    home.ask("refresh")
    row, = home.ask("report")["sessions"]
    assert row["profile"] == "claude-b", row


def check_bad_dates(folder):
    home = Home(folder)
    accounts = home.path / "accounts"
    bad = ("bad", "2026-02-30T12:00:00Z", "2026-01-01T10:00:99Z")
    put(accounts / "claude-default/.claude/projects/p/good.jsonl", [
        reply(at(1, "10:00:00"), "r1", 3),
        *(reply(ts, f"broken-{n}", 99) for n, ts in enumerate(bad)),
        reply(at(1, "10:01:00"), "r2", 5),
    ])
    put(accounts / "codex-default/.codex/sessions/rollout-good.jsonl", [
        codex_usage(at(1, "10:00:00"), "q1", 7),
        *(codex_usage(ts, f"broken-{n}", 99) for n, ts in enumerate(bad)),
        codex_usage(at(1, "10:01:00"), "q2", 11),
    ])
    assert home.ask("refresh")["unread"] == 0
    report = home.ask("report", "--days", "2")
    assert (report["total"]["requests"], report["total"]["output"]) == (4, 26)


def check_private_accounts(folder):
    home = Home(folder)
    lines = [claude("user", at(1, "10:00:00"), "Go.", uuid="p"), reply(at(1, "10:00:01"), "r", 1)]
    personal = put(home.path.parent / ".claude/projects/p/u.jsonl", lines)
    put(home.path.parent / ".codex/sessions/rollout-u.jsonl", [codex_usage(at(1, "10:00:00"), "q", 7)])
    accounts = home.path / "accounts"
    put(accounts / "claude-b/.claude/projects/p/u.jsonl", lines)
    (accounts / "claude-b/.pending").touch()
    projects = accounts / "claude-default/.claude/projects"
    projects.mkdir()
    (projects / "p").symlink_to(personal.parent)
    (projects / "q").mkdir()
    (projects / "q/copy.jsonl").symlink_to(personal)
    os.link(personal, projects / "q/alias.jsonl")
    put(accounts / "codex-default/.codex/sessions/rollout-q.jsonl", [codex_usage(at(1, "10:00:00"), "q", 7)])
    (accounts / "codex-default/.codex/auth.json").unlink()
    home.ask("refresh")
    some(home.ask("report")["total"])
    assert not (home.path.parent / "other").exists()
    (accounts / "claude-b/.pending").unlink()
    home.ask("refresh")
    assert home.ask("report")["total"]["requests"] == 1
    # A linked parent or totals file must never redirect a read or a refresh.
    (home.store / "usage.json").unlink()
    (home.store / "usage.json").symlink_to(personal)
    for cmd in ("report", "refresh"):
        assert "without links" in home.fail(cmd)
    home.store.parent.rename(home.store.parent.with_name("original"))
    home.store.parent.symlink_to(home.path.parent)
    assert "link" in home.fail("refresh")
    assert not (home.path.parent / "insights").exists()


def main():
    checks = (check_private_accounts, check_account_changes, check_copied_session, check_linked_account, check_bad_dates, check_totals, check_later_runs,
              check_open_prompt, check_late_fix, check_sessions, check_read_again, check_moved_session, check_errors)
    for check in checks:
        with tempfile.TemporaryDirectory() as tmp:
            check(Path(tmp) / "home")
    assert datetime.now(ZONE).date() == NOW.date(), "the day changed during the checks: run them again"
    print("workbench-insights: all checks passed")


if __name__ == "__main__":
    main()
