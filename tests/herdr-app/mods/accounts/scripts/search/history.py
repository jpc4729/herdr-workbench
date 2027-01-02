"""The index keeps what the files of the tools cannot give again: the replies of Grok, and the sessions of a removed account."""

import os
import signal
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SCRIPTS, SECOND, THIRD, accounts, check

sys.dont_write_bytecode = True
sys.path.insert(0, str(SCRIPTS))
from search_index import database, scan

GROK = "accounts/grok-default/.grok"
KEYS = "claude-default:" + ID, "claude-team1:" + SECOND, "grok-default:" + ID, "grok-default:" + THIRD
REPLIES = ["  Ask birch", "Birch response"]


def refresh(home):
    # Never find a real `grok`.
    with patch.dict(os.environ, home.environment):
        return scan.refresh(str(home.root), str(home.cache), home.ready(), None)


def replies(home):
    return home.texts("grok-default:" + ID)


def sessions(home):
    """Those of three accounts, and the program that gives the replies of Grok."""
    home.claude("claude-default", ID, "Kept")
    home.claude("claude-team1", SECOND, "Walrus", {"type": "user", "message": {"content": "tusk"}})
    for sid in ID, THIRD:
        home.write(f"{GROK}/agent-host/sessions/{sid}/meta.json", {
            "sessionId": sid, "workspacePaths": ["/src"], "updatedAtMs": 1_700_000_000_999, "title": "Grok notes"})
    home.write(f"{GROK}/sessions/%2Fsrc/prompt_history.jsonl",
               {"session_id": ID, "prompt": "  Ask birch", "is_bash": False, "timestamp": "2025-07-01T00:00:00Z"})
    return home.program("grok", "printf '## User\\nAsk birch\\n## Assistant\\nBirch response\\n'")


@accounts("claude-default", "claude-team1", "grok-default")
def a_removed_grok_account_keeps_its_replies(home):
    program = sessions(home)
    home.refresh()
    program.unlink()
    marker = home.config("grok-default").parent / ".removed"
    home.private(marker, "")
    home.refresh()
    assert not home.query("birch")
    marker.unlink()
    assert home.refresh()["changed"]
    assert replies(home) == REPLIES
    # An account that cannot start for another reason is hidden too, and loses nothing.
    ready = marker.with_name(".ready")
    ready.rename(home.root / "ready")
    home.refresh()
    assert not home.query("birch")
    (home.root / "ready").rename(ready)
    home.refresh()
    assert replies(home) == REPLIES


@accounts("claude-default", "claude-team1", "grok-default")
def a_first_refresh_that_is_stopped_leaves_nothing(home):
    sessions(home)
    for folder in home.cache.parent, home.cache:
        folder.mkdir(mode=0o700)
    for place in "scan.scan", "store.index_words":
        script = f"""
import os, signal, sys
os.umask(0o077)
sys.path.insert(0, {str(SCRIPTS)!r})
from search_index import scan, store
def stop(*arguments, **options):
    os.kill(os.getpid(), signal.SIGKILL)
{place} = stop
scan.refresh({str(home.root)!r}, {str(home.cache)!r}, {home.ready()!r}, None)
"""
        done = subprocess.run([sys.executable, "-ISB", "-c", script], env=home.environment, capture_output=True,
                              check=False, timeout=30)
        assert done.returncode == -signal.SIGKILL, done
        with home.tables() as db:
            assert not db.execute("SELECT 1 FROM sqlite_master").fetchone()
        assert home.query() == []
        assert home.ask("insights", view="prompts")["code"] == "upgrade"
    home.refresh()
    assert replies(home) == REPLIES


@accounts("claude-default", "claude-team1", "grok-default")
def a_new_version_keeps_the_history(home):
    program = sessions(home)
    home.refresh()
    program.unlink()
    markers = [home.config(name).parent / ".removed" for name in ("claude-team1", "grok-default")]
    for marker in markers:
        home.private(marker, "")
    home.refresh()
    # The next version has one more table, and parses a log in another way than this one did.
    with home.tables() as db:
        db.execute("UPDATE parts SET data=CAST(replace(CAST(data AS TEXT), 'first prompt', 'badly read') AS BLOB)")
        # An earlier version made this one.
        db.execute("CREATE TABLE old_index(refused TEXT)")
    home.append(home.config("claude-default") / f"projects/test/{ID}.jsonl",
                {"type": "user", "message": {"content": "more"}})
    with patch.object(database, "VERSION", database.VERSION + 1), \
            patch.object(database, "SCHEMA", database.SCHEMA + "CREATE TABLE more(id);\n"):
        assert refresh(home)["changed"]
        assert not refresh(home)["changed"]
        for marker in markers:
            marker.unlink()
        assert refresh(home)["changed"]
        with home.tables() as db:
            assert {key for key, in db.execute("SELECT key FROM sessions")} == set(KEYS)
            texts = {text for text, in db.execute("SELECT text FROM texts")}
            assert "Birch response" in texts and "first prompt" in texts and "badly read" not in texts
            assert not db.execute("SELECT 1 FROM sqlite_master WHERE name='old_index'").fetchone()
    # Back to this version, and the history is still there.
    assert not home.query()
    home.refresh()
    assert replies(home) == REPLIES
    assert len(home.query()) == len(KEYS)


if __name__ == "__main__":
    check(a_removed_grok_account_keeps_its_replies, a_first_refresh_that_is_stopped_leaves_nothing,
          a_new_version_keeps_the_history)
