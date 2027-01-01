"""Which session a terminal shows, and whether a saved session is safe to resume."""

import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, accounts, check


def prompt(text):
    return {"type": "event_msg", "payload": {"type": "user_message", "message": text}}


def terminal(home, tool, **fields):
    return {"tool": tool, "pid": 72, "terminal": "remote/t3", "terminalPid": 22, "created": 42,
            "cwd": str(home.root), "state": "running", **fields}


@accounts("codex-default", "codex-regular")
def a_session_resumes_with_its_account_and_log(home):
    home.lsof()
    log = home.codex("codex-regular", ID, prompt("inspect"))
    home.refresh()
    key = home.query("inspect")[0]["key"]
    assert home.run("validate", key=key)["argv"] == home.resumes("codex-regular")
    # No account can start whose settings have a second name.
    alias = home.config("codex-default") / "config.toml"
    alias.unlink()
    os.link(home.config("codex-regular") / "config.toml", alias)
    assert "error" in home.ask("validate", key=key)
    alias.unlink()
    home.write(log, {"type": "session_meta", "payload": {"id": SECOND, "cwd": str(home.root), "source": "cli"}})
    assert "error" in home.ask("validate", key=key)


@accounts("claude-default")
def a_large_first_record_can_resume(home):
    home.lsof()
    image = {"type": "image", "source": {"data": "x" * (5 << 20)}}
    home.write(home.config("claude-default") / f"projects/test/{ID}.jsonl",
               {"type": "user", "cwd": str(home.root), "sessionId": ID,
                "message": {"content": [image, {"type": "text", "text": "describe it"}]}})
    home.refresh()
    assert home.run("validate", key=home.query("describe")[0]["key"])["row"]["id"] == ID


@accounts("claude-default", "claude-team1")
def the_log_must_still_be_of_the_session(home):
    home.lsof()
    log = home.claude("claude-team1", ID, "Saved")
    home.claude("claude-default", SECOND, "Default")
    home.refresh()
    assert home.run("validate", key="claude-default:" + SECOND)["argv"] == home.resumes("claude-default", SECOND)
    key = "claude-team1:" + ID
    result = home.run("validate", key=key)
    assert result["row"]["id"] == ID and result["argv"] == home.resumes("claude-team1")
    # A message after the last refresh changes nothing.
    home.append(log, {"type": "user", "message": {"content": "later"}})
    home.run("validate", key=key)
    # Another program can have the log open, or lsof cannot tell.
    for script in "exit 0", "echo 72; exit 0", "echo warning >&2; exit 1", "exit 2":
        home.program("lsof", script)
        assert "error" in home.ask("validate", key=key)
    (home.root / "lsof").unlink()
    assert "error" in home.ask("validate", key=key)
    home.lsof()
    home.write(log, {"type": "user", "sessionId": SECOND, "cwd": str(home.root)})
    assert "error" in home.ask("validate", key=key)


@accounts("claude-default", "codex-default")
def a_link_a_lock_or_a_late_write_stops_a_resume(home):
    folder = home.root / "project"
    folder.mkdir()
    link = home.root / "link"
    link.symlink_to(folder)
    log = home.claude("claude-default", ID, "Saved")
    home.write(home.config("claude-default") / f"projects/test/{SECOND}.jsonl",
               {"type": "user", "cwd": str(link), "sessionId": SECOND, "message": {"content": "linked"}})
    home.codex("codex-default", ID, prompt("inspect"))
    lock = home.write(home.config("codex-default") / f"thread-writer-locks/{ID}.lock")
    home.refresh()
    keys = [f"{profile}:{ID}" for profile in ("claude-default", "codex-default")]
    home.lsof()
    for key in keys:
        home.run("validate", key=key)
    # Such as after the user moved their projects.
    assert home.ask("validate", key="claude-default:" + SECOND) == {"error": f"Its folder was moved or deleted: {link}"}
    # Codex has only its lock open while it waits.
    home.program("lsof", f"""case "$*" in *{lock}*) echo 72; exit 0;; esac; exit 1""")
    home.run("validate", key=keys[0])
    assert "error" in home.ask("validate", key=keys[1])
    # Another program writes in the log and closes it before lsof looks.
    home.program("lsof", f"echo >> '{log}'; exit 1")
    assert "error" in home.ask("validate", key=keys[0])


