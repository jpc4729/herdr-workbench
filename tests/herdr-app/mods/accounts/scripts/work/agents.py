"""The agents of a session, their runs and the reports of the reviewers."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from session import (
    AGENT,
    ID,
    INNER,
    OTHER,
    activity,
    agent,
    call,
    check,
    full_session,
    notice,
    refused,
    result,
    run,
    said,
    scenario,
    shell,
    stamp,
    texts,
    time,
    turn,
    without_details,
)


def ended(second, text, content=True):
    return {"type": "assistant", "timestamp": stamp(second), "message": {
        "stop_reason": "end_turn" if content else "stop_sequence",
        "content": [{"type": "text", "text": text}] if content else text}}


@scenario
def only_the_finished_review_has_its_report(home):
    finding, verdict = "P1 form.rs:5 loses the input.", "VERDICT: not ready | Input lost"
    report = f"{finding}\n{'x' * 10_000}\n{verdict}"
    full_session(home, "claude")
    home.claude_agent(AGENT, {"agentType": "reviewer", "description": "look"}, ended(39, report))
    home.claude_agent(OTHER, {"agentType": "reviewer", "description": "other"}, said(32, "other", "Check it."),
                      ended(38, "VERDICT: ready | Output kept", content=False))
    assert agent(home.work("claude"), "other")["runs"] == [run(32, 38, report="VERDICT: ready | Output kept")]
    full_session(home, "codex")
    home.codex(turn(10, "review", "task_started"), turn(20, "review", "task_complete"),
               turn(30, "again", "task_started"), turn(40, "again", "task_complete", last_agent_message=report),
               name=AGENT, source={"subagent": {"thread_spawn": {
                   "parent_thread_id": ID, "agent_role": "reviewer", "agent_path": "/root/look"}}})
    for tool in "claude", "codex":
        first, second = agent(home.work(tool), "look")["runs"]
        assert "report" not in first
        assert second["report"].startswith(finding) and second["report"].endswith("\n" + verdict)
        assert len(second["report"]) < 5000 and not home.holds("Input lost")


@scenario
def a_run_never_has_the_verdict_of_an_earlier_one(home):
    # The session knows that the second run ended, and the transcript does not have its answer yet.
    full_session(home, "claude")
    home.claude_agent(AGENT, {"agentType": "reviewer", "description": "look"}, ended(15, "VERDICT: ready | first"))
    assert agent(home.work("claude"), "look")["runs"] == [run(10, 20), run(30, 40)]
    home.session("codex", activity(1, AGENT, "started"))
    home.codex(turn(2, "one", "task_started"), turn(3, "one", "task_complete", last_agent_message="VERDICT: ready | 1"),
               turn(4, "two", "task_started"), turn(5, "two", "task_complete"), name=AGENT, parent_thread_id=ID,
               agent_role="reviewer")
    assert home.work("codex")["agents"][0]["runs"] == [run(2, 3), run(4, 5)]


@scenario
def a_message_with_no_details_makes_the_last_verdict_uncertain(home):
    full_session(home, "claude")
    home.claude_agent(AGENT, {}, ended(39, "VERDICT: ready | clean"))
    log = home.root / f"accounts/claude-default/.claude/projects/p/{ID}.jsonl"
    home.append(log, call(45, "more", "SendMessage", {"to": AGENT}), without_details(result(46, "more", "Resumed")))
    assert agent(home.work("claude"), "look")["runs"][-1] == run(45, None, "running")


@scenario
def a_report_comes_only_if_the_request_asks_for_it(home):
    # Each report is a look in another transcript, and only the skill of the checks reads them.
    full_session(home, "claude")
    home.claude_agent(AGENT, {}, ended(35, "VERDICT: ready | Input kept"),
                      call(36, "last", "Read", {"file_path": "/a"}))
    assert agent(home.ask("claude"), "look")["runs"] == [run(10, 20), run(30, 40)]
    asked = home.ask("claude", reports=True)
    assert agent(asked, "look") == {"type": "reviewer", "name": "look", "runs": [
        run(10, 20), run(30, 40, report="VERDICT: ready | Input kept")]}
    # The words of another agent are no verdict.
    home.claude_agent(AGENT, {"agentType": "clerk"}, ended(35, "VERDICT: ready | Input kept"))
    assert "report" not in agent(home.ask("claude", reports=True), "look")["runs"][1]


@scenario
def claude_subagents_and_workflow_agents_count(home):
    full_session(home, "claude")

    def write(sid):
        return [call(14, sid, "Write", {"file_path": home.file("notes/b.md"), "content": "1\n"}),
                result(15, sid, "", {"type": "create"})]

    home.claude_agent("inner", {"agentType": "clerk", "toolUseId": "start", "spawnDepth": 2}, *write("write"))
    home.claude_agent(AGENT, {"agentType": "reviewer", "spawnDepth": 1}, call(13, "start", "Agent", {
        "description": "inner work"}))
    home.claude_agent("flow", {}, *write("flow"), folder="subagents/workflows/w")
    home.write(f"accounts/claude-default/.claude/projects/p/{ID}/subagents/workflows/w/journal.jsonl", "{}\n")
    answer = home.work("claude")
    assert len(answer["files"]) == 2
    assert agent(answer, "inner work") == {"type": "clerk", "name": "inner work", "runs": [run(13, None, "running")]}
    # A workflow starts its agents without a call.
    assert agent(answer, "") == {"type": "", "name": "", "runs": [run(14, None, "running")]}
    # The folder is in no checkout, and it is gone.
    assert answer["files"][0] == {"path": home.file("notes/b.md"), "checkout": None, "last": time(15)}


@scenario
def codex_subagents_count_with_their_own_rollouts(home):
    home.session("codex", activity(1, AGENT, "started"))
    # These write to the session, which is no agent, and to another session, whose work is not its own.
    home.codex(activity(2, INNER, "started"), activity(3, ID, "interacted"), activity(4, OTHER, "interacted"),
               name=AGENT, parent_thread_id=ID, agent_path="/root/one")
    home.codex(shell(6, "inner", "ls"), name=INNER, parent_thread_id=AGENT, agent_role="clerk",
               agent_path="/root/one/two")
    home.codex(shell(6, "other", "date"), name=OTHER)
    answer = home.work("codex")
    assert texts(answer) == ["ls"]
    assert home.ask("codex", command="ls")["step"]["agent"] == INNER
    assert sorted((one["name"], one["type"]) for one in answer["agents"]) == [("", ""), ("one", ""), ("two", "clerk")]


@scenario
def a_codex_fork_counts_copied_records_once(home):
    shared = [turn(0, "first", "task_started"), shell(1, "shared", "cargo test"), turn(3, "first", "task_complete")]
    home.session("codex", *shared, activity(4, AGENT, "started"))
    header = {"timestamp": stamp(0), "type": "session_meta", "payload": {"id": ID, "agent_role": "clerk"}}
    home.codex(header, *shared, turn(5, "own", "task_started"), shell(6, "own", "ls"), name=AGENT, parent_thread_id=ID)
    answer = home.work("codex")
    assert texts(answer) == ["cargo test", "ls"]
    assert home.ask("codex", command="cargo test")["step"]["agent"] == ""
    assert answer["agents"] == [{"type": "", "name": "", "runs": [run(5, None, "running")]}]


@scenario
def an_aborted_turn_and_a_stopped_agent_have_no_result(home):
    home.session("codex", activity(1, AGENT, "started"))
    home.codex(turn(2, "own", "task_started"), turn(3, "own", "turn_aborted"), name=AGENT, parent_thread_id=ID,
               agent_role="reviewer")
    assert home.work("codex")["agents"][0]["runs"] == [run(2, 3, "stopped")]
    # A rewound agent goes on in a second file, and a message to an agent at work starts no run.
    home.codex(turn(4, "more", "task_started"), turn(5, "more", "task_complete"), name=f"{AGENT}_{INNER}", id=AGENT,
               parent_thread_id=ID, agent_role="reviewer")
    assert home.work("codex")["agents"][0]["runs"] == [run(2, 3, "stopped"), run(4, 5)]
    home.session("codex", activity(1, INNER, "started"), activity(2, INNER, "interacted"),
                 activity(3, INNER, "completed"))
    assert home.work("codex")["agents"][0]["runs"] == [run(1, 3)]
    home.session(
        "claude", call(0, "one", "Agent", {"description": "one"}),
        result(1, "one", "", {"status": "async_launched", "agentId": "a1"}),
        call(2, "two", "Task", {"description": "two"}), result(3, "two", "", {"status": "async_launched", "agentId": "a2"}),
        call(4, "three", "Agent", {"description": "three"}), result(5, "three", "Report", {"agentId": "a3"}),
        call(6, "end", "TaskStop", {"task_id": "a1"}), result(7, "end"),
        # The agent goes on after its own background work ends.
        notice(8, "two", "a2", 'Agent "two" is waiting on its own background work'),
        notice(9, "two", "a2", 'Agent "two" failed', "failed"),
        call(10, "four", "Agent", {"description": "four"}), refused(11, "four", "API error"))
    home.claude_agent("a4", {"toolUseId": "four"}, said(10, "four", "Work"))
    answer = home.work("claude")
    assert [agent(answer, name)["runs"] for name in ("one", "two", "three", "four")] == [
        [run(0, 7, "stopped")], [run(2, 9, "stopped")], [run(4, 5)], [run(10, 11, "stopped")]]


@scenario
def a_notice_ends_only_its_own_run(home):
    full_session(home, "claude")
    log = home.root / f"accounts/claude-default/.claude/projects/p/{ID}.jsonl"
    first = notice(20, "review", AGENT, 'Agent "look" finished')
    third = notice(70, "", AGENT, 'Agent "look" finished')
    # The conversation can repeat the start and the end of an earlier run.
    home.append(log, call(10, "review", "Agent", {"subagent_type": "reviewer", "description": "look"}),
                result(11, "review", "", {"status": "async_launched", "agentId": AGENT}),
                call(60, "third", "SendMessage", {"to": AGENT}), result(61, "third", "", {"resumedAgentId": AGENT}),
                said(62, "copy", first["content"]))
    runs = [run(10, 20), run(30, 40)]
    assert agent(home.work("claude"), "look")["runs"] == [*runs, run(60, None, "running")]
    # A notice can be an attachment, and can have no ID of a call.
    home.append(log, {"type": "attachment", "timestamp": stamp(70), "attachment": {
        "commandMode": "task-notification", "prompt": third["content"].replace("<tool-use-id></tool-use-id>\n", "")}})
    assert agent(home.work("claude"), "look")["runs"] == [*runs, run(60, 70)]


@scenario
def the_main_log_can_end_the_background_command_of_an_agent(home):
    full_session(home, "claude")
    home.claude_agent(AGENT, {}, call(12, "slow", "Bash", {"command": "npm test"}),
                      result(13, "slow", "", {"backgroundTaskId": "b1"}))
    main = home.root / f"accounts/claude-default/.claude/projects/p/{ID}.jsonl"
    home.append(main, notice(50, "slow", "b1", 'Background command "t" completed (exit code 0)'))
    step = home.ask("claude", command="npm test")["step"]
    assert (step["exit"], step["end"], step["agent"]) == (0, time(50), AGENT)
    # The same for an agent that an agent started.
    home.claude_agent(AGENT, {}, call(12, "start", "Agent", {"description": "inner"}),
                      result(13, "start", "", {"status": "async_launched", "agentId": INNER}))
    home.append(main, notice(51, "start", INNER, 'Agent "inner" finished'))
    assert agent(home.work("claude"), "inner")["runs"] == [run(12, 51)]


check(only_the_finished_review_has_its_report, a_run_never_has_the_verdict_of_an_earlier_one,
      a_message_with_no_details_makes_the_last_verdict_uncertain, a_report_comes_only_if_the_request_asks_for_it,
      claude_subagents_and_workflow_agents_count,
      codex_subagents_count_with_their_own_rollouts, a_codex_fork_counts_copied_records_once,
      an_aborted_turn_and_a_stopped_agent_have_no_result, a_notice_ends_only_its_own_run,
      the_main_log_can_end_the_background_command_of_an_agent)
