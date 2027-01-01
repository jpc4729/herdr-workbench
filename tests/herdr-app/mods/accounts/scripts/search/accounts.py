"""Whose sessions the index has: only those of the accounts of this install."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, accounts, check


@accounts("claude-default")
def a_linked_account_or_cache_is_not_read(home):
    home.claude("claude-default", ID, "Main")
    (home.root / "accounts/claude-work").symlink_to(home.root / "accounts/claude-default")
    home.refresh()
    assert len(home.query("main")) == 1
    (home.root / "cache").rename(home.root / "disk")
    (home.root / "cache").symlink_to(home.root / "disk")
    assert "error" in home.ask("refresh")
    assert "error" in home.ask("query")


@accounts("claude-default")
def only_registered_accounts_count(home):
    home.write(f"accounts/claude-équipe/.claude/projects/test/{ID}.jsonl",
               {"type": "user", "cwd": "/repo", "message": {"content": "Design"}})
    home.write(f".claude/projects/demo/{ID}.jsonl",
               {"type": "user", "cwd": "/repo", "message": {"content": "personal"}})
    home.claude("claude-default", SECOND, "Visible")
    home.refresh()
    assert not home.query("design") and not home.query("personal")
    assert home.query("visible")[0]["profile"] == "claude-default"
    # Without its marker, the account is not ready, and nothing shows its sessions.
    (home.root / "accounts/claude-default/.ready").unlink()
    assert "error" in home.ask("read", key="claude-default:" + SECOND)
    home.refresh()
    assert not home.query("visible")


@accounts("claude-default")
def the_root_is_the_one_of_the_program(home):
    """A terminal can inherit the environment of another Workbench."""
    home.claude("claude-default", ID, "Managed")
    other = home.root / "other"
    other.mkdir()
    home.environment = dict.fromkeys((*home.environment, "XDG_CACHE_HOME", "CLAUDE_CONFIG_DIR"), str(other))
    home.refresh()
    assert len(home.query("managed")) == 1
    assert not list(other.iterdir())


if __name__ == "__main__":
    check(a_linked_account_or_cache_is_not_read, only_registered_accounts_count, the_root_is_the_one_of_the_program)
