"""Check that insights.py reads only the accounts that are ready, and follows no link."""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import STOP, at, claude, codex, codex_usage, put, reply, run, some


def test_account_changes(home):
    accounts = home.path / "accounts"
    pending = accounts / "claude-b/.pending"
    pending.touch()
    auth = accounts / "codex-default/.codex/auth.json"
    auth.unlink()
    home.ask("refresh")

    # Imports retain their original modification times, even after the first refresh.
    stamp = at(5, "10:00:00")
    claude_file = put(accounts / "claude-b/.claude/projects/p/imported.jsonl", [
        json.dumps({"type": "ai-title", "aiTitle": "Imported conversation"}),
        claude("user", stamp, "Go.", uuid="p"), reply(stamp, "r", 3),
        claude("user", stamp, STOP, uuid="i1"), claude("user", stamp, STOP, uuid="i2"),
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


def test_linked_account(home):
    """An account in a folder of the user has its own ID, not the name of the home."""
    account = home.path / "accounts/claude-b"
    own = home.path.parent / ".claude-b"
    (account / ".claude").rename(own)
    (account / ".linked").write_text(f"{own}\n")
    stamp = at(1, "10:00:00")
    rows = [claude("user", stamp, "Go.", uuid="p"), reply(stamp, "r", 3)]
    rows.extend(claude("user", stamp, STOP, uuid=key) for key in ("i1", "i2"))
    put(own / "projects/p/linked.jsonl", rows)
    home.ask("refresh")
    row, = home.ask("report")["sessions"]
    assert row["profile"] == "claude-b", row


def test_private_accounts(home):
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
    before = personal.read_bytes()
    (home.store / "usage.json").unlink()
    (home.store / "usage.json").symlink_to(personal)
    for command in ("report", "refresh"):
        assert "Too many levels of symbolic links" in home.fail(command)
    home.store.parent.rename(home.store.parent.with_name("original"))
    home.store.parent.symlink_to(home.path.parent)
    for command in ("report", "refresh"):
        assert "must be your own directory" in home.fail(command)
    assert not (home.path.parent / "insights").exists() and personal.read_bytes() == before


def test_missing(home):
    """Without an account there is nothing to count, also before Workbench has a folder. Without the Accounts mod, the reason is plain."""
    app = home.path.parent / ".config/herdr-app/mods"
    shutil.copytree(home.path / "herdr-app/mods", app)
    script = app / "workbench-prompt-insights/scripts/insights.py"
    for command, expected in (("refresh", {"through": None, "unread": 0}), ("report", {"first_day": None, "refreshed": None})):
        done = subprocess.run([sys.executable, "-ISB", script, command], env=home.env, capture_output=True, text=True, check=True)
        assert expected.items() <= json.loads(done.stdout).items(), done
    assert not (home.path.parent / ".local").exists()
    shutil.rmtree(home.path / "accounts")
    assert home.ask("refresh")["unread"] == 0 and home.ask("report")["total"]["requests"] == 0
    shutil.rmtree(home.scripts("accounts").parent)
    assert home.fail("refresh") == "The Accounts mod of Workbench is missing. Insights needs it to find your accounts."


if __name__ == "__main__":
    run([test_account_changes, test_linked_account, test_private_accounts, test_missing], "accounts of insights.py: all tests passed")
