"""Run the Sharpen helper with each fake tool: its command, account, errors, models and history. It calls no model."""

import json
import stat
import sys
import time
from pathlib import Path
from uuid import UUID

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from install import CLI  # noqa: E402
from sharpen import AGY_ID, OUTPUTS, RULE, SECRET, SKILL, agy_result, json_result, test  # noqa: E402


def main(w):
    home, state, folder, skill, module = w.home, w.state, w.folder, w.skill, w.module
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

    # Keep the launcher’s checks for all providers and on cleanup.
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
    real = CLI.parent / "skills/sharpen-prompt/SKILL.md"
    module["rules"].__globals__["SKILL"] = real
    module["rules"].__globals__["SESSION_RULES"] = real.parent / "references/session.md"
    assert "Use at most" in module["rules"]() and "at most 8 reads" not in module["rules"]()
    assert "Later turns win." in module["rules"]("text") and "session.py" not in module["rules"]("text")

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
    for bad in ({"tool": "rm"}, {"model": "--dangerously-skip-permissions"}, {"effort": "--x"}, {"prompt": " "}, {"prompt": "x" * 50_001}, {"name": 1}):
        try:
            module["valid"]({"tool": "claude", "model": "opus", "name": "Opus", "effort": "", "prompt": SECRET, "session": None, "repo": None, **bad})
            said = ""
        except module["Failure"] as failure:
            said = str(failure)
        assert said == f"The request has no valid {next(iter(bad))}.", bad
    plan(out=json_result())
    assert go(tool="rm")["error"] == "The request has no valid tool." and not (home / "log").exists()
    for args in (["run", "../x"], ["run"], ["stop", "x"], ["clear", "all"], []):
        assert helper(*args, check=False).returncode != 0, args

    # The title never stays in the prompt or the note, and a prompt can have a title line of its own.
    titled = module["titled"]
    block = "```\nFix it.\nTitle: mine\n```"
    for reply, expected in (
        (f"{block}\nAssumed: a.\n\n**Title:** “Fix it.”\n", (f"{block}\nAssumed: a.", "Fix it")),
        (f"{block}\nTitle: `Fix`\nAssumed: a.", (f"{block}\nAssumed: a.", "Fix")),
        ("Fix it.\n\nTitle: Fix", ("Fix it.", "Fix")),
        (f"{block}\nTitle: {'long ' * 40}", (block, ("long " * 16).strip())),
        (block, (block, "")),
        ("Title: mine\nFix it.", ("Title: mine\nFix it.", "")),
    ):
        assert titled(reply) == expected, titled(reply)

    # The reply: one block is the prompt, and anything else stays whole.
    split = module["split"]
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
    assert [(g["tool"], g["name"], [(m["id"], m["name"], m["efforts"]) for m in g["models"]]) for g in groups] == [
        ("claude", "Claude Code", [("opus", "Opus 5.6", ["low", "high"]), ("haiku", "Haiku 5.5", [])]),
        ("codex", "Codex", [("gpt-6", "GPT-6", ["low"])]),
        ("grok", "Grok", [("grok-4.7", "grok-4.7", ["low", "medium", "high", ""]), ("gpt-6", "gpt-6", ["low", "medium", "high", ""])]),
        ("agy", "Antigravity", [("gemini-4-low", "Gemini 4 (Low)", [])]),
    ]
    asked = {call["tool"]: call for call in calls()}
    (sent,) = asked["claude"]["stdin"].splitlines()
    assert json.loads(sent)["request"] == {"subtype": "initialize"}
    del models["codex"]
    plan(models=models)
    assert [g["tool"] for g in json.loads(helper("models").stdout)["groups"]] == ["claude", "grok", "agy"]

    # C10: clear deletes only the files of this tool, and the newest 200 stay.
    helper("clear", *(e["id"] for e in entries()))
    time.sleep(0.05)
    (folder / "keep.txt").write_text("mine")
    for entry in entries():  # a new request can still start
        (folder / f"{entry['id']}.json").unlink()
    old = [request(age=1_000_000 - n, state="done", result="x") for n in range(205)]
    plan(out=json_result())
    last = go()["id"]
    kept = [e["id"] for e in entries()]
    assert kept == [*old[6:], last]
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
    folder.rename(state / "old")
    folder.symlink_to(home.parent)
    assert "real folders" in helper("list", check=False).stderr
    assert not (home.parent / "other").exists()


if __name__ == "__main__":
    test(main, "ok: Sharpen runs")
