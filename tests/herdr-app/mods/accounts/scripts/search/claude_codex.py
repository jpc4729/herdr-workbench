"""Which records of a Claude Code or Codex log are messages."""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, THIRD, accounts, check


def event(kind, **payload):
    return {"type": "event_msg", "payload": {"type": kind, **payload}}


def item(kind, text, **fields):
    return event("item_completed", item={"type": kind, "content": [{"type": "text", "text": text}], **fields})


def response(role, *texts):
    blocks = [{"type": "input_image"} if text is None else {"type": "input_text", "text": text} for text in texts]
    return {"type": "response_item", "payload": {"type": "message", "role": role, "content": blocks}}


@accounts("codex-default")
def a_log_that_codex_compressed_keeps_its_session(home):
    """Codex does that itself some time after the last message, and the time of the file stays."""
    zstd = shutil.which("zstd")
    if not zstd:
        print("skipped: zstd is not installed")
        return
    # More than what fits on the way from zstd, so a reader that stops early ends it.
    log = home.codex("codex-default", ID, event("user_message", message="orange tree"), {"type": "other", "pad": os.urandom(1 << 20).hex()})
    worker = home.codex("codex-default", SECOND, event("user_message", message="excluded"), source={"subagent": {}})
    home.refresh()
    before, = home.query("orange")
    for path in (log, worker):
        subprocess.run([zstd, "-q", "--rm", path], check=True)
    # Without zstd, what it said before stays.
    assert home.refresh()["warnings"]
    assert home.texts(before["key"]) == ["orange tree"]
    home.environment["PATH"] += os.pathsep + str(Path(zstd).parent)
    home.refresh()
    after, = home.query("orange")
    assert {**after, "path": ""} == {**before, "path": ""} and not home.query("excluded")
    home.lsof()
    assert home.run("validate", key=before["key"])["argv"] == home.resumes("codex-default")
    # A damaged one leaves what the log said before, and says so.
    packed = Path(f"{log}.zst")
    whole = packed.read_bytes()
    packed.write_bytes(whole[:-100])
    assert home.refresh()["warnings"] and home.texts(before["key"]) == ["orange tree"]
    packed.write_bytes(whole)
    # Codex writes the first file again when it resumes the session. Then only that one counts.
    subprocess.run([zstd, "-dq", f"{log}.zst"], check=True)
    home.write(log, *map(json.loads, log.read_text().splitlines()), event("user_message", message="violet"))
    home.refresh()
    assert home.texts(before["key"]) == ["orange tree", "violet"]


@accounts("codex-default", "codex-regular")
def split_and_archived_logs_and_titles_of_codex(home):
    user = item("UserMessage", "orange slice", id="m1")
    first = home.codex(
        "codex-default", ID, response("user", "# AGENTS.md instructions for excluded"), user,
        response("user", "orange slice"), item("AgentMessage", "violet answer"),
        event("item_completed", item={"type": "CommandExecution", "aggregated_output": "excluded"}))
    home.codex("codex-default", ID, user, event("user_message", message="orange tree"),
               event("agent_message", message="old format"), name="rollout-b", folder="sessions/2026/01/02")
    home.codex("codex-regular", ID, user, folder="archived_sessions")
    home.write(home.config("codex-default") / "session_index.jsonl", {"id": ID, "thread_name": "Citrus archive"})
    home.codex("codex-default", SECOND, event("user_message", message="excluded"), source={"subagent": {}})
    home.refresh()
    row, = home.query("citrus")
    assert row["profile"] == "codex-default"
    assert len(home.query("you:orange")) == 2
    assert home.texts(row["key"]) == ["orange slice", "violet answer", "orange tree", "old format"]
    assert not home.query("excluded")
    first.unlink()
    home.refresh()
    assert not home.query("violet")
    (home.config("codex-default") / "session_index.jsonl").unlink()
    home.refresh()
    assert not home.query("citrus") and len(home.query("orange")) == 2


@accounts("claude-default")
def a_queued_prompt_counts_once_and_a_repeated_one_twice(home):
    def said(uuid):
        return {"type": "user", "uuid": uuid, "message": {"content": "repeat me"}}

    queued = {"type": "queued_command", "commandMode": "prompt", "prompt": "repeat me"}
    home.claude("claude-default", ID, "Chat", {"type": "attachment", "attachment": queued}, said("one"), said("two"))
    home.refresh()
    assert home.query("you:repeat")[0]["count"] == 2


