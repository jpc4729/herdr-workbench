"""Which records of which transcripts are the work of a session."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from session import (
    AGENT,
    ID,
    INNER,
    OTHER,
    UNKNOWN,
    bash,
    call,
    check,
    full_session,
    item,
    result,
    run,
    said,
    scenario,
    shell,
    stamp,
    texts,
    time,
)


@scenario
def both_tools_give_the_same_shape(home):
    for tool in "claude", "codex":
        full_session(home, tool)
        steps = [{"kind": "command", "at": time(3), "end": time(5), "state": "done", "names": "cargo test"},
                 {"kind": "command", "at": time(12), "end": time(13), "state": "done", "names": "git diff"}]
        repo = home.file("repo")
        assert home.work(tool) == {
            "status": "ok",
            "session": {"tool": tool, "profile": f"{tool}-default", "id": ID, "start": time(0)},
            "steps": steps, "files": [{"path": f"{repo}/a.rs", "checkout": repo, "last": time(2)}],
            "agents": [{"type": "reviewer", "name": "look", "runs": [run(10, 20), run(30, 40)]}],
            "cut": {"agents": 0, "steps": 0}}


@scenario
def a_split_with_another_header_proves_nothing(home):
    home.session("codex", shell(1, "own", "ls"))
    home.codex(shell(3, "foreign", "cargo test"), name=f"{ID}_{AGENT}", id=OTHER)
    assert texts(home.work("codex")) == ["ls"]


@scenario
def an_archived_copy_counts_once(home):
    home.session("codex", shell(1, "own", "ls"))
    home.codex(shell(1, "own", "ls"), shell(3, "more", "date"), folder="archived_sessions")
    assert texts(home.work("codex")) == ["ls", "date"]


@scenario
def copied_records_count_once(home):
    full_session(home, "claude")
    before = home.work("claude")
    copies = [call(1, "edit", "Edit", {"file_path": home.file("repo/a.rs")}), result(2, "edit"),
              *bash(3, "test", "cargo test")]
    # A request repeats all records, and its type can also come last.
    blobs = [{"type": "api-request-blob", "timestamp": stamp(50), "message": copies[0]["message"]},
             {"message": call(3, "blob", "Bash", {"command": "date"})["message"], "type": "api-request-blob"}]
    main = home.root / f"accounts/claude-default/.claude/projects/p/{ID}.jsonl"
    home.append(main, *copies, *blobs)
    # An agent that forks the session starts with a copy of its records.
    home.claude_agent(AGENT, {"agentType": "reviewer", "description": "look"}, main.read_text(),
                      *bash(12, "read", "git diff"))
    assert home.work("claude") == before


@scenario
def a_parent_owns_a_step_that_its_agent_copied(home):
    home.session("claude", said(1, "work", "Review"))
    shared = bash(10, "own", "npm test")
    end = {"type": "assistant", "timestamp": stamp(5), "message": {"stop_reason": "end_turn"}}
    home.claude_agent("later", {"spawnDepth": 1, "description": "parent"}, *shared, end)
    home.claude_agent("earlier", {"spawnDepth": 2}, *shared)
    assert home.ask("claude", command="npm test")["step"]["agent"] == "later"
    parent = next(agent for agent in home.work("claude")["agents"] if agent["name"] == "parent")
    assert parent["runs"][0]["end"] == time(11)  # The last line can have an older time.


@scenario
def a_clear_shows_the_new_session_and_a_resume_the_old_one(home):
    full_session(home, "claude")
    # Claude Code writes no transcript before the first prompt.
    home.show(OTHER)
    empty = home.work("claude")
    assert empty["session"]["id"] == OTHER and not empty["steps"] + empty["files"] + empty["agents"]
    home.claude(*bash(60, "new", "date"), sid=OTHER)
    assert texts(home.work("claude")) == ["date"]
    home.show(ID)
    assert "cargo test" in texts(home.work("claude"))

    full_session(home, "codex")
    old = (home.root / "open").read_text()
    home.lsof(home.codex(name=OTHER))
    empty = home.work("codex")
    assert empty["session"]["id"] == OTHER and not empty["steps"]
    # A rewound thread goes on in a second file.
    home.codex(shell(50, "later", "ls"), name=f"{ID}_{INNER}")
    (home.root / "open").write_text(old)
    assert texts(home.work("codex")) == ["cargo test", "git diff", "ls"]


@scenario
def what_cannot_be_read_is_unknown(home):
    def unknown(tool, reason):
        assert home.request(tool) == {"status": "unknown", "reason": reason}, tool

    for tool in "agy", "grok", "":
        unknown(tool, "tool")
    for tool in "claude", "codex":
        unknown(tool, "session")
        full_session(home, tool)
        work = home.work(tool)
        names = (f".claude/projects/p/{ID}/subagents/agent-{AGENT}", f".claude/projects/p/{ID}") if tool == "claude" \
            else (f".codex/sessions/2026/01/02/rollout-2026-01-02T03-04-00-{AGENT}",)
        for name in names:
            path = home.root / f"accounts/{tool}-default/{name}.jsonl"
            path.chmod(0)
            unknown(tool, "unreadable")
            path.chmod(0o600)
            assert home.work(tool) == work


@scenario
def a_folder_that_cannot_be_read_is_unknown(home):
    full_session(home, "claude")
    folder = home.root / f"accounts/claude-default/.claude/projects/p/{ID}/subagents"
    folder.chmod(0)
    assert home.request("claude") == UNKNOWN
    folder.chmod(0o700)
    # A link is no folder of the account, and the folder where the program starts has nothing of the session.
    work = home.work("claude")
    home.claude(*bash(60, "linked", "date"), sid=OTHER).rename(home.write("linked/x"))
    (home.root / "linked/x").rename(home.root / f"linked/{ID}.jsonl")
    (home.root / "accounts/claude-default/.claude/projects/link").symlink_to(home.root / "linked")
    home.write("subagents/agent-other.jsonl", *bash(60, "foreign", "date"))
    assert home.work("claude") == work
    home.show(OTHER)
    home.claude(said(0, "ask", "Fix it"), sid=OTHER)
    assert home.work("claude")["agents"] == []
    home.show(ID)
    projects = home.root / "accounts/claude-default/.claude/projects"
    projects.rename(home.root / "elsewhere")
    projects.symlink_to(home.root / "elsewhere")
    assert home.request("claude")["status"] == "unknown"

    full_session(home, "codex")
    home.codex(shell(1, "x", "ls"), name=OTHER).chmod(0)
    assert home.work("codex")["steps"], "the transcript of another session does not matter"
    (home.root / "accounts/codex-default/.codex/archived_sessions").mkdir(mode=0)
    assert home.request("codex") == UNKNOWN


@scenario
def a_malformed_record_hides_no_other_step(home):
    bad = "\n".join((
        "", '{"type":"user","message":', "null", "[]", '{"type":7}', "[" * 5000,
        '{"type":"user","timestamp":1,"message":{"content":[7,{"type":"tool_result"}]}}',
        '{"type":"user","timestamp":"2026-99-02T03:04:00Z","message":[]}',
        '{"type":"assistant","message":{"content":[{"type":"tool_use"}]}}',
        '{"type":"user","message":{"content":[{"type":"tool_result","content":[{"type":"text"}]}]}}',
        '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Bash"}]}}',
        '{"type":"event_msg","payload":{"type":"item_completed","item":[]}}',
        '{"type":"event_msg","payload":{"type":"turn_aborted"}}', ""))
    for tool in "claude", "codex":
        full_session(home, tool)
        before = home.work(tool)
        path = home.root / (f"accounts/claude-default/.claude/projects/p/{ID}.jsonl" if tool == "claude"
                            else (home.root / "open").read_text()[1:-1])
        # The first line of a rollout names its session.
        first, *others = path.read_text().splitlines()
        home.write(path, first + "\n" + "".join(f"{line}\n{bad}" for line in others))
        assert home.work(tool) == before


@scenario
def a_record_without_a_time_has_that_of_the_one_before(home):
    record = call(5, "run", "Bash", {"command": "ls"})
    del record["timestamp"]
    fraction = {**result(6, "run"), "timestamp": "2026-01-02T03:04:06.123456Z"}
    home.session("claude", said(3, "ask", "Fix it"), record, fraction)
    assert home.work("claude")["steps"] == [
        {"kind": "command", "at": time(3), "end": time(6) + 123, "state": "done", "names": "ls"}]
    home.claude_agent(AGENT, {}, {"type": "user", "message": {"content": "Work"}})
    assert home.work("claude")["agents"] == [
        {"type": "", "name": "", "runs": [{"start": 0, "end": None, "state": "running"}]}]


@scenario
def a_record_with_half_a_character_or_a_strange_path_hides_nothing(home):
    home.session("claude", *bash(0, "half", "echo \ud800"),
                 *(record for sid, path in (("rel", "a.rs"), ("nul", "/a\0b"), ("none", None)) for record in (
                     call(1, sid, "Write", {"file_path": path}), result(2, sid))), *bash(3, "good", "ls"))
    answer = home.work("claude")
    assert texts(answer)[-1] == "ls" and not answer["files"]
    home.session("codex", item(0, 0, type="FileChange", id="half", status="completed", changes={"/\ud800": {}}),
                 *(item(0, 0, type="CommandExecution", id=f"words-{words}", command=words) for words in ([], None)),
                 shell(1, "good", "ls", text="a\ud800"))
    assert not home.work("codex")["files"]
    assert home.ask("codex", output="good")["output"]["text"] == "a?"


@scenario
def files_have_their_real_path_and_a_moved_one_has_both(home):
    home.checkout("copy")
    (home.root / "link").symlink_to(home.root / "copy")
    change = {home.file("repo/old.rs"): {"type": "update", "unified_diff": "", "move_path": home.file("repo/new.rs")},
              home.file("link/x"): {"type": "add", "content": "1\n"}, home.file("gone/y"): {"type": "delete"}}
    home.session("codex", item(1, 2, type="FileChange", id="edit", status="completed", changes=change),
                 item(3, 4, type="FileChange", id="again", status="completed",
                      changes={home.file("copy/x"): {"type": "update", "unified_diff": ""}}),
                 item(5, 6, type="FileChange", id="bad", status="failed", changes=change))
    answer = home.work("codex")
    assert [(file["path"], file["checkout"], file["last"]) for file in answer["files"]] == [
        (home.file("copy/x"), home.file("copy"), time(4)), (home.file("gone/y"), None, time(2)),
        (home.file("repo/new.rs"), home.file("repo"), time(2)), (home.file("repo/old.rs"), home.file("repo"), time(2))]


check(both_tools_give_the_same_shape, a_split_with_another_header_proves_nothing, an_archived_copy_counts_once,
      copied_records_count_once, a_parent_owns_a_step_that_its_agent_copied,
      a_clear_shows_the_new_session_and_a_resume_the_old_one, what_cannot_be_read_is_unknown,
      a_folder_that_cannot_be_read_is_unknown, a_malformed_record_hides_no_other_step,
      a_record_without_a_time_has_that_of_the_one_before,
      a_record_with_half_a_character_or_a_strange_path_hides_nothing,
      files_have_their_real_path_and_a_moved_one_has_both)