@accounts("claude-default")
def a_running_claude_code_keeps_its_session(home):
    home.lsof()
    home.claude("claude-default", ID, "Saved")
    home.refresh()
    key = "claude-default:" + ID
    process = subprocess.Popen(["/bin/sleep", "60"])
    record = home.config("claude-default") / f"sessions/{process.pid}.json"
    try:
        home.write(record, {"pid": process.pid, "sessionId": ID, "cwd": str(home.root)})
        assert "error" in home.ask("validate", key=key)
        home.write(record, {"pid": process.pid, "sessionId": SECOND, "cwd": str(home.root)})
        home.run("validate", key=key)
        home.write(record, "{")
        assert "error" in home.ask("validate", key=key)
    finally:
        process.kill()
        process.wait()
    # The record of a process that ended can stay.
    home.write(record, {"pid": process.pid, "sessionId": ID, "cwd": str(home.root)})
    home.run("validate", key=key)


@accounts("claude-default", "claude-team1")
def a_removed_account_is_hidden_and_says_why_it_cannot_start(home):
    home.lsof()
    log = home.claude("claude-team1", ID, "Walrus old")
    home.claude("claude-default", SECOND, "Walrus new")
    key = "claude-team1:" + ID

    def profiles():
        assert home.refresh()["warnings"] == []
        return sorted(row["profile"] for row in home.query("walrus"))

    for name, text in (".removing", "keep\n"), (".removed", "removed\n"):
        assert profiles() == ["claude-default", "claude-team1"]
        assert home.run("validate", key=key)["row"]["id"] == ID
        marker = home.config("claude-team1").parent / name
        home.private(marker, text)
        # The index still has the session.
        assert "error" in home.ask("read", key=key)
        assert home.ask("validate", key=key)["error"].startswith("claude-team1 was removed")
        assert profiles() == ["claude-default"]
        marker.unlink()
    assert profiles() == ["claude-default", "claude-team1"]
    assert log.is_file()


@accounts("codex-default", "codex-regular", "codex-team")
def the_open_log_decides(home):
    old = home.codex("codex-default", ID)
    current = home.codex("codex-regular", SECOND)

    def identify(*logs):
        home.lsof(*logs)
        found = home.run("identify", live=[terminal(home, "codex", id=ID)])["live"][0]
        return found["profile"], found["id"]

    assert identify(current) == ("codex-regular", SECOND)
    assert identify(home.codex("codex-team", SECOND)) == ("codex-team", SECOND)
    assert identify(current, "/etc/passwd", current) == ("codex-regular", SECOND)
    assert identify(old, current) == identify() == ("", "")
    assert identify(home.codex("codex-team", ID, thread_source="subagent")) == ("", "")


@accounts("agy-default", "grok-default")
def the_id_of_a_start_does_not_replace_an_open_session(home):
    for tool, path in (
        ("agy", f"accounts/agy-default/.gemini/antigravity-cli/presence/{SECOND}.lock"),
        ("agy", f"accounts/agy-default/.gemini/antigravity-cli/conversations/{SECOND}.db"),
        ("grok", f"accounts/grok-default/.grok/agent-host/sessions/{SECOND}/session.sqlite"),
    ):
        profile = tool + "-default"
        pane = terminal(home, tool, profile=profile, id=ID, terminal="t1")
        home.lsof(home.write(path))
        found = home.run("identify", live=[pane])["live"][0]
        assert (found["profile"], found["id"]) == (profile, SECOND)
        row = home.query(live=[pane])[0]
        assert (row["terminal"], row["profile"]) == ("t1", "")
        home.lsof(home.root / "accounts" / profile / "other")
        assert home.run("identify", live=[pane])["live"][0]["id"] == ""


if __name__ == "__main__":
    check(a_session_resumes_with_its_account_and_log, a_large_first_record_can_resume,
          the_log_must_still_be_of_the_session, a_link_a_lock_or_a_late_write_stops_a_resume,
          a_running_claude_code_keeps_its_session,
          a_removed_account_is_hidden_and_says_why_it_cannot_start, the_open_log_decides,
          the_id_of_a_start_does_not_replace_an_open_session)
