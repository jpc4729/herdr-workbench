"""accounts.py list and profiles: what the window shows of each account, and which one starts first."""

import fcntl
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from answers import ask, claude_state, install, signed_in
from home import Fixture

NONE = {"used": None, "resets": None}


def by_id(rows):
    return {row["id"]: row for row in rows}


def files(folder):
    return {str(path): (path.lstat().st_mtime_ns, path.read_bytes() if path.is_file() else b"") for path in folder.rglob("*")}


def write(home, state):
    (home / ".claude/.claude.json").write_text(state)


def without_accounts(base):
    f = Fixture(base, True)
    install(f)
    before = files(f.home)
    assert ask(f, "list") == ask(f, "list", "--refresh") == []
    assert ask(f, "profiles", str(f.project)) == {"rows": [], "picked": None, "project": [], "problem": None}
    assert ask(f, "project", str(f.project)) == []
    # To look makes no folder, also not in a home without Workbench.
    assert files(f.home) == before
    for wrong in (("list", "all"), ("profiles",), ("profiles", "a", "b"), ("project",), ("project", "a", "use")):
        ask(f, *wrong, code=1)
    (f.root / ".workbench-root").rename(f.root / "other")
    for refused in (("list",), ("profiles", str(f.project)), ("project", str(f.project))):
        ask(f, *refused, code=1)


