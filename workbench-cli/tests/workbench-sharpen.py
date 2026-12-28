"""Run the Sharpen helper with fake CLIs, a temp home and a temp PATH. It calls no model."""

import hashlib
import json
import os
import runpy
import shutil
import signal
import stat
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path
from uuid import UUID

CLI = Path(__file__).resolve().parents[1]
install = runpy.run_path(str(CLI / "tests/support/insights-fixture.py"))["install"]
SECRET = "make the ROUGHPROMPT faster"
RULE = "RULETEXT: open with the job"
AGY_ID = str(UUID(int=7))
SKILL = f"""---
name: "sharpen-prompt"
---

Turn the rough prompt into a short brief.

# Read

READTEXT: make at most 8 reads.

# Write

{RULE}

# Report

Give the prompt in one code block.
"""
REPLY = "```text\nFind the cause.\n\nFix it.\n```\n\nAssumed: it runs in this repo.\nTitle: Fix the cause\n"

USE = """# Read it

READSESSION: run a command.

# Use it

USETEXT: later turns win.
"""
CLAUDE_ID, CODEX_ID, NEW_ID = (f"{n}" * 8 + "-0000-4000-8000-000000000001" for n in "abc")
SAID = "TRANSCRIPTTEXT: we chose the second plan for orders.ts"
# Built in parts, so a secret scan does not match this file.
KEY = "sk-" + "k1" * 15

# Each fake logs how it was called, then does what the file `plan` says.
FAKE = r'''#!@PYTHON@ -I
import json, os, signal, subprocess, sys, time
from pathlib import Path
home, tool, args = Path(sys.argv[0]).parents[1], Path(sys.argv[0]).name, sys.argv[1:]
if tool == "agy" and args == ["login", "--status"]:
    print("Signed in as agy@example.com (Google OAuth).")
    sys.exit()
stdin = "" if args[:1] in (["sessions"], ["conversations"]) else sys.stdin.read()
with (home / "log").open("a") as log:
    log.write(json.dumps({"tool": tool, "args": args, "stdin": stdin, "cwd": os.getcwd(), "files": os.listdir(),
                          "mode": os.stat(".").st_mode & 0o777, "env": dict(os.environ)}) + "\n")
if args[:1] in (["sessions"], ["conversations"]):
    sys.exit()
plan = json.loads((home / "plan").read_text())
listing = {"claude": "initialize" in stdin, "codex": args == ["debug", "models"], "grok": args == ["models"], "agy": args == ["models"]}[tool]
if listing:
    sys.stdout.write(plan.get("models", {}).get(tool, "broken"))
    sys.exit(0 if tool in plan.get("models", {}) else 1)
if plan.get("init"):
    print(json.dumps({"event": "init", "conversation_id": plan["init"]}), flush=True)
if plan.get("hang"):
    child = subprocess.Popen(["sleep", "60"])
    (home / "child").write_text(str(child.pid))
    if plan["hang"] == "stubborn":
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    (home / "ready").touch()
    time.sleep(60)
sys.stdout.write(plan.get("out", ""))
sys.stderr.write(plan.get("err", ""))
sys.exit(plan.get("code", 0))
'''