@accounts("claude-default")
def a_queued_prompt_keeps_its_place_when_the_tool_takes_it(home):
    """A message that goes costs all words of the index again, so only its ID changes."""
    queued = {"type": "attachment", "uuid": "one", "attachment": {"type": "queued_command", "commandMode": "prompt", "prompt": "later"}}
    log = home.claude("claude-default", ID, "Chat", queued)

    def message():
        with home.tables() as db:
            return db.execute("SELECT id, turn FROM texts WHERE text='later'").fetchall()

    home.refresh()
    (number, turn), = message()
    assert turn == "one"
    home.write(log, log.read_text(), {"type": "user", "uuid": "two", "message": {"content": "later"}})
    home.refresh()
    assert message() == [(number, "two")]


@accounts("codex-default")
def the_brief_of_a_worker_hides_the_whole_split_session(home):
    brief = "Brief: inspect. Report: file. Coordinator: t1. Mode: worker"
    for name, text in ("rollout-a", brief), ("rollout-b", "followup"):
        home.codex("codex-default", ID, event("user_message", message=text), name=name)
    home.refresh()
    assert not home.query("followup")


@accounts("claude-default", "codex-default")
def a_slash_command_keeps_its_arguments_and_rules_are_no_prompt(home):
    def user(text):
        return {"type": "user", "cwd": "/repo", "message": {"content": text}}

    home.write(
        home.config("claude-default") / f"projects/test/{ID}.jsonl",
        user("<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>"),
        user("<command-message>review</command-message>\n<command-name>/review</command-name>\n"
             "<command-args>the login fix</command-args>"))
    home.codex("codex-default", SECOND, response("user", "<user_instructions>house rules"),
               response("user", "paint it"))
    home.refresh()
    row, = home.query("you:login")
    assert (row["name"], row["at"]) == ("/review the login fix", 0)
    assert not home.query("house")
    assert home.query("paint")[0]["name"] == "paint it"


@accounts("codex-default")
def old_records_stay_beside_new_events_without_copies(home):
    home.codex(
        "codex-default", ID, response("user", "# AGENTS.md instructions for excluded"),
        response("user", "original prompt"), response("assistant", "original answer"),
        response("user", "<environment_context>excluded"),
        response("user", "<image>", None, "</image>", '<image name="screenshot">', None, "</image>", "photo caption"),
        item("UserMessage", "photo caption", id="msg1"), item("AgentMessage", "photo answer", id="msg2"),
        response("assistant", "photo answer"), response("user", "again"), event("user_message", message="again"),
        event("user_message", message="again"), response("user", "<subagent_notification>excluded"))
    home.refresh()
    assert home.texts("codex-default:" + ID) == [
        "original prompt", "original answer", "photo caption", "photo answer", "again", "again"]


@accounts("claude-default", "codex-default")
def a_huge_record_does_not_end_the_reading(home):
    # The program reads the record only if it has a word of one that counts, however JSON spells it.
    huge = {"type": "tool_result", "output": "x" * (2 << 20)}
    home.codex("codex-default", ID, huge, event("user_message", message="before " + "y" * (2 << 20)), huge,
               event("user_message", message="after"))
    escaped = '{"type":"\\u0075ser","message":{"content":"escaped ' + "z" * (2 << 20) + '"}}\n'
    home.claude("claude-default", SECOND, "Large", huge, escaped)
    home.claude("claude-default", THIRD, "Sidechain",
                {"type": "user", "isSidechain": True, "message": {"content": "no"}},
                {"type": "assistant", "message": {"model": "<synthetic>", "content": "no"}},
                {"type": "user", "message": {"role": "assistant", "content": "no"}})
    home.refresh()
    assert home.query("you:after")[0]["count"] == 1 and home.query("you:before") and home.query("you:escaped")
    assert not home.query("no")


if __name__ == "__main__":
    check(a_log_that_codex_compressed_keeps_its_session, split_and_archived_logs_and_titles_of_codex, a_queued_prompt_counts_once_and_a_repeated_one_twice,
          a_queued_prompt_keeps_its_place_when_the_tool_takes_it,
          the_brief_of_a_worker_hides_the_whole_split_session,
          a_slash_command_keeps_its_arguments_and_rules_are_no_prompt,
          old_records_stay_beside_new_events_without_copies, a_huge_record_does_not_end_the_reading)
