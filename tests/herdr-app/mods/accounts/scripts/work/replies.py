"""What fits in one answer, the output of a step, and a request that is wrong."""

import json
import os
import sys
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from session import (
    AGENT,
    ID,
    UNKNOWN,
    activity,
    agent,
    bash,
    call,
    check,
    full_session,
    item,
    result,
    scenario,
    shell,
    texts,
    time,
)

MANY = 1200


@scenario
def a_large_session_gives_its_newest_work(home):
    long = "x" * 900
    records = [call(1, "agent-0", "Agent", {"subagent_type": "reviewer", "description": "first"}),
               result(2, "agent-0", "", {"agentId": "a0"}),
               # A later one has no result, so a check cannot use it.
               call(3, "agent-x", "Agent", {"subagent_type": "reviewer", "description": f"stopped {long}"}),
               result(4, "agent-x", "", {"status": "async_launched", "agentId": "ax"}),
               call(5, "stop", "TaskStop", {"task_id": "ax"}), result(6, "stop")]
    for n in range(1, MANY + 1):
        # Short and long names, so that a later one can fit where another did not.
        name = f"f{n}" if n % 7 == 0 else f"{long[:200]}{n}"
        records += [*bash(n, f"test-{n}", f"test {n} {long}"),
                    call(n, f"edit-{n}", "Write", {"file_path": home.file(f"repo/{name}")}),
                    result(n, f"edit-{n}"),
                    call(n, f"agent-{n}", "Agent", {"subagent_type": "clerk", "description": f"{n} {long}"}),
                    result(n, f"agent-{n}", "", {"agentId": f"a{n}"})]
    home.session("claude", *records)
    answer = home.work("claude")
    assert len(json.dumps(answer)) < 280 * 1024
    assert 50 < len(answer["steps"]) < 2 * MANY and answer["steps"][-1]["at"] == time(MANY)
    assert texts(answer)[-1].startswith(f"test {MANY} ")
    assert 50 < len(answer["files"]) < MANY and answer["files"][0]["last"] == time(MANY)
    assert answer["cut"]["steps"] == MANY - len(answer["steps"])
    # The last finished run of each type stays, also if it is the oldest agent.
    assert agent(answer, "first")["runs"][0]["end"] == time(2)
    assert answer["agents"][-1]["name"].startswith(f"{MANY} ")
    assert answer["cut"]["agents"] == MANY + 2 - len(answer["agents"]) > 0


@scenario
def an_agent_with_very_many_runs_has_the_newest(home):
    home.session("codex", *(activity(n, AGENT, kind) for n in range(1, 1000) for kind in ("started", "completed")),
                 item(0, 0, type="FileChange", id="edit", status="completed",
                      changes={home.file(f"repo/{n}"): {"type": "add"} for n in range(5000)}))
    answer = home.work("codex")
    assert len(answer["agents"][0]["runs"]) == 50 and answer["agents"][0]["runs"][-1]["end"] == time(999)
    assert len(json.dumps(answer["files"])) > 60 * 1024


def a_file_with_no_space_in_the_answer_costs_no_look_at_the_disk():
    sys.path.insert(0, str(Path(__file__).resolve().parents[6] / "herdr-app/mods/accounts/scripts"))
    from session_work.answer import Session
    from session_work.log import close, new_edit, new_log
    from session_work.transcripts import Transcript

    log = new_log()
    log["steps"]["edit"] = new_edit([f"/repo/{n}" for n in range(5000)], 1)
    close(log["steps"]["edit"], 2, "done")
    session = Session({"tool": "claude", "profile": "p", "id": ID}, [Transcript("claude", "", "/log", log)])
    with mock.patch("os.path.realpath", wraps=os.path.realpath) as looked:
        files = session.work(False)["files"]
    assert 500 < looked.call_count <= len(files) + 1 < 5000


@scenario
def the_output_of_a_command_comes_only_for_its_id(home):
    for tool, text in ("claude", "Exit code 101\nhidden-text"), ("codex", "hidden-text"):
        full_session(home, tool)
        work = home.work(tool)
        assert "hidden-text" not in json.dumps(work) and not home.holds("hidden-text")
        sid = home.ask(tool, command="cargo test")["step"]["id"]
        assert home.ask(tool, output=sid) == {
            "status": "ok", "session": work["session"], "output": {"text": text, "cut": False}}
        assert home.request(tool, output="no") == {"status": "unknown", "reason": "missing"}


