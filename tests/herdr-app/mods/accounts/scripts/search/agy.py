"""The sessions of Antigravity."""

import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, THIRD, accounts, check


def summaries(home, *rows):
    """The database of summaries. Each row has an ID, a title, a depth and the open folders."""
    state = home.config("agy-default") / "antigravity-cli"
    state.mkdir(exist_ok=True)
    path = state / "conversation_summaries.db"
    with closing(sqlite3.connect(path)) as db:
        db.execute("""CREATE TABLE conversation_summaries(
            conversation_id, title, preview, last_modified_time, workspace_uris, status,
            nesting_depth, parent_conversation_id, not_fully_idle, killed, step_count)""")
        for sid, title, depth, folders in rows:
            db.execute("INSERT INTO conversation_summaries VALUES(?,?,'preview','1970-01-01 01:02:00.123+01:00',?,"
                       "'CASCADE_RUN_STATUS_IDLE',?,'',0,0,2)", (sid, title, json.dumps(folders), depth))
            home.write(state / f"conversations/{sid}.db")
        db.commit()
    home.stamp(path)
    return state


def step(kind, source, content, status="DONE", **fields):
    return {"type": kind, "source": source, "status": status, "content": content, **fields}


def log_path(state, sid):
    return state / f"brain/{sid}/.system_generated/logs/transcript_full.jsonl"


@accounts("agy-default", prefix="home #1")
def a_summary_joins_the_requests_and_answers_of_its_log(home):
    folder = "file:///repo%20%23m%C3%A1in"
    # A session of Workbench also has the folder of its setup open.
    setup = "file://" + quote(str(home.root / "setup/agy"))
    state = summaries(home, (ID, "Agy title", 0, [folder, setup]), (SECOND, "Old notes", 0, [folder]),
                      (THIRD, "excluded", 1, [folder]))
    log = home.write(
        log_path(state, ID),
        step("USER_INPUT", "USER_EXPLICIT",
             "<USER_REQUEST>\n  ask maple\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>excluded"),
        step("USER_INPUT", "SYSTEM", "excluded"), {"type": "SYSTEM_MESSAGE", "content": "excluded"},
        {"type": "GENERIC", "content": "excluded"}, step("PLANNER_RESPONSE", "MODEL", "excluded", status="RUNNING"),
        step("PLANNER_RESPONSE", "MODEL", "  maple reply\n", thinking="excluded", tool_calls=[{"text": "excluded"}]),
        step("USER_INPUT", "USER_EXPLICIT", "\tplain prompt  \n"), "{")
    home.refresh()
    row, = home.query("you:maple")
    assert (row["name"], row["profile"], row["cwd"]) == ("Agy title", "agy-default", "/repo #máin")
    assert row["time"] == 120123
    assert home.query("ai:maple")[0]["at"] == 1
    assert home.texts(row["key"]) == ["  ask maple\n", "  maple reply\n", "\tplain prompt  \n"]
    assert home.query("old")[0]["id"] == SECOND
    assert not home.query("excluded")
    assert not (state / "conversation_summaries.db-shm").exists()
    # A database that Antigravity closed badly can keep a WAL without its index.
    wal = home.write(state / "conversation_summaries.db-wal")
    assert home.refresh()["warnings"] == ["Some agy history is unavailable."]
    assert len(home.query("you:maple")) == 1
    wal.unlink()
    assert home.refresh()["warnings"] == []
    log.rename(home.root / "private")
    log.symlink_to(home.root / "private")
    home.refresh()
    assert not home.query("maple")


@accounts("agy-default")
def an_unreadable_log_keeps_what_it_said(home):
    state = summaries(home, (ID, "One", 0, ["file:///repo"]), (SECOND, "Two", 0, ["file:///repo"]))
    logs = [home.write(log_path(state, sid), step("USER_INPUT", "USER_EXPLICIT", f"walrus {sid}"))
            for sid in (ID, SECOND)]
    home.refresh()
    logs[0].chmod(0)
    home.append(logs[1], step("PLANNER_RESPONSE", "MODEL", "a second walrus"))
    for _ in range(2):
        assert home.refresh()["warnings"] == ["Some agy history is unavailable."]
        assert [row["count"] for row in home.query("walrus", sort="name")] == [1, 2]
    logs[0].chmod(0o600)
    assert home.refresh()["warnings"] == []
    logs[0].unlink()
    home.refresh()
    assert len(home.query("walrus")) == 1 and len(home.query("one")) == 1


@accounts("agy-default")
def the_brief_of_a_worker_hides_its_session(home):
    state = summaries(home, (ID, "Worker", 0, ["file:///repo"]))
    # Rules that Antigravity adds can stand before the brief in the same request.
    brief = "# AGENTS.md instructions\nBrief: run. Report: here. Coordinator: t1. Mode: build"
    log = home.write(log_path(state, ID), step("USER_INPUT", "USER_EXPLICIT", brief),
                     step("USER_INPUT", "USER_EXPLICIT", "followup"))
    home.refresh()
    assert not home.query()
    home.write(log, step("USER_INPUT", "USER_EXPLICIT", "followup"))
    home.refresh()
    assert len(home.query("followup")) == 1


@accounts("agy-default")
def its_account_resumes_it(home):
    home.lsof()
    state = summaries(home, (ID, "Plan", 0, [home.root.as_uri()]))
    home.refresh()
    key = "agy-default:" + ID
    resume = home.run("validate", key=key)
    assert resume["argv"] == home.resumes("agy-default")
    with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
        db.execute("UPDATE conversation_summaries SET status='CASCADE_RUN_STATUS_RUNNING'")
        db.commit()
    assert "error" in home.ask("validate", key=key)


if __name__ == "__main__":
    check(a_summary_joins_the_requests_and_answers_of_its_log, an_unreadable_log_keeps_what_it_said,
          the_brief_of_a_worker_hides_its_session, its_account_resumes_it)
