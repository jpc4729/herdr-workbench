"""Which saved sessions no program uses, for the list of recently closed sessions."""

import os
import shutil
import sqlite3
import subprocess
import sys
import time
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE / "support"), str(HERE)]
from agy import summaries
from home import ID, SCRIPTS, SECOND, THIRD, accounts, install

sys.dont_write_bytecode = True
sys.path.insert(0, str(SCRIPTS))
from search_index import live, resume

DEFAULT, TEAM = "claude-default:" + ID, "claude-team1:" + ID


def ended(home, *keys, **more):
    return [row["key"] for row in home.run("ended", keys=keys, **more)["rows"]]


@accounts("claude-default", "claude-team1")
def a_closed_session_is_there_without_its_folder(home):
    home.lsof()
    folder = home.root / "worktree"
    folder.mkdir()
    home.write(home.config("claude-default") / f"projects/test/{ID}.jsonl",
               {"type": "user", "cwd": str(folder), "sessionId": ID, "message": {"content": "Walrus"}})
    home.claude("claude-team1", ID, "Same ID")
    home.write(home.config("claude-default") / f"projects/test/{SECOND}.jsonl",
               {"type": "ai-title", "aiTitle": "No prompt"})
    home.refresh()
    for _ in range(2):
        row, = home.run("ended", keys=[DEFAULT])["rows"]
        saved, = home.query("walrus")
        assert row == {name: saved[name] for name in ("key", "tool", "profile", "id", "cwd", "name", "time")}
        shutil.rmtree(folder, ignore_errors=True)
    assert "error" in home.ask("validate", key=DEFAULT), "Nothing can resume it without its folder"
    assert ended(home, TEAM, DEFAULT, TEAM) == [TEAM, DEFAULT]
    odd = 5, None, [DEFAULT], {}, "", "x", "\ud83d", 1 << 70, "claude-default:" + SECOND, "claude-default:" + THIRD
    assert ended(home, *odd, DEFAULT) == [DEFAULT] and ended(home) == ended(home, *odd) == []
    marker = home.config("claude-team1").parent / ".removed"
    home.private(marker, "")
    assert ended(home, TEAM, DEFAULT) == [DEFAULT]
    marker.unlink()
    (marker.parent / ".ready").unlink()
    assert ended(home, TEAM, DEFAULT) == [DEFAULT]


@accounts("claude-default", "claude-team1", "codex-default", "agy-default")
def a_session_in_use_leaves_out_only_itself(home):
    home.claude("claude-default", ID, "One")
    home.claude("claude-default", SECOND, "Two")
    log = home.claude("claude-team1", ID, "Three")
    codex = home.codex("codex-default", ID, {"type": "event_msg", "payload": {"type": "user_message", "message": "a"}})
    state = summaries(home, (ID, "Four", 0, [home.root.as_uri()]))
    home.refresh()
    keys = [DEFAULT, "claude-default:" + SECOND, TEAM, "codex-default:" + ID, "agy-default:" + ID]

    def without(*names):
        assert ended(home, *keys) == [key for key in keys if key not in names], names

    # The lsof of this computer, and a log that this process has open.
    (home.root / "lsof").symlink_to(shutil.which("lsof", path="/usr/bin:/usr/sbin"))
    without()
    with log.open():
        without(TEAM)
        with codex.open():
            without(TEAM, "codex-default:" + ID)
    process = subprocess.Popen(["/bin/sleep", "60"])
    record = home.write(home.config("claude-default") / f"sessions/{process.pid}.json",
                        {"pid": process.pid, "sessionId": ID, "cwd": str(home.root)})
    try:
        without(DEFAULT)
    finally:
        process.kill()
        process.wait()
    without()
    record.unlink()
    with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
        db.execute("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_RUNNING'")
        db.commit()
    without("agy-default:" + ID)
    assert ended(home, *keys, lost=True) == keys, "Herdr Core lost it while it worked"
    # Now the log is of another session, or nothing can read it.
    home.write(log, {"type": "user", "sessionId": SECOND, "cwd": str(home.root)})
    codex.chmod(0)
    without("agy-default:" + ID, TEAM, "codex-default:" + ID)
    # A program that says nothing clear counts as "in use".
    (home.root / "lsof").unlink()
    without(*keys)


@accounts("claude-default")
def thirty_sessions_need_one_look(home):
    found = []
    for number in range(30):
        sid = f"{ID[:-3]}{number:03}"
        home.claude("claude-default", sid, f"Session {number}")
        found.append("claude-default:" + sid)
    home.refresh()
    look = f"echo look >> '{home.root}/looks'; exit 1"
    home.program("lsof", look)
    assert ended(home) == [] and not (home.root / "looks").exists()
    start = time.monotonic()
    assert ended(home, *found) == found
    assert time.monotonic() - start < 5
    assert (home.root / "looks").read_text() == "look\n"
    # One that is open costs only the halves that it is in.
    (home.root / "looks").unlink()
    home.program("lsof", f"case \"$*\" in *{found[7].partition(':')[2]}*) echo look >> '{home.root}/looks'; "
                         f"echo 72; exit 0;; esac; {look}")
    assert ended(home, *found) == found[:7] + found[8:]
    assert (home.root / "looks").read_text().count("look") < 12


@accounts("claude-default")
def a_look_that_takes_too_long_is_not_repeated(home):
    log = str(home.claude("claude-default", ID, "One"))
    slow = subprocess.TimeoutExpired("lsof", 10)
    with patch.object(live.subprocess, "run", side_effect=slow) as looks:
        try:
            resume._closed([({"key": 1}, [log]), ({"key": 2}, [log])])
        except TimeoutError:
            assert looks.call_count == 1
        else:
            raise AssertionError("It says that a session is closed or open")


if __name__ == "__main__":
    os.umask(0o077)
    for scenario in (a_closed_session_is_there_without_its_folder, a_session_in_use_leaves_out_only_itself,
                     thirty_sessions_need_one_look, a_look_that_takes_too_long_is_not_repeated):
        folder, home = install(scenario)
        with folder:
            scenario(home)