def claude(base):
    f = Fixture(base, True)
    install(f)
    now, own = time.time(), f.home / "own"
    own.mkdir()
    (own / ".claude.json").write_text(claude_state("same", 1, 2))
    for name, state in {"claude-default": claude_state("same", 80, 42.9, emailAddress="a\tb@example.org"), "claude-10": claude_state("same", 60, 8),
                        "claude-2": claude_state("two", 95, 10, left=-60), "claude-future": claude_state("three", 50, 70, age=-900),
                        "claude-new": claude_state("four", 9, None), "claude-broken": '{"secret": ', "claude-out": "{}"}.items():
        write(signed_in(f, name), state)
    signed_in(f, "claude-own", own)
    new = json.loads(claude_state("four"))
    new["cachedUsageUtilization"]["accountUuid"] = "before"
    write(f.accounts / "claude-new", json.dumps(new))
    before = files(f.home)
    rows = ask(f, "list")
    assert [row["id"] for row in rows] == ["claude-default", "claude-2", "claude-10", "claude-broken", "claude-future", "claude-new",
                                           "claude-out", "claude-own"]
    rows = by_id(rows)
    first = rows["claude-default"]
    # The script alone knows when a tool can be asked again.
    assert first.pop("next") == first["saved"] + 300 and rows["claude-out"]["next"] is rows["claude-broken"]["next"] is None
    assert now - 700 < first.pop("saved") < now and now < first["week"].pop("resets") == first["fiveHour"].pop("resets") < now + 9100
    assert first == {"tool": "claude", "id": "claude-default", "home": str(f.accounts / "claude-default/.claude"), "state": "ok",
                     "problem": "", "account": "a b@example.org", "plan": "Max", "fiveHour": {"used": 80}, "week": {"used": 42}, "tried": None,
                     "shares": "claude-10", "pools": []}, first
    # Each other one says the first one with its login.
    assert rows["claude-10"]["shares"] == rows["claude-own"]["shares"] == "claude-default" and not rows["claude-2"]["shares"]
    # A window that ended is at 0, and its reset says so.
    assert rows["claude-2"]["week"]["used"] == 0 and rows["claude-2"]["week"]["resets"] < now
    assert rows["claude-future"]["saved"] is None and rows["claude-future"]["week"]["used"] == 70
    # The usage of the login before does not count.
    assert rows["claude-new"]["state"] == "ok" and rows["claude-new"]["week"] == NONE
    # The file that it reads, which is beside the default folder of Claude Code.
    assert rows["claude-broken"]["problem"] == f"Cannot read {f.accounts}/claude-broken/.claude/.claude.json"
    assert rows["claude-broken"]["state"] == "unreadable" and rows["claude-out"]["state"] == "out"

    found = ask(f, "profiles", str(f.project))
    chosen = by_id(found["rows"])
    assert found["picked"] == "claude-2" and list(chosen) == list(rows)
    assert chosen["claude-default"] == {"id": "claude-default", "tool": "claude", "state": "ok", "label": "", "fiveHour": 80, "week": 42,
                                        "resets": "2h", "pools": [], "project": False}
    assert chosen["claude-out"]["state"] == "out"
    assert chosen["claude-2"]["resets"] is None and chosen["claude-broken"]["week"] is None
    # An account that another program holds cannot start, so it is not there. The same of an unsafe one.
    fd = os.open(f.accounts / "claude-2", os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        found = ask(f, "profiles", str(f.project))
        assert found["picked"] == "claude-own" and "claude-2" not in by_id(found["rows"]) and "claude-2" in by_id(ask(f, "list"))
    finally:
        os.close(fd)
    (f.accounts / "claude-out").chmod(0o755)
    unsafe = by_id(ask(f, "list"))["claude-out"]
    assert (unsafe["state"], unsafe["home"], unsafe["next"]) == ("unreadable", "", None) and "mode 0700" in unsafe["problem"], unsafe
    assert "claude-out" not in by_id(ask(f, "profiles", str(f.project))["rows"])
    (f.accounts / "claude-out").chmod(0o700)
    assert files(f.home).keys() == before.keys() and {k: v[1] for k, v in files(f.home).items()} == {k: v[1] for k, v in before.items()}


def others(base):
    """The tools whose answers limits.py keeps."""
    f = Fixture(base, True)
    install(f)
    for name in ("codex-default", "codex-2", "agy-default", "grok-default"):
        signed_in(f, name)
    fresh = by_id(ask(f, "list"))
    assert all(row["state"] == row["account"] == "" and row["saved"] is None for row in fresh.values()), fresh
    for name in ("codex-default", "agy-default", "grok-default"):
        done = f.run("refresh", name)
        assert done.communicate(timeout=20) == ("", "") and done.returncode == 0
    rows = by_id(ask(f, "list"))
    codex, agy, grok = (rows[f"{tool}-default"] for tool in ("codex", "agy", "grok"))
    assert (codex["state"], codex["account"], codex["plan"], codex["fiveHour"]) == ("ok", "codex@example.org", "pro",
                                                                                 {"used": 42, "resets": 1893456000}), codex
    assert (grok["account"], grok["plan"], grok["week"]["used"], grok["fiveHour"]) == ("grok@example.org", "Ultra", 13, NONE), grok
    assert agy["account"] == "agy@example.org" and agy["week"] == NONE and [pool["label"] for pool in agy["pools"]] == ["Gemini", "Claude/GPT"]
    assert [(pool["fiveHour"]["used"], pool["week"]["used"]) for pool in agy["pools"]] == [(30, 50), (None, 90)], agy
    found = ask(f, "profiles", str(f.project))
    # The first pool decides, and an account whose usage nobody knows comes last.
    assert found["picked"] == "grok-default"
    row = by_id(found["rows"])["agy-default"]
    assert row["label"] == "Gemini" and row["week"] == 50 and [(pool["label"], pool["week"]) for pool in row["pools"]] == [("Claude/GPT", 90)]
    # Nobody knows the usage of these after its reset, or after a day.
    usage, = (f.accounts / "codex-default/.cache/workbench-limits").glob("*.json")
    usage.write_text("[[42, 1000, 7, null]]")
    codex = by_id(ask(f, "list"))["codex-default"]
    assert codex["fiveHour"] == {"used": None, "resets": 1000} and codex["week"]["used"] == 7, codex
    os.utime(usage, (time.time() - 90000,) * 2)
    old = ask(f, "profiles", str(f.project))["rows"]
    assert by_id(old)["codex-default"]["week"] is None and by_id(ask(f, "list"))["codex-default"]["week"]["used"] == 7


def unfinished(base):
    f = Fixture(base, True)
    install(f)
    for name, marker, words in (("claude-2", ".removing", "delete\ngone@example.org\n"), ("codex-2", ".removed", "removed\nold@example.org\n"),
                                ("grok-2", ".pending", "")):
        home = signed_in(f, name)
        (home / ".ready").unlink()
        (home / marker).write_text(words)
    project = f.accounts / "claude-2/.claude/projects/-a"
    project.mkdir(parents=True)
    (project / "one.jsonl").touch()
    # A second sign-in that did not finish: the account stays in the list, and it is out.
    (signed_in(f, "codex-3") / ".pending").touch()
    (signed_in(f, "claude-3") / ".removing").write_text("secret answer\n")
    rows = ask(f, "list")
    wrong = by_id(rows)["claude-3"]
    rows.remove(wrong)
    assert (wrong["state"], wrong.get("status")) == ("unreadable", None) and "Invalid record" in wrong["problem"]
    assert "secret" not in str(wrong)
    assert [(row["id"], row.get("status"), row["account"], row.get("sessions"), row["state"], row["home"] == "") for row in rows] == [
        ("codex-3", None, "", None, "out", False), ("claude-2", "removing", "gone@example.org", 1, "out", True),
        ("codex-2", "removed", "old@example.org", 0, "out", True), ("grok-2", "pending", "", 0, "out", True)], rows
    assert ask(f, "profiles", str(f.project))["rows"] == []


def asks_again(base):
    f = Fixture(base, True)
    install(f)
    for name, age in (("claude-default", 600), ("claude-2", 60), ("claude-3", 600), ("claude-4", 600)):
        write(signed_in(f, name), claude_state(name, 5, 6, age=age))
    write(signed_in(f, "claude-out"), "{}")
    signed_in(f, "codex-default")
    # Another window asks for this one now, and that one was asked a minute ago.
    for name in ("claude-3", "claude-4"):
        (f.accounts / name / ".cache/workbench").mkdir(parents=True)
    (f.accounts / "claude-4/.cache/workbench/claude-4").touch()
    # The link leads out of the account, so nothing may be written there.
    away = f.home / "away"
    away.mkdir()
    write(signed_in(f, "claude-5"), claude_state("five", 5, 6))
    (f.accounts / "claude-5/.cache").symlink_to(away)
    with open(f.accounts / "claude-3/.cache/workbench/claude-3.lock", "w") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        rows = by_id(ask(f, "list", "--refresh"))
    asked = {name for name, row in rows.items() if row["fiveHour"]["used"] in (90, 42)}
    assert asked == {"claude-default", "codex-default"}, rows
    assert rows["claude-default"]["tried"] and rows["claude-default"]["saved"] > time.time() - 60 and not list(away.iterdir())
    # The next one is five minutes later.
    write(f.accounts / "claude-default", claude_state("claude-default", 7, 6))
    assert by_id(ask(f, "list", "--refresh"))["claude-default"]["fiveHour"]["used"] == 7


def not_safe(base):
    """An account that no session can use shows why. The record of one with a folder of the user can go, and only that."""
    f = Fixture(base, True)
    install(f)
    f.env["PATH"] = f"{f.tools}:/usr/bin:/bin"
    signed_in(f, "codex-default")
    own = f.home / ".claude"
    own.mkdir()
    (f.home / ".claude.json").write_text('{"secret": ')
    signed_in(f, "claude-default", own)
    assert by_id(ask(f, "list"))["claude-default"]["problem"] == f"Cannot read {f.home}/.claude.json"
    remove = [sys.executable, "-ISB", f.script.with_name("accounts.py"), "remove"]
    for number, (change, words) in enumerate(((lambda: own.rename(f.home / "moved"), "is gone"), (lambda: own.chmod(0o777), "Only you may write"),
                                              (lambda: [own.rmdir(), own.symlink_to(f.project)], "Only you may write"))):
        change()
        before = files(f.project)
        row = by_id(ask(f, "list"))["claude-default"]
        assert (row["state"], row["home"], row.get("status")) == ("unreadable", str(own), None) and words in row["problem"], row
        facts = ask(f, "removal", "claude-default")
        assert facts.pop("seen") and facts == {"status": "ready", "email": "", "sessions": 0, "size": "", "answers": ["unlink"], "users": []}
        assert subprocess.run([*remove, "claude-default", "unlink"], env=f.env, check=False).returncode == 0
        assert "claude-default" not in by_id(ask(f, "list")) and files(f.project) == before
        if not number:
            (f.home / "moved").rename(own)
        signed_in(f, "claude-default", own)
    # An own folder that did not pass the checks stays, and so does a record that others could change.
    (f.accounts / "codex-default/.codex/link").symlink_to("/")
    (f.accounts / "claude-default/.linked").chmod(0o644)
    for name in ("codex-default", "claude-default"):
        row = by_id(ask(f, "list"))[name]
        assert row["problem"] and not row["home"], row
        ask(f, "removal", name, code=1)
        for answer in ("keep", "delete", "unlink"):
            assert subprocess.run([*remove, name, answer], env=f.env, capture_output=True, check=False).returncode == 1
        assert (f.accounts / name).is_dir()


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp:
        for check in (without_accounts, claude, others, unfinished, asks_again, not_safe):
            check(Path(tmp).resolve() / check.__name__)