def main(home):
    state = home / "state"
    folder = state / "workbench/sharpen"
    bin_ = install(home, "claude-default", "claude-team", "codex-default", "agy-default", "grok-default")
    script = Path(shutil.copy(CLI / "helpers/workbench-sharpen.py", bin_))
    for tool in ("claude", "codex", "grok", "agy"):
        (bin_ / tool).write_text(FAKE.replace("@PYTHON@", sys.executable))
        (bin_ / tool).chmod(0o700)
    skill = home / "skills/sharpen-prompt/SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text(SKILL)
    for name in ("references", "scripts"):
        (skill.parent / name).mkdir()
    (skill.parent / "references/session.md").write_text(USE)
    shutil.copy(CLI.parent / "skills/sharpen-prompt/scripts/session.py", skill.parent / "scripts")
    shutil.copy(CLI / "helpers/agent-stats.py", bin_)
    env = {"HOME": str(home.parent), "PATH": f".:{bin_}:/bin:/usr/bin", "XDG_STATE_HOME": str(home.parent / "other"), "TMPDIR": "/wrong",
           "CLAUDE_CONFIG_DIR": "/wrong", "CODEX_HOME": "/wrong", "GROK_HOME": "/wrong", "ANTHROPIC_API_KEY": "wrong",
           "CLAUDE_CODE_OAUTH_TOKEN": "wrong", "CLAUDE_CODE_USE_BEDROCK": "1"}
    count = 0

    def helper(*args, check=True, limit=None):
        command = [sys.executable, "-I", str(script), *args]
        if limit is not None:  # the same program with a shorter time limit
            code = "import runpy, sys; m = runpy.run_path(sys.argv[1]); m['main'].__globals__['LIMIT'] = float(sys.argv[2]); m['main'](sys.argv[3:])"
            command = [sys.executable, "-I", "-c", code, str(script), str(limit), *args]
        result = sp.run(command, env=env, capture_output=True, text=True, timeout=30, check=False)
        assert not check or result.returncode == 0, result.stderr
        return result

    def plan(**what):
        for name in ("log", "ready", "child"):
            (home / name).unlink(missing_ok=True)
        (home / "plan").write_text(json.dumps(what))

    def calls():
        return [json.loads(line) for line in (home / "log").read_text().splitlines()]

    def entries():
        return json.loads(helper("list").stdout)["entries"]

    def request(tool="claude", age=0, **fields):
        nonlocal count
        count += 1
        key = f"{int(time.time() * 1000) - age}-{count:08x}"
        entry = {"state": "queued", "prompt": SECRET, "tool": tool, "model": "opus", "name": "Opus 5.6", "effort": "low", **fields}
        (folder / f"{key}.json").write_text(json.dumps(entry))
        return key

    def until(check, what):
        for _ in range(400):
            found = check()
            if found:
                return found
            time.sleep(0.025)
        raise AssertionError(f"timed out: {what}")

    def ended(key):
        return until(lambda: next((e for e in entries() if e["id"] == key and e["state"] in ("done", "failed")), None), key)

    def go(tool="claude", limit=None, **fields):
        key = request(tool, **fields)
        helper("run", key, limit=limit)
        return ended(key)

    def gone(pid):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        return False

    def transcript(account, key, records):
        folder = home / "accounts" / account / (".claude/projects/-work" if account.startswith("claude") else ".codex/sessions/2026/12/28")
        folder.mkdir(parents=True, exist_ok=True)
        name = f"{key}.jsonl" if account.startswith("claude") else f"rollout-2026-12-28T10-00-00-{key}.jsonl"
        (folder / name).write_text("".join(json.dumps(record, separators=(",", ":")) + "\n" for record in records))

    def sessions():
        """Each file of the sessions with its content, times and inode, but not when it was read."""
        found = {}
        for account in ("claude-default/.claude", "claude-team/.claude", "codex-default/.codex"):
            for path in sorted((home / "accounts" / account).rglob("*")):
                info = path.lstat()
                content = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else sorted(os.listdir(path))
                found[str(path)] = (content, info.st_ino, info.st_mode, info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
        return found

    def json_result(text=REPLY, **more):
        return json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": text, **more})

    def codex_result(text=REPLY):
        return "\n".join(map(json.dumps, [{"type": "thread.started", "thread_id": "x"}, {"type": "error", "message": "Reconnecting"},
                                          {"type": "item.completed", "item": {"type": "agent_message", "text": text}}, {"type": "turn.completed"}]))

    def agy_result(text=REPLY, **more):
        return json.dumps({"event": "result", "result": {"conversation_id": AGY_ID, "status": "SUCCESS", "response": text, **more}}) + "\n"

    # C10: a private folder, and nothing in it yet.
    listed = json.loads(helper("list").stdout)
    assert listed == {"folder": str(folder), "entries": []}, listed
    assert stat.S_IMODE(folder.stat().st_mode) == 0o700

    # C11, C12, C14: how each CLI is called. The prompt and the rules are only on stdin.
    outputs = {"claude": json_result(), "codex": codex_result(), "grok": json.dumps(json.loads(json_result()), indent=2), "agy": agy_result()}
    for tool, out in outputs.items():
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

    # With a session, each CLI gets its transcript, and nothing else changes or keeps it.
    transcript("claude-team", CLAUDE_ID, [
        {"type": "user", "cwd": "/work/shop", "message": {"role": "user", "content": f"my key is {KEY}"}},
        {"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": SAID}]}}])
    transcript("codex-default", CODEX_ID, [
        {"type": "session_meta", "payload": {"id": CODEX_ID, "cwd": "/work/shop"}},
        {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "UserMessage", "content": [{"type": "text", "text": f"my key is {KEY}"}]}}},
        {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "AgentMessage", "content": [{"type": "Text", "text": SAID}]}}}])
    transcript("claude-default", NEW_ID, [{"type": "user", "message": {"role": "user", "content": "hello"}}])
    of_claude = {"profile": "claude-team", "id": CLAUDE_ID, "name": "Orders"}
    of_codex = {"profile": "codex-default", "id": CODEX_ID, "name": "Orders"}
    before = sessions()
    assert any(CLAUDE_ID in path for path in before) and any(CODEX_ID in path for path in before)
    for tool, out in outputs.items():
        for session in (of_claude, of_codex):
            plan(out=out, init=AGY_ID if tool == "agy" else None)
            entry = go(tool, session={**session, "transcript": SAID})
            assert (entry["state"], entry["result"], entry["session"]) == ("done", "Find the cause.\n\nFix it.", session), entry
            call = calls()[0]
            text = json.loads(call["stdin"])["message"]["content"] if tool == "agy" else call["stdin"]
            assert text.index("Use no tools.") < text.index("USETEXT") < text.index(f"| {SAID}") < text.index("# Rough prompt") < text.index(SECRET)
            for added in ("The prompt is the next message in the session below", 'Keep references that it knows, such as "the plan"', "| my key is [secret masked]"):
                assert added in text, added
            for absent in (KEY, "READSESSION", "Make the prompt stand alone"):
                assert absent not in text, absent
            words = " ".join(call["args"])
            assert not any(word in words for word in (session["id"], "resume", "fork", "--continue", "TRANSCRIPTTEXT")), words
            assert call["files"] == []
    kept = [path for path in state.rglob("*") if path.is_file()] + list((home / "tmp").iterdir())
    assert kept and not any("TRANSCRIPTTEXT" in path.read_text(errors="replace") for path in kept)
    # An error that repeats the transcript is not kept either.
    for error, expected in (
        ('bad input: "orders.ts"', "Codex failed. Its error can repeat the session, so it is not shown."),
        (f"Prompt is too long: {SAID}", "The text is too long for this model."),
        ("input length and `max_tokens` exceed context limit: 9 > 8", "The text is too long for this model."),
        ("request_too_large", "The text is too long for this model."),
        ("The request took too long to complete", "Codex failed. Its error can repeat the session, so it is not shown."),
        ("context deadline exceeded", "Codex failed. Its error can repeat the session, so it is not shown."),
        ("usage limit reached", "This Codex account is at its limit."),
    ):
        plan(err=error, code=1)
        assert go("codex", session=of_claude)["error"] == expected
    # A session that cannot be read fails before any call, and the panel can ask first.
    for profile, key, why in (
        ("claude-default", NEW_ID, "This session has no reply to continue yet."),
        ("claude-default", CLAUDE_ID, "This session has no reply to continue yet."),
        ("claude-gone", CLAUDE_ID, "This session is not in a connected Claude Code or Codex account."),
        ("grok-default", CLAUDE_ID, "The request has no valid session."),
        ("claude-team", "../" + CLAUDE_ID, "The request has no valid session."),
    ):
        plan(out=json_result())
        assert json.loads(helper("session", profile, key).stdout) == {"readable": False, "reason": why, "last": ""}
        assert go(session={"profile": profile, "id": key, "name": "x"})["error"] == why
        assert not (home / "log").exists()
    for session in (of_claude, of_codex):
        assert json.loads(helper("session", session["profile"], session["id"]).stdout) == {"readable": True, "reason": "", "last": "my key is [secret masked]"}
    assert go(session="all of it")["error"] == "The request has no valid session."
    assert sessions() == before, "a run leaves the sessions as they were"

    # With a repo, the model gets its tracked instructions and file names, and no other text of it.
    repo, outside = home.parent / "shop", home.parent / "private.md"
    outside.write_text("OUTSIDE")
    (repo / "src").mkdir(parents=True)
    (repo / "AGENTS.md").write_text(f"Run {{make}} test.\ntoken {KEY}\n")
    (repo / "CLAUDE.md").symlink_to("AGENTS.md")
    (repo / "README.md").symlink_to(outside)
    (repo / "src/app.py").write_text("CODETEXT")
    git = ["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@example.com"]
    sp.run(["git", "init", "-q", "-b", "main", str(repo)], check=True)
    sp.run([*git, "add", "."], check=True)
    (repo / "notes.txt").write_text("untracked")
    shop = {"path": str(repo / ".git"), "root": str(repo), "name": "me/shop"}
    for tool, out in outputs.items():
        plan(out=out, init=AGY_ID if tool == "agy" else None)
        entry = go(tool, session=None, repo={**shop, "more": "x"})
        assert (entry["state"], entry["repo"], entry["session"]) == ("done", shop, None), entry
        call = calls()[0]
        text = json.loads(call["stdin"])["message"]["content"] if tool == "agy" else call["stdin"]
        assert text.index("starts a new session in the repo below") < text.index("Name: me/shop\nBranch: main") < text.index("AGENTS.md:\n| Run {make} test.\n| token [secret masked]") \
            < text.index("Files:\n| AGENTS.md\n| CLAUDE.md\n| README.md\n| src/app.py\n") < text.index("# Rough prompt") < text.index(SECRET)
        for absent in (KEY, "CODETEXT", "OUTSIDE", "notes.txt", "Make the prompt stand alone", "# Session", "CLAUDE.md:\n"):
            assert absent not in text, absent
        assert not any("me/shop" in word or str(repo) in word for word in call["args"])
    # With a session, the repo only says where the prompt belongs.
    plan(out=json_result())
    assert go(session=of_claude, repo=shop)["repo"] == shop
    assert f"| {SAID}" in calls()[0]["stdin"] and "Name: me/shop" not in calls()[0]["stdin"]
    for bad, why in (({**shop, "path": "/other/.git"}, "This folder has another repo now."), ({**shop, "root": str(home / "gone")}, "Sharpen could not read the repo."),
                     ({**shop, "root": "relative"}, "The request has no valid repo."), ("all", "The request has no valid repo.")):
        plan(out=json_result())
        assert go(repo=bad)["error"] == why, bad
        assert not (home / "log").exists()
    # The cut never splits a key before the mask sees it, and a conflict does not repeat a file.
    (repo / "AGENTS.md").write_text("x" * 19_990 + f" {KEY}\n")
    sp.run([*git, "commit", "-qam", "one"], check=True)
    for branch in ("a", "b"):
        sp.run([*git, "checkout", "-q", "-b", branch, "main"], check=True)
        (repo / "src/app.py").write_text(branch)
        sp.run([*git, "commit", "-qam", branch], check=True)
    assert sp.run([*git, "merge", "-q", "a"], capture_output=True, check=False).returncode
    plan(out=json_result())
    go(repo=shop)
    text = calls()[0]["stdin"]
    assert KEY[:8] not in text and "[the rest is cut]" in text and text.count("| src/app.py") == 1
    names = runpy.run_path(str(script))["file_names"]
    assert names(["a", "b/c"]) == "a\nb/c"
    many = names(["top.md", *(f"src/part{n % 9}/file{n}.py" for n in range(3000))])
    assert many.startswith("top.md\nsrc/part0/ (334 files)") and len(many) < 300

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
    module = runpy.run_path(str(script))
    module["rules"].__globals__["SKILL"] = real
    module["rules"].__globals__["SESSION_RULES"] = real.parent / "references/session.md"
    assert "Use at most" in module["rules"]() and "at most 8 reads" not in module["rules"]()
    assert "Later turns win." in module["rules"]("text") and "session.py" not in module["rules"]("text")

    # C15: Stop ends the CLI and its child, also one that ignores SIGTERM, but no other process.
    other = sp.Popen(["sleep", "60"], start_new_session=True)
    for hang in ("yes", "stubborn"):
        plan(hang=hang, init=AGY_ID)
        key = request("agy")
        helper("run", key)
        until((home / "ready").exists, "the fake runs")
        (running,) = [e for e in entries() if e["id"] == key]
        assert running["state"] == "running"
        child = int((home / "child").read_text())
        assert helper("run", key, check=False).returncode != 0, "one run for each entry"
        helper("clear", *(e["id"] for e in entries()))
        assert [e["id"] for e in entries()] == [key], "a live run stays"
        helper("stop", key)
        entry = ended(key)
        assert (entry["state"], entry["error"], entry["prompt"]) == ("failed", "You stopped this run.", SECRET)
        assert gone(child)
        assert calls()[-1]["args"] == ["conversations", "clean", "--yes", AGY_ID]
    assert other.poll() is None
    other.kill()
    other.wait()
    helper("stop", key)
    assert not (folder / f"{key}.stop").exists(), "a stop after the end does nothing"

    # C15: the time limit.
    plan(hang="yes")
    entry = go(limit=0.5)
    assert entry["state"] == "failed" and "more than" in entry["error"]
    assert gone(int((home / "child").read_text()))

    # C15: a run whose process died, and a request that never started, show as failed.
    old, new = request(age=60_000), request()
    states = {e["id"]: e["state"] for e in entries()}
    assert (states[old], states[new]) == ("failed", "queued")
    # A killed run leaves its lock file, but the lock is free.
    plan(hang="yes")
    key = request()
    helper("run", key)
    until((home / "ready").exists, "the fake runs")
    child = int((home / "child").read_text())
    (runner,) = [int(pid) for pid in sp.run(["pgrep", "-f", key], capture_output=True, text=True, check=False).stdout.split()]
    os.kill(runner, signal.SIGKILL)
    until(lambda: gone(runner), "the run is dead")
    assert (folder / f"{key}.lock").exists() and ended(key)["state"] == "failed"
    os.killpg(os.getpgid(child), signal.SIGKILL)
    # A run that gets SIGTERM ends its CLI first.
    plan(hang="yes")
    key = request()
    helper("run", key)
    until((home / "ready").exists, "the fake runs")
    (runner,) = [int(pid) for pid in sp.run(["pgrep", "-f", key], capture_output=True, text=True, check=False).stdout.split()]
    os.kill(runner, signal.SIGTERM)
    assert ended(key)["error"] == "The run was interrupted."
    assert gone(int((home / "child").read_text()))

    # A failed run keeps its prompt and gives a plain reason.
    for tool, what, expected in (
        ("claude", {"out": json_result("You've hit your limit · resets 3pm", is_error=True), "code": 1}, "This Claude account is at its limit."),
        ("claude", {"out": json_result("Not logged in · Please run /login", is_error=True), "code": 1}, "Claude Code is not signed in. Reconnect the account in Workbench."),
        ("codex", {"out": json.dumps({"type": "turn.failed", "error": {"message": "stream closed"}}), "code": 1}, "Codex failed: stream closed"),
        ("grok", {"err": "Error: unknown model\nmore", "code": 1}, "Grok failed: unknown model"),
        ("agy", {"out": agy_result("half", status="ERROR", error="RESOURCE_EXHAUSTED"), "code": 3}, "This Antigravity account is at its limit."),
        ("claude", {"out": json_result("")}, "Claude Code gave no result."),
        ("claude", {"out": json_result("```\n```")}, "Claude Code gave no result."),
        ("codex", {"out": '{"type":"item.completed"}'}, "Codex gave a reply that Sharpen cannot read."),
    ):
        plan(**what)
        entry = go(tool)
        assert (entry["state"], entry["error"], entry["prompt"]) == ("failed", expected, SECRET), entry
    (bin_ / "grok").rename(home / "away")
    assert go("grok")["error"] == "Grok is not installed."
    (home / "away").rename(bin_ / "grok")

    # A request is checked before any call.
    for bad in ({"tool": "rm"}, {"model": "--dangerously-skip-permissions"}, {"effort": "--x"}, {"prompt": " "}, {"prompt": "x" * 50_001}, {"name": 1}):
        plan(out=json_result())
        assert go(**bad)["error"].startswith("The request has no valid "), bad
        assert not (home / "log").exists(), bad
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
    for tool in models:
        plan(models={name: out for name, out in models.items() if name != tool})
        assert [g["tool"] for g in json.loads(helper("models").stdout)["groups"]] == [name for name in models if name != tool]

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
    print("ok: Sharpen helper")


with tempfile.TemporaryDirectory() as temp:
    main(Path(temp).resolve() / "Private Workbench")
