"""Check the saved totals and the reports of insights.py on made logs. Each expected number was worked out by hand."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import BRIEF, SECRET, STOP, at, claude, codex, codex_item, codex_prompt, codex_usage, day, named, put, reply, result, run, some


def test_totals(home):
    """Every number of one Claude and one Codex family of sessions."""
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
        claude("user", at(5, "21:04:00"), STOP, uuid="i1"),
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
    assert home.ask("report", "--days", "0")["period"] == {"from": day(5), "to": day(0), "days": 6}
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
    everything = {"requests": 9, "input": 96, "cache_read": 300, "cache_write": 1830, "output": 24021, "sessions": 4, "turns": 6, "calls": 7, "failed": 4,
                      "interruptions": 3, "compactions": 2, "corrections": 1, "features": 2, "fixed": 1}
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
    assert {path.name for path in home.store.iterdir()} == {"usage.json", "sessions.json", "scans", "refresh.lock"}
    saved = home.saved().decode()
    # The short ones can be part of a random name, so look for the whole value.
    for text in (SECRET, "Checkout", str(home.path), '"s1"', '"c1"', '"r1"', '"turn1"'):
        assert text not in saved, text
    cache = (home.store / "sessions.json").read_text()
    assert SECRET not in cache and "Checkout bug" in cache
    assert SECRET.encode() not in (home.store / "scans").read_bytes()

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


def test_sessions(home):
    """The list of sessions follows the limits, names no prompt and holds no worker."""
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


def test_copied_session(home):
    accounts = home.path / "accounts"
    stamp = at(1, "10:00:00")
    rows = [claude("user", stamp, "Go.", uuid="p"), reply(stamp, "r", 3)]
    rows.extend(claude("user", stamp, STOP, uuid=key) for key in ("i1", "i2"))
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


def test_bad_dates(home):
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


if __name__ == "__main__":
    run([test_totals, test_sessions, test_copied_session, test_bad_dates], "totals of insights.py: all tests passed")