@scenario
def only_a_command_has_an_output(home):
    for tool in "claude", "codex":
        full_session(home, tool)
        assert home.ask(tool, output="edit")["output"] is None and home.ask(tool, output="view")["output"] is None
    parts = [{"type": "text", "text": "one"}, {"type": "image", "source": {"data": "AAAA"}},
             {"type": "text", "text": "two"}]
    home.session("claude", call(0, "run", "Bash", {"command": "ls"}), result(1, "run", parts))
    assert home.ask("claude", output="run")["output"] == {"text": "one\ntwo", "cut": False}
    # One record can have several results, and a result can have no text.
    both = result(3, "b", "of b")
    both["message"]["content"] += result(3, "c", "of c")["message"]["content"]
    home.session("claude", call(0, "b", "Bash", {"command": "ls"}), call(1, "c", "Bash", {"command": "date"}), both)
    assert home.ask("claude", output="c")["output"]["text"] == "of c"
    home.session("codex", shell(0, "none", "ls", text=None))
    assert home.ask("codex", output="none")["output"] == {"text": "", "cut": False}


@scenario
def a_long_output_gives_its_end(home):
    home.session("codex", shell(0, "long", "ls", text='"\x1b\u00e9\n' * 200_000 + "end"))
    output = home.ask("codex", output="long")["output"]
    assert output["cut"] and output["text"].endswith("\u00e9\nend") and len(output["text"]) == 64 * 1024


@scenario
def a_long_command_or_a_later_one_cannot_hide_a_file(home):
    command = "cat > src/a.ts <<'EOF'\n" + "a line of code\n" * 100 + "EOF\ncat > src/b.ts"
    home.session("claude", *bash(0, "old", "ls"), *bash(5, "new", command),
                 *[record for n in range(280) for record in bash(10 + n, str(n), f"rg pattern{n} " + "-g '*.md' " * 60)])
    answer = home.ask("claude", since=time(5))
    assert not answer["cut"]["steps"] and len(answer["steps"]) == 281
    assert all(name in texts(answer)[0] for name in ("a.ts", "b.ts"))


@scenario
def claude_has_the_end_of_a_long_output_in_another_file(home):
    results = home.root / f"accounts/claude-default/.claude/projects/p/{ID}/tool-results"
    results.mkdir(parents=True)
    file = results / "b1.txt"
    file.write_text("🙂" * 80_000 + "Tests: 1 failed")
    preview = "<persisted-output>Preview: start ...</persisted-output>"

    def output(path):
        home.session("claude", call(0, "run", "Bash", {"command": "npm test"}),
                     result(1, "run", preview, {"persistedOutputPath": str(path)}))
        return home.ask("claude", output="run")["output"]

    answer = output(file)
    assert answer["cut"] and len(answer["text"]) == 64 * 1024 and answer["text"].endswith("Tests: 1 failed")
    outside = home.root / "tool-results"
    outside.mkdir()
    secret = outside / "other.txt"
    secret.write_text("private")
    assert output(secret)["text"] == preview
    file.unlink()
    assert output(file)["text"] == preview
    file.symlink_to(secret)
    assert output(file)["text"] == preview


@scenario
def a_request_can_come_on_stdin(home):
    full_session(home, "claude")
    answer = home.request("claude", stdin=True, command="cargo test")
    assert answer == home.ask("claude", command="cargo test") and answer["step"]["exit"] == 101


@scenario
def a_wrong_request_is_unknown_and_shows_nothing_of_it(home):
    full_session(home, "claude")
    live = {"tool": "claude", "pid": 72, "cwd": str(home.root)}
    large = json.dumps({"live": live, "secret": "s" * 1024 * 1024})
    for request in "", '{"secret":', '["secret"]', "{}", '{"live":"secret"}', large:
        assert home.program_says(stdin=request) == UNKNOWN
        if len(request) < 100_000:
            assert home.program_says(request) == UNKNOWN
    assert home.program_says("{}", "secret") == UNKNOWN
    for asked in {"command": 1}, {"command": None}, {"output": ["secret"]}:
        assert home.request("claude", **asked) == UNKNOWN
    (home.root / ".workbench-root").write_text("secret")
    assert home.request("claude") == UNKNOWN


@scenario
def an_account_that_goes_during_a_request_gives_no_answer(home):
    full_session(home, "codex")
    home.work("codex")
    home.program("lsof", f'''/usr/bin/touch "{home.root}/accounts/codex-default/.removed"
echo p72
/bin/cat "{home.root}/open"''')
    assert home.request("codex") == {"status": "unknown", "reason": "session"}


a_file_with_no_space_in_the_answer_costs_no_look_at_the_disk()
check(a_large_session_gives_its_newest_work, an_agent_with_very_many_runs_has_the_newest,
      the_output_of_a_command_comes_only_for_its_id, only_a_command_has_an_output, a_long_output_gives_its_end,
      a_long_command_or_a_later_one_cannot_hide_a_file, claude_has_the_end_of_a_long_output_in_another_file,
      a_request_can_come_on_stdin, an_account_that_goes_during_a_request_gives_no_answer,
      a_wrong_request_is_unknown_and_shows_nothing_of_it)
