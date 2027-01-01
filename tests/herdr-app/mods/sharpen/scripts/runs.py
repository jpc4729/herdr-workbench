"""Run sharpen.py with each fake tool: its command, account, errors, models and history. It calls no model."""

import json
import stat
import sys
from pathlib import Path
from uuid import UUID

sys.path.append(str(Path(__file__).parent / "support"))
from world import AGY_ID, OUTPUTS, REPO, RULE, SECRET, SKILL, agy_result, json_result, test


def main(w):
    home, state, folder, skill, module = w.home, w.state, w.folder, w.skill, w.module
    rules, reply, request_ = module("rules"), module("reply"), module("request")
    helper, plan, calls, entries, request, go = w.helper, w.plan, w.calls, w.entries, w.request, w.go
    bin_ = w.bin
    # C10: a private folder.
    assert stat.S_IMODE(folder.stat().st_mode) == 0o700

    # C11, C12, C14: how each CLI is called. The prompt and the rules are only on stdin.
    for tool, out in OUTPUTS.items():
        plan(out=out, init=AGY_ID if tool == "agy" else None)
        entry = go(tool)
        assert (entry["state"], entry["result"], entry["note"]) == ("done", "Find the cause.\n\nFix it.", "Assumed: it runs in this repo."), entry
        assert (entry["prompt"], entry["name"], entry["effort"], entry["title"]) == (SECRET, "Opus 5.6", "low", "Fix the cause")
        call, *after = calls()
        args = call["args"]
        assert SECRET not in " ".join(args) and "RULETEXT" not in " ".join(args)
        text = call["stdin"]
        if tool == "agy":
            message = json.loads(text)
            assert list(message) == ["event", "message"] and message["event"] == "user" and text.count("\n") == 1
            text = message["message"]["content"]
        assert text.index("Turn the rough prompt") < text.index(RULE) < text.index("Give the prompt in one code block") < text.index(SECRET)
        for absent in ("READTEXT", 'name: "sharpen-prompt"'):
            assert absent not in text, absent
        for added in ("Use no tools.", "Ask no questions.", "starts with `Title: `", "Make the prompt stand alone", "knows nothing of the user's work"):
            assert added in text, added
        for absent in ("Keep references", "already knows the repo", "# Session", "USETEXT"):
            assert absent not in text, absent
        assert call["files"] == [] and call["mode"] == 0o700 and not Path(call["cwd"]).exists()
        account = home / "accounts" / f"{tool}-default"
        if tool == "agy":
            assert call["env"]["HOME"] == str(account) and call["env"]["TMPDIR"] == str(account / "tmp")
            assert call["env"]["XDG_STATE_HOME"] == str(account / ".local/state")
        else:
            assert not Path(call["env"]["HOME"]).is_relative_to(home) and "XDG_STATE_HOME" not in call["env"]
        assert call["env"]["PATH"] == f"{bin_}:/bin:/usr/bin" and Path(call["cwd"]).parent == home / "tmp"
        configs = {"claude": "CLAUDE_CONFIG_DIR", "codex": "CODEX_HOME", "grok": "GROK_HOME", "agy": "GEMINI_HOME"}
        assert call["env"][configs[tool]] == str(account / (".gemini" if tool == "agy" else f".{tool}"))
        if tool == "agy":
            assert call["env"]["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] == "1"
        wrong = {"ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "WORKBENCH_ROOT"}
        assert not (wrong | (set(configs.values()) - {configs[tool]})) & set(call["env"])
        joined = "\0".join(args)
        for words in {
            "claude": (["-p"], ["--safe-mode"], ["--tools", ""], ["--no-session-persistence"], ["--model", "opus"], ["--effort", "low"]),
            "codex": (["exec"], ["--ephemeral"], ["--ignore-user-config"], ["-s", "read-only"], ["--disable", "shell_tool"], ["-m", "opus"], ["--effort", "low"]),
            "grok": (["-p", "-"], ["--permission-mode", "dontAsk"], ["-m", "opus"], ["--effort", "low"]),
            "agy": (["--input-format", "stream-json"], ["--output-format", "stream-json"], ["--no-server"], ["--model", "opus"], ["--effort", "low"]),
        }[tool]:
            assert "\0".join(words) in joined, (tool, words)
        # C13: only the exact session of this run is deleted.
        if tool == "grok":
            session = args[args.index("-s") + 1]
            assert str(UUID(session)) == session
            assert [c["args"] for c in after] == [["sessions", "delete", session]]
        elif tool == "agy":
            assert [c["args"] for c in after] == [["conversations", "clean", "--yes", AGY_ID]]
        else:
            assert after == []
        path = folder / f"{entry['id']}.json"
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert all(path.suffix == ".json" for path in folder.iterdir()), "no lock, marker or temp file stays"

    # Keep the checks of session.py for all providers and on cleanup.
    plan(out=json_result())
    default = home / "accounts/claude-default/.pending"
    default.touch()
    assert go()["state"] == "done"
    assert calls()[0]["env"]["CLAUDE_CONFIG_DIR"] == str(home / "accounts/claude-team/.claude")
    (home / "accounts/claude-team/.pending").touch()
    plan(out=json_result())
    assert "Connect" in go()["error"] and not (home / "log").exists()
    default.unlink()
    agy = home / "accounts/agy-default/.ready"
    agy.write_text("other@example.com")
    plan(out=agy_result())
    assert go("agy")["state"] == "failed" and not (home / "log").exists()
    agy.write_text("agy@example.com")

    # No effort: no flag.
    plan(out=json_result())
    go(effort="")
    assert "--effort" not in calls()[0]["args"]

    # C13: with no exact ID, or with two, agy deletes nothing.
    for first, last in ((None, None), ("--older-than", "--older-than"), ("ABCDEF00" + AGY_ID[8:],) * 2, (str(UUID(int=8)), AGY_ID)):
        plan(out=agy_result(conversation_id=last), init=first)
        assert go("agy")["state"] == "done"
        assert len(calls()) == 1, first

    # C14: a missing section, or no skill, fails the run before any call.
    for name in ("Read", "Write", "Report"):
        skill.write_text(SKILL.replace(f"# {name}\n", "Other\n"))
        plan(out=json_result())
        entry = go()
        assert entry["state"] == "failed" and f"“{name}”" in entry["error"] and entry["prompt"] == SECRET, entry
        assert not (home / "log").exists()
    skill.unlink()
    assert "rules are missing" in go()["error"]
    skill.write_text(SKILL)
    # The headings of the real skill in this repo still fit.
    real = REPO / "skills/sharpen-prompt/SKILL.md"
    rules.SKILL = real
    rules.SESSION_RULES = real.parent / "references/session.md"
    assert "Use at most" in rules.rules() and "at most 8 reads" not in rules.rules()
    assert "Later turns win." in rules.rules("text") and "session.py" not in rules.rules("text")

    # A failed run keeps its prompt and gives a plain reason.
    for tool, what, expected in (
        ("claude", {"out": json_result("You've hit your limit · resets 3pm", is_error=True), "code": 1}, "This Claude account is at its limit."),
        ("claude", {"out": json_result("Not logged in · Please run /login", is_error=True), "code": 1}, "Claude Code is not signed in. Reconnect the account in Workbench."),
        ("codex", {"out": json.dumps({"type": "turn.failed", "error": {"message": "stream closed"}}), "code": 1}, "Codex failed: stream closed"),
        ("grok", {"err": "Error: unknown model\nmore", "code": 1}, "Grok failed: unknown model"),
        ("agy", {"out": agy_result("half", status="ERROR", error="RESOURCE_EXHAUSTED"), "code": 3}, "This Antigravity account is at its limit."),
        ("claude", {"out": json_result("")}, "Claude Code gave no result."),
        ("claude", {"out": json_result("```\n```")}, "Claude Code gave no result."),
        ("codex", {"out": '{"type":"item.completed"}'}, "Codex gave a reply that Workbench cannot read."),
    ):
        plan(**what)
        entry = go(tool)
        assert (entry["state"], entry["error"], entry["prompt"]) == ("failed", expected, SECRET), entry
    (bin_ / "grok").rename(home / "away")
    assert go("grok")["error"] == "Grok is not installed."
    (home / "away").rename(bin_ / "grok")

    # JSON allows these line breaks raw in a string, so they do not end a row.
    plan(out=json.dumps({"type": "item.completed", "item": {"type": "agent_message", "text": "Fix\u2028a\u2029b\u0085c."}}, ensure_ascii=False) + '\n{"type":"turn.completed"}')
    assert go("codex")["result"] == "Fix\u2028a\u2029b\u0085c."

    # A request is checked before any call.
    for bad in ({"tool": "rm"}, {"model": "--dangerously-skip-permissions"}, {"effort": "--x"}, {"prompt": " "}, {"prompt": "x" * 50_001}, {"name": 1}, {"thread": "../x"}, {"thread": 7}):
        try:
            request_.check({**request_.kept({"tool": "claude", "model": "opus", "name": "Opus", "effort": "", "prompt": SECRET, "session": None, "repo": None, "thread": None, **bad}), **bad})
            said = ""
        except module("failure").Failure as failure:
            said = str(failure)
        assert said == f"The request has no valid {next(iter(bad))}.", bad
    plan(out=json_result())
    assert go(tool="rm")["error"] == "The request has no valid tool." and not (home / "log").exists()
    for args in (["run", "../x"], ["run"], ["stop", "x"], ["clear", "all"], []):
        assert helper(*args, check=False).returncode != 0, args

    # The title never stays in the prompt or the note, and a prompt can have a title line of its own.
    titled = reply.titled
    block = "```\nFix it.\nTitle: mine\n```"
    for said, expected in (
        (f"{block}\nAssumed: a.\n\n**Title:** “Fix it.”\n", (f"{block}\nAssumed: a.", "Fix it")),
        (f"{block}\nTitle: `Fix`\nAssumed: a.", (f"{block}\nAssumed: a.", "Fix")),
        ("Fix it.\n\nTitle: Fix", ("Fix it.", "Fix")),
        (f"{block}\nTitle: {'long ' * 40}", (block, ("long " * 16).strip())),
        (block, (block, "")),
        ("Title: mine\nFix it.", ("Title: mine\nFix it.", "")),
    ):
        assert titled(said) == expected, titled(said)

    # The reply: one block is the prompt, and anything else stays whole.
    split = reply.split
    assert split("Here:\n````md\nRun:\n```sh\nls\n```\n````\nAssumed: a.\n\nOptional: b.") == ("Run:\n```sh\nls\n```", "Assumed: a.\nOptional: b.")
    two = "```\none\n```\nand\n```\ntwo\n```"
    assert split(two) == (two, "") and split(" Fix it. ") == ("Fix it.", "")
    error = "Here is the error:\n```\nE1\n```\nFind the cause and fix it."
    assert split(error) == (error, "")
    version = "The version check fails with this error:\n```\nE1\n```\nFix it."
    assert split(version) == (version, "")
    assert split("**Sharpened prompt:**\n```\nFix it.\n```") == ("Fix it.", "") and split("Here is the prompt:\n```\nFix it.\n```") == ("Fix it.", "")

    # C16: the models of each CLI. A broken one hides only its own group.
    models = {
        "claude": json.dumps({"type": "control_response", "response": {"response": {"models": [
            {"value": "default", "displayName": "Default", "description": "Opus 5.6 · x"},
            {"value": "opus", "displayName": "Opus", "description": "Opus 5.6 · For complex work", "supportedEffortLevels": ["low", "high"]},
            {"value": "haiku", "displayName": "Haiku", "description": "Haiku 5.5 · Fast"}]}}}),
        "codex": json.dumps({"models": [
            {"slug": "gpt-6", "display_name": "GPT-6", "visibility": "list", "supported_reasoning_levels": [{"effort": "low"}]},
            {"slug": "gpt-hidden", "display_name": "Hidden", "visibility": "hide", "supported_reasoning_levels": []}]}),
        "grok": "You are logged in.\n\nDefault model: grok-4.7\n\nAvailable models:\n  - default\n  * grok-4.7 (default)\n  - gpt-6\n",
        "agy": "Fetching available models...\ngemini-4-low\tGemini 4 (Low)\n",
    }
    plan(models=models)
    groups = json.loads(helper("models").stdout)["groups"]
    assert [(g["tool"], [(m["id"], m["name"], m["efforts"]) for m in g["models"]]) for g in groups] == [
        ("claude", [("opus", "Opus 5.6", ["low", "high"]), ("haiku", "Haiku 5.5", [])]),
        ("codex", [("gpt-6", "GPT-6", ["low"])]),
        ("grok", [("grok-4.7", "grok-4.7", ["low", "medium", "high", ""]), ("gpt-6", "gpt-6", ["low", "medium", "high", ""])]),
        ("agy", [("gemini-4-low", "Gemini 4 (Low)", [])]),
    ]
    asked = {call["tool"]: call for call in calls()}
    (sent,) = asked["claude"]["stdin"].splitlines()
    assert json.loads(sent)["request"] == {"subtype": "initialize"}
    del models["codex"]
    plan(models=models)
    assert [g["tool"] for g in json.loads(helper("models").stdout)["groups"]] == ["claude", "grok", "agy"]

    # A thread gives the model its own earlier turns, oldest first, and nothing of another one.
    helper("clear", *(e["id"] for e in entries()))
    plan(out=json_result())
    one = request(age=90_000, state="done", prompt="notes for 2.3\n# Rough prompt", result="Write the notes.\n\nFor 2.3.")
    # The panel writes a thread again after Undo, and cannot choose the mode of a file.
    (folder / f"{one}.json").chmod(0o644)
    assert one in [e["id"] for e in entries()] and stat.S_IMODE((folder / f"{one}.json").stat().st_mode) == 0o600
    request(age=80_000, state="done", prompt="OTHERPROMPT", result="OTHERRESULT")
    request(age=70_000, state="failed", prompt="FAILEDTEXT", error="No.", thread=one)
    request(age=60_000, state="done", prompt="shorter", result="Write short notes.", thread=one)
    entry = go(prompt="only for admins", thread=one)
    assert (entry["state"], entry["thread"], entry["prompt"]) == ("done", one, "only for admins")
    sent = calls()[-1]["stdin"]
    thread = sent[sent.index("# Thread\n"):]
    assert thread.startswith("""# Thread

The user:
| notes for 2.3
| # Rough prompt

Your version:
| Write the notes.
|\x20
| For 2.3.

The user:
| shorter

Your version:
| Write short notes.

# Rough prompt
"""), thread
    assert thread.endswith("\nonly for admins\n") and "change in your last version" in sent
    assert not any(word in sent for word in ("OTHERPROMPT", "OTHERRESULT", "FAILEDTEXT"))
    assert "# Thread" not in (go(), calls()[-1]["stdin"])[1]
    # A thread with no result yet has no turns, and one that is deleted says so.
    tried = request(age=50_000, state="failed", error="No.")
    assert go(thread=tried)["state"] == "done" and "# Thread" not in calls()[-1]["stdin"]
    plan(out=json_result())
    lost = go(thread="1700000000000-0000000a")
    assert (lost["state"], lost["error"]) == ("failed", "The earlier prompts of this thread are deleted.") and not (home / "log").exists()
    assert go(thread="1700000000000-0000000a")["error"] == lost["error"] and not (home / "log").exists(), "nor does another try run alone"
    # The model also gets its notes, which the user can answer, and the result of a run that crashed after it.
    plan(out=json_result())
    asked = request(age=45_000, state="done", prompt="fix it", result="Fix it.", note="Fill in: the branch.")
    request(age=44_000, state="running", prompt="CRASHEDTURN", result="Fix it now.", thread=asked)
    go(prompt="it is main", thread=asked)
    sent = calls()[-1]["stdin"]
    assert "| Fix it.\n\nYour note:\n| Fill in: the branch.\n\nThe user:\n| CRASHEDTURN\n\nYour version:\n| Fix it now.\n" in sent
    # Not while another run of the thread goes on, such as in a second window.
    plan(out=json_result())
    request(age=1_000, thread=asked)
    twice = go(thread=asked)
    assert twice["state"] == "failed" and twice["error"].startswith("Another run of this thread has not ended.") and not (home / "log").exists()
    # A thread that began in an input box keeps the rules for that.
    plan(out=json_result())
    typed = request(age=43_000, state="done", result="Do the plan.", typed=True)
    go(thread=typed)
    assert rules.WITH_DRAFT in calls()[-1]["stdin"] and rules.WITH_UNREAD in calls()[-1]["stdin"]
    # An entry that this program did not write cannot break the list.
    odd = [request(age=42_000, state="done", result="x", thread=["x"]), request(age=41_000, state="done")]
    shown = {e["id"]: e for e in entries()}
    assert shown[odd[0]]["thread"] is None and (shown[odd[1]]["state"], shown[odd[1]]["error"]) == ("failed", "This prompt has no result.")
    # The newest turns stay if the thread is too long, and the last one always.
    long = request(age=40_000, state="done", prompt="FIRSTTURN", result="a" * 60_000)
    request(age=30_000, state="done", prompt="SECONDTURN", result="b" * 60_000, thread=long)
    go(thread=long)
    sent = calls()[-1]["stdin"]
    assert "SECONDTURN" in sent and "FIRSTTURN" not in sent and "[the older turns are left out]\n\nThe user:\n| SECONDTURN" in sent
    go(thread=request(age=20_000, state="done", prompt="THIRDTURN", result="c" * 120_000))
    assert "THIRDTURN" in calls()[-1]["stdin"] and "older turns" not in calls()[-1]["stdin"]
    # C10: clear deletes only the files of this tool, and the newest 200 stay.
    helper("clear", *(e["id"] for e in entries()))
    (folder / "keep.txt").write_text("mine")
    for entry in entries():  # a new request can still start
        (folder / f"{entry['id']}.json").unlink()
    old = [request(age=1_000_000 - n, state="done", result="x") for n in range(205)]
    plan(out=json_result())
    last = go()["id"]
    kept = [e["id"] for e in entries()]
    assert kept == [*old[6:], last]
    # A thread goes as a whole, and by its newest entry.
    helper("clear", *old[6:], last)
    first = request(age=2_000_000, state="done", result="x")
    gone = [request(age=1_900_000, state="done", result="x")]
    gone.append(request(age=1_800_000, state="done", result="x", thread=gone[0]))
    old = [request(age=1_000_000 - n, state="done", result="x") for n in range(196)]
    follow = request(age=500, state="done", result="x", thread=first)
    plan(out=json_result())
    last = go()["id"]
    assert [e["id"] for e in entries()] == [first, *old, follow, last]
    helper("clear", first, follow)
    old = old[-190:]
    helper("clear", *(e["id"] for e in entries() if e["id"] not in (*old, last)))
    old += [request(age=100 - n, state="done", result="x") for n in range(9)]
    # A file that is not an entry does not break the list.
    broken = folder / f"{old[-1]}.json"
    broken.write_text("{")
    assert len(entries()) == 199
    helper("clear", *(e["id"] for e in entries()))
    assert entries() == [] and set(folder.iterdir()) == {folder / "keep.txt", broken}
    first = request(state="done")
    second = request(state="done")
    assert helper("clear", check=False).returncode != 0
    assert helper("clear", first, "../invalid", check=False).returncode != 0
    assert {e["id"] for e in entries()} == {first, second}
    helper("clear", first)
    assert [e["id"] for e in entries()] == [second]
    # The error of the system has a path, which the window does not show.
    state.chmod(0)
    denied = helper("list", check=False).stderr
    state.chmod(0o700)
    assert denied == "Workbench could not read or save a file: Permission denied.\n", denied
    folder.rename(state / "old")
    folder.symlink_to(home.parent)
    assert "must be your own directory" in helper("list", check=False).stderr
    assert not (home.parent / "other").exists()


if __name__ == "__main__":
    test(main, "ok: Sharpen runs")
