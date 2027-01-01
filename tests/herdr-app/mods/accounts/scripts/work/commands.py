"""The state and the result of a command, its newest run and the folder where it ran."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from session import (
    bash,
    call,
    check,
    command,
    notice,
    refused,
    result,
    said,
    scenario,
    shell,
    stamp,
    texts,
    time,
    without_details,
)


def state(home, tool, script):
    (step,) = (step for step in home.work(tool)["steps"] if step.get("names") == script)
    return step["state"], step["end"]


@scenario
def a_background_command_has_no_result_until_the_record_gives_one(home):
    def background(second, sid, task):
        return [call(second, sid, "Bash", {"command": f"test {sid}"}),
                result(second + 1, sid, f"Command running in background with ID: {task}", {"backgroundTaskId": task})]

    log = home.session("claude", *background(0, "one", "b1"), *background(2, "two", "b2"),
                       *background(4, "three", "b3"), *background(4, "four", "b4"),
                       call(6, "stop", "TaskStop", {"task_id": "b3"}), result(7, "stop"))
    assert [state(home, "claude", f"test {sid}") for sid in ("one", "two", "three")] == [
        ("running", None), ("running", None), ("stopped", time(7))]
    assert home.ask("claude", command="test one", folder="")["step"] is None
    # The conversation repeats the notice of the queue later, and a description can have the same words.
    first = notice(10, "one", "b1", 'Background command "Expect exit code 7" completed (exit code 0)')
    wrong = notice(9, "two", "b2", 'Background command "t" completed (exit code 0)')["content"]
    home.append(log, call(8, "late", "TaskStop", {"task_id": "b1"}), refused(9, "late", "No such task"),
                said(9, "quote", f"See {wrong}"),
                first, said(12, "echo", first["content"].replace("(exit code 0)", "(exit code 9)")),
                notice(11, "two", "b2", 'Background command "t" failed with exit code 3', "failed"),
                notice(13, "four", "b4", 'Background command "Expect exit code 0" was stopped', "killed"))
    assert state(home, "claude", "test one") == ("done", time(10))
    assert [home.ask("claude", command=f"test {sid}")["step"]["exit"] for sid in ("one", "two")] == [0, 3]
    four = home.ask("claude", command="test four")
    assert four["step"] is None and four["later"] == "stopped"
    # The record has no output of it, only that it started.
    assert home.ask("claude", output="one")["output"] is None


@scenario
def codex_can_give_the_process_before_the_result(home):
    def cell(at, sid, kind, **more):
        return {"timestamp": stamp(at), "type": "response_item", "payload": {"type": kind, "call_id": sid, **more}}

    def running(process):
        return [{"type": "input_text", "text": json.dumps({"session_id": process, "output": "hidden"})}]

    code = 'text(await tools.exec_command({cmd: "npm test", yield_time_ms: 10}))'
    log = home.session("codex", shell(1, "before", "npm test"), shell(2, "other", "npm test:lint"),
                       cell(3, "a", "custom_tool_call", name="exec", input=code))
    assert home.ask("codex", command="npm test")["later"] == "running"
    home.append(log, cell(4, "a", "custom_tool_call_output", output=running(4711)),
                cell(5, "b", "custom_tool_call", name="exec", input="text(await tools.write_stdin({session_id:4711}))"),
                cell(6, "b", "custom_tool_call_output", output=running(4711)),
                shell(7, "different", "ls", process="4712"))
    assert home.ask("codex", command="npm test")["later"] == "running" and not home.holds("hidden")
    assert home.ask("codex", command="npm test:lint")["later"] is None
    home.append(log, shell(3, "new", "npm test", -9, end=9, process="4711"))
    answer = home.ask("codex", command="npm test")
    assert answer["step"]["exit"] == -9 and answer["later"] is None
    home.append(log, cell(10, "c", "function_call", name="exec_command", arguments=json.dumps({"cmd": "npm test"})),
                cell(11, "c", "function_call_output", output="Process running with session ID 111\nOutput:\nready"))
    assert home.ask("codex", command="npm test")["later"] == "running"
    home.append(log, shell(12, "last", "npm test", process="111"))
    assert home.ask("codex", command="npm test")["later"] is None


@scenario
def only_a_notice_can_end_a_background_command(home):
    text = notice(3, "c", "b", 'Background command "x" completed (exit code 0)')["content"]
    log = home.session("claude", call(1, "c", "Bash", {"command": "npm test"}),
                       result(2, "c", "", {"backgroundTaskId": "b"}), result(2, "c", "done"),
                       {**said(3, "p", text), "origin": {"kind": "human"}},
                       {"type": "attachment", "attachment": {"prompt": text, "commandMode": "prompt"}})
    assert home.ask("claude", command="npm test")["later"] == "running"
    frame = "[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated message.\n\n"
    home.append(log, {**said(4, "n", frame + text), "origin": {"kind": "task-notification"}})
    assert home.ask("claude", command="npm test")["step"]["exit"] == 0


@scenario
def claude_can_leave_out_a_cd_to_the_current_folder(home):
    repo, folder = home.file("repo"), home.file("repo/app")
    home.folder("repo/app")
    script = f"cd {folder} && npm test"
    first, end = bash(1, "a", "npm test", folder)
    first["wireToolInputs"] = {"a": {"command": script}}
    home.session("claude", first, end)
    assert home.ask("claude", command=script, folder=repo)["step"]["folder"] == folder
    assert home.ask("claude", command="npm test")["step"]["id"] == "a"
    old, result_of_old = bash(0, "old", script, repo)
    result_of_old["cwd"] = folder
    home.session("claude", old, result_of_old, first, refused(2, "a", "Exit code 1\n1 failed", cwd=folder))
    assert home.ask("claude", command=script, folder=repo)["step"]["exit"] == 1
    first["cwd"] = repo
    home.session("claude", old, result_of_old, first, end)
    assert home.ask("claude", command=script, folder=repo)["later"] == "stopped"
    home.session("claude", first, end)
    assert home.ask("claude", command=script, folder=repo)["step"] is None


@scenario
def a_background_command_can_have_only_its_text(home):
    starts = ("Command running in background with ID: b0. Output is being written to: /x",
              "Command was manually backgrounded by user with ID: b1. Output is being written to: /x",
              "Command was moved to the background (ID: b2) so that a message can reach you.",
              "a line\nCommand did not complete within its 120s timeout and was moved to the background (ID: b3).")
    records = [record for n, text in enumerate(starts) for record in (
        call(n, f"run-{n}", "Bash", {"command": f"test {n}"}), without_details(result(n, f"run-{n}", text)))]
    log = home.session("claude", *records)
    assert [state(home, "claude", f"test {n}") for n in range(4)] == [("running", None)] * 4
    # A copy of a record changes nothing, and TaskStop knows a command by the ID in its text.
    home.append(log, *records, notice(10, "run-0", "b0", 'Background command "t" failed with exit code 3', "failed"),
                call(11, "stop", "TaskStop", {"task_id": "b2"}), result(12, "stop"))
    assert home.ask("claude", command="test 0")["step"]["exit"] == 3
    assert [state(home, "claude", f"test {n}")[0] for n in (1, 2, 3)] == ["running", "stopped", "running"]
    # A program can print the same words, and so can a file.
    home.session("claude", *bash(0, "print", "cat log", text=starts[0]), call(2, "bad", "Bash", {"command": "sh run"}),
                 without_details(refused(3, "bad", f"Exit code 1\n{starts[0]}")),
                 call(4, "read", "Read", {"file_path": "/log"}), without_details(result(5, "read", starts[0])))
    assert [home.ask("claude", command=script)["step"]["exit"] for script in ("cat log", "sh run")] == [0, 1]
    assert len(home.work("claude")["steps"]) == 2
    # A long output can quote the start of another call.
    home.session("claude", call(1, "out", "Bash", {"command": "cat log"}),
                 without_details(result(2, "out", "x" * 500 + "\n" + starts[0])),
                 call(3, "bad", "Bash", {"command": "npm test"}), refused(4, "bad", "Exit code 0000000001"))
    assert home.ask("claude", command="cat log")["step"]["exit"] == 0
    assert home.ask("claude", command="npm test")["later"] == "stopped"


@scenario
def a_command_without_an_exit_code_has_no_result(home):
    log = home.session("claude", call(0, "run", "Bash", {"command": "npm test"}),
                       result(1, "run", "", {"backgroundTaskId": "b1"}), notice(1, "run", "b1", "It goes on", ""))
    assert state(home, "claude", "npm test") == ("running", None)
    home.append(log, notice(2, "run", "b1", 'Background command "t" completed'))
    answer = home.ask("claude", command="npm test")
    assert (answer["step"], answer["later"]) == (None, "stopped")
    home.session("codex", shell(0, "run", "npm test"))
    log = home.root / (home.root / "open").read_text()[1:-1]
    home.write(log, log.read_text().replace('"exit_code":0', '"exit_code":null'))
    answer = home.ask("codex", command="npm test")
    assert (answer["step"], answer["later"]) == (None, "stopped")


@scenario
def a_result_without_details_does_not_tell_that_nothing_was_found(home):
    # Claude Code says only in the details that such a program ended with 1.
    clear = "npm test", "npm test; date", "npm test -- find"
    unclear = ("rg x", "npm test && test -f log", "[ -f log ]", "set -o pipefail; npm test | grep pass", "A=1 diff a b",
               "/usr/bin/find . -name x", "git diff --exit-code")
    scripts = clear + unclear
    for details in True, False:
        home.session("claude", *(record if details else without_details(record) for n, script in enumerate(scripts)
                                 for record in bash(n, f"run-{n}", script)))
        masked = [home.ask("claude", command=script)["step"]["masked"] for script in scripts]
        assert masked == [False, True, False] + [not details] * len(unclear)


@scenario
def another_command_of_the_turn_can_change_the_folder(home):
    # Each call has the folder from before the turn.
    home.checkout("copy")
    repo, copy = home.file("repo"), home.file("copy")

    def folders(moved, *more):
        home.session("claude", call(0, "go", "Bash", {"command": "cd ../copy"}, repo),
                     call(1, "test", "Bash", {"command": "npm test"}, repo),
                     call(1, "path", "Bash", {"command": f"cd {repo} && npm test"}, repo),
                     result(2, "go", cwd=moved), result(4, "test", cwd=moved), result(5, "path", cwd=repo),
                     *bash(6, "next", "npm run lint", moved))
        return [home.ask("claude", command=script)["step"]["folder"]
                for script in ("npm test", f"cd {repo} && npm test", "npm run lint")]

    assert folders(copy) == [None, repo, copy]
    assert folders(repo) == [repo, repo, repo]


@scenario
def only_a_command_and_what_still_runs_is_a_step(home):
    home.session("claude", call(0, "read", "Read", {"file_path": "/a"}), result(1, "read"), *bash(2, "test", "ls"),
                 call(4, "edit", "Edit", {"file_path": "/a"}), call(5, "view", "Read", {"file_path": "/b"}))
    assert home.work("claude")["steps"] == [
        {"kind": "command", "at": time(2), "end": time(3), "state": "done", "names": "ls"},
        {"kind": "edit", "at": time(4), "end": None, "state": "running"},
        {"kind": "tool", "at": time(5), "end": None, "state": "running"}]


@scenario
def a_refused_call_has_no_result(home):
    home.session("claude", call(0, "deny", "Bash", {"command": "cargo test"}),
                 refused(1, "deny", "Permission was denied: Exit code 7"),
                 call(2, "edit", "Edit", {"file_path": home.file("repo/a.rs")}),
                 refused(3, "edit", "File has not been read yet"),
                 call(4, "agent", "Agent", {"subagent_type": "reviewer"}), refused(5, "agent", "No such agent"),
                 call(6, "none", "Bash", {"command": "rg nothing"}),
                 result(7, "none", "", {"returnCodeInterpretation": "No matches found"}),
                 call(8, "killed", "Bash", {"command": "sleep 9"}), result(9, "killed", "", {"interrupted": True}))
    answer = home.work("claude")
    assert [step["state"] for step in answer["steps"]] == ["stopped", "done", "stopped"]
    assert not answer["files"] and not answer["agents"]
    assert home.ask("claude", command="rg nothing")["step"]["exit"] == 1
    assert home.ask("claude", command="cargo test")["later"] == "stopped"


@scenario
def a_command_gives_its_newest_finished_run(home):
    long = "x" * 2000
    home.session("claude", *bash(0, "old", "cargo test"), *bash(2, "new", " cargo test\n", text="hidden", code=101),
                 call(4, "denied", "Bash", {"command": "cargo test"}), refused(5, "denied", "Permission was denied"),
                 *bash(6, "masked", "cargo test | tail"), *bash(8, "one", f"echo {long}1"),
                 *bash(10, "two", f"echo {long}2"), call(12, "running", "Bash", {"command": "cargo test"}))
    answer = home.ask("claude", command="cargo test\n")
    assert answer == {"status": "ok", "session": home.work("claude")["session"], "here": False, "mixed": False,
                      "later": "running", "step": {"id": "new", "agent": "", "at": time(2), "end": time(3),
                                                   "folder": "/repo", "exit": 101, "masked": False}}
    assert home.ask("claude", command="cargo test | tail")["step"]["masked"]
    # Only the old reader cuts the text after 1000 characters.
    shown = [f"echo {long}{n}" for n in (1, 2)]
    assert texts(home.work("claude"))[-3:-1] == shown
    for sid, end in ("one", 1), ("two", 2):
        assert home.ask("claude", command=f"echo {long}{end}")["step"]["id"] == sid
    assert home.ask("claude", command="cargo")["step"] is None
    # A quote that never ends is no error of the reader.
    home.session("claude", *bash(0, "open", "echo 'a", code=1))
    assert home.ask("claude", command="echo 'a")["step"]["masked"]


@scenario
def a_command_gives_its_newest_run_in_one_checkout(home):
    home.folder("repo/app", "repo/web")
    home.checkout("repo/inner", "copy")
    lost = 'cd "$X" && npm run lint'
    runs = (("app", "repo/app", "cargo test"), ("copy", "copy", "cargo test"), ("inner", "repo/inner", "cargo test"),
            ("only", "copy", "npm test"), ("lost", "repo", lost))
    home.session("claude", *(record for n, (sid, folder, script) in enumerate(runs)
                             for record in bash(n, sid, script, home.file(folder))))

    def find(script, folder):
        answer = home.ask("claude", command=script, folder=home.file(folder))
        step = answer["step"] or {"id": None, "folder": None}
        return step["id"], answer["here"], step["folder"]

    app, copy = home.file("repo/app"), home.file("copy")
    assert find("cargo test", "repo") == find("cargo test", "repo/app") == find("cargo test", "repo/web") == (
        "app", True, app)
    assert find("cargo test", "repo/gone")[1] is False
    assert find("cargo test", "copy") == ("copy", True, copy)
    assert find("npm test", "repo") == ("only", False, copy)
    assert find(lost, "repo") == ("lost", False, None)
    assert find("ls", "repo") == (None, False, None)
    # Outside Git only the folder itself counts, and a folder that is gone is no proof.
    home.folder("plain", "other")
    home.session("claude", *bash(0, "out", "npm test", home.file("other")))
    assert find("npm test", "plain") == ("out", False, home.file("other"))
    assert find("npm test", "other") == ("out", True, home.file("other"))
    home.session("claude", *bash(0, "only", "npm test", copy))
    assert find("npm test", "") == find("npm test", "gone") == ("only", False, copy)


@scenario
def a_command_tells_of_newer_runs_without_a_result(home):
    home.folder("repo/api", "repo/web")
    home.checkout("copy")
    lost = 'cd "$X" && npm run fmt'
    runs = (("api", "repo/api", "npm test", True), ("web", "repo/web", "npm test", True),
            ("again", "repo/web", "npm test", True), ("lint", "repo", "npm run lint", True),
            ("hung", "repo", "npm run lint", False), ("build", "repo", "npm run build", False),
            ("built", "repo", "npm run build", True), ("types", "repo", "npx tsc", True),
            ("copied", "copy", "npx tsc", False), ("fmt", "repo", lost, True), ("unknown", "repo", lost, False),
            ("e2e", "repo", "npm run e2e", True), ("nowhere", "repo/gone", "npm run e2e", False))
    home.session("claude", *(record for n, (sid, folder, script, done) in enumerate(runs) for record in (
        call(n, sid, "Bash", {"command": script}, home.file(folder)), result(n, sid, "", {"interrupted": not done}))))

    def find(script, folder="repo"):
        answer = home.ask("claude", command=script, folder=home.file(folder))
        return answer["step"]["id"], answer["mixed"], answer["later"]

    assert find("npm test") == ("again", False, None)
    assert find("npm run lint") == ("lint", False, "stopped")
    assert find("npm run build") == find("npm run build", "") == ("built", False, None)
    assert find("npm run e2e") == ("e2e", False, "stopped"), "it can have been in this checkout"
    assert find(lost) == ("fmt", False, "stopped")
    # A run in another checkout says nothing of this one.
    assert find("npx tsc") == ("types", False, None)
    assert find("npx tsc", "") == ("types", False, "stopped")


@scenario
def a_command_tells_if_its_last_results_differ_between_folders(home):
    home.folder("repo/api", "repo/web")
    home.checkout("copy")
    runs = (("repo/api", "npm test", 1), ("repo/web", "npm test", 0), ("repo/api", "npm run lint", 1),
            ("repo/api", "npm run lint", 0), ("repo/web", "npm run lint", 0), ("repo/api", "npx tsc", 127),
            ("copy", "npx tsc", 1), ("repo/web", "npx tsc", 0), ("repo/api", "npx knip", 126), ("repo", "npx knip", 0))
    home.session("claude", *(record for n, (folder, script, code) in enumerate(runs)
                             for record in bash(n, f"run-{n}", script, home.file(folder), code=code)))
    for script, mixed in ("npm test", True), ("npm run lint", False), ("npx tsc", False), ("npx knip", False):
        assert home.ask("claude", command=script, folder=home.file("repo"))["mixed"] == mixed, script


FOLDERS = (
    ("cargo test", "repo"),
    ("cd app && cargo test", "repo/app"),
    ("set -o pipefail; cd app && cargo test | tail -5", "repo/app"),
    ("cd 'app' && FOO=1 cargo test", "repo/app"),
    ("cd {alias} && cargo test", "copy"),
    ("cd link && cargo test", "copy/tests"),
    ("cd ../copy && cargo test", "copy"),
    ("cd {gone}/x && cargo test", "gone/x"),  # It was in no checkout.
    ("cd trees/x && cargo test", None),  # It can have been a checkout of its own.
    ("cd /tmp/co* && cargo test", None),
    ("cd - && cargo test", None),
    ("cd app && npm test && cd ../inner && npm test", None),
    ("npm test && cd app && npm test", None),
    ("CDPATH=/tmp cd app && cargo test", None),
    ("pytest {copy}/tests", None),
    ("bash {copy}/test.sh", None),
    ("pytest inner/tests/a.py", None),
    ("pytest app/a.py", "repo"),
    ('python3 -m pytest "$COPY"', None),
    ("make test DIR=../copy", None),
    ("npx vitest run -t /orders", "repo"),
    ("npm test 2>/dev/null", "repo"),
    ("curl -f http://localhost:3000/a/b", "repo"),
    ("git diff origin/main", "repo"),
)


def folder_of(home, tool, script):
    return home.ask(tool, command=script)["step"]["folder"]


def record_folders(home, cases, *tools):
    home.folder("repo/app", "copy/tests")
    home.checkout("repo/inner", "copy", "repo/a,b", "repo/in ner")
    (home.root / "broken").symlink_to(home.root / "nowhere")
    (home.root / "repo/link").symlink_to(home.root / "copy/tests")
    (home.root / "alias").symlink_to(home.root / "copy")
    for name in "copy", "alias", "gone", "broken":
        cases = [(script.replace(f"{{{name}}}", home.file(name)), folder) for script, folder in cases]
    for tool in tools:
        home.session(tool, *(record for n, (script, _) in enumerate(cases)
                             for record in command(tool, n, f"run-{n}", script, cwd=home.file("repo"))))
        for script, folder in cases:
            assert folder_of(home, tool, script) == (folder and home.file(folder)), script


@scenario
def a_command_has_the_real_folder_where_it_ran(home):
    record_folders(home, FOLDERS, "claude", "codex")


@scenario
def a_command_with_an_unclear_path_has_no_folder(home):
    record_folders(home, (
        ("bash -c 'cd {copy} && cargo test'", None), ("make -C ../copy test", None),
        ("make -C../copy test", None), ("make -C inner test", None),
        ("cargo test --target-dir {copy}", None), ("git -C {copy} status", None),
        ('pytest -k "$NAME"', None), ("cd link/.. && cargo test", None),
        ("pytest app/gone/a.py", None),  # A checkout that is gone can have been there.
        ("make -Cinner test", None), ("make -sC../copy test", None), ("make -C app -Iapp test", "repo"),
        ("vitest --config file://{copy}/tests/a.ts", None), ("PYTHONPATH=app:{copy}/tests pytest", None),
        ("jest --projects=.,{copy}", None), ("curl -d @{copy}/tests http://localhost:3000", None),
        ("npm test -- -t 'renders the /orders page: a, b'", "repo"), ("bash -c 'make -C ../copy test'", None),
        ("bash -c 'cd app'", None), ("bash -c 'cargo test'", "repo"), ("bash -c 'bash -c \"ls ../copy/tests\"'", None),
        ("pytest a,b/x", None), ("pytest 'in ner/x'", None), ("inner --version", "repo"), ("ls /", None),
        ("ls /usr/bin", None), ("set -o pipefail; npm test | /usr/bin/tail -5", "repo"),
        ("cd && cargo test", None), ("cd app web && cargo test", None), ("cd {gone}/../gone && cargo test", None),
        ("cd {broken} && cargo test", None), ("chdir app && npm test", None), ("pushd app && npm test", None),
        ("popd && npm test", None), ("set -o pipefail; cd ../copy | cargo test", None), ("cd ../copy", "copy"),
        ("cat /dev/null ../repo/app /repo-gone", "repo"), ("/usr/bin/make test", "repo"),
        ("{copy}/run-tests", None), ("npm test > {copy}/log 2>&1", "repo")), "claude")


@scenario
def codex_gives_the_folder_as_a_url(home):
    folder = home.file("a b%é")
    home.folder("a b%é")
    url = folder.replace("%", "%25").replace(" ", "%20").replace("é", "%C3%A9")
    home.session("codex", shell(0, "run", "cargo test", cwd=f"file://{url}"))
    assert folder_of(home, "codex", "cargo test") == folder
    home.session("codex", shell(0, "run", "ls", cwd="/"))
    assert folder_of(home, "codex", "ls") == "/"


check(codex_can_give_the_process_before_the_result, only_a_notice_can_end_a_background_command,
      claude_can_leave_out_a_cd_to_the_current_folder,
      a_background_command_has_no_result_until_the_record_gives_one, a_background_command_can_have_only_its_text,
      a_command_without_an_exit_code_has_no_result, a_result_without_details_does_not_tell_that_nothing_was_found,
      another_command_of_the_turn_can_change_the_folder, only_a_command_and_what_still_runs_is_a_step,
      a_refused_call_has_no_result,
      a_command_gives_its_newest_finished_run, a_command_gives_its_newest_run_in_one_checkout,
      a_command_tells_of_newer_runs_without_a_result, a_command_tells_if_its_last_results_differ_between_folders,
      a_command_has_the_real_folder_where_it_ran, a_command_with_an_unclear_path_has_no_folder,
      codex_gives_the_folder_as_a_url)
