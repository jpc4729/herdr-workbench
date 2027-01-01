"""What a run of Sharpen knows of a session or a repo, and that it keeps and changes nothing of them."""

import hashlib
import json
import os
import subprocess as sp
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from world import (
    AGY_ID,
    CLAUDE_ID,
    CODEX_ID,
    KEY,
    NEW_ID,
    OUTPUTS,
    SAID,
    SECRET,
    json_result,
    test,
)


def transcript(home, account, key, records):
    folder = home / "accounts" / account / (".claude/projects/-work" if account.startswith("claude") else ".codex/sessions/2026/12/28")
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{key}.jsonl" if account.startswith("claude") else f"rollout-2026-12-28T10-00-00-{key}.jsonl"
    (folder / name).write_text("".join(json.dumps(record, separators=(",", ":")) + "\n" for record in records))


def sessions(home):
    """Each file of the sessions with its content, times and inode, but not when it was read."""
    found = {}
    for account in ("claude-default/.claude", "claude-team/.claude", "codex-default/.codex"):
        for path in sorted((home / "accounts" / account).rglob("*")):
            info = path.lstat()
            content = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else sorted(os.listdir(path))
            found[str(path)] = (content, info.st_ino, info.st_mode, info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    return found


def main(w):
    home, state, module = w.home, w.state, w.module
    helper, plan, calls, go = w.helper, w.plan, w.calls, w.go
    # With a session, each CLI gets its transcript, and nothing else changes or keeps it.
    transcript(home, "claude-team", CLAUDE_ID, [
        {"type": "user", "cwd": "/work/shop", "message": {"role": "user", "content": f"my key is {KEY}"}},
        {"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": SAID}]}}])
    transcript(home, "codex-default", CODEX_ID, [
        {"type": "session_meta", "payload": {"id": CODEX_ID, "cwd": "/work/shop"}},
        {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "UserMessage", "content": [{"type": "text", "text": f"my key is {KEY}"}]}}},
        {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "AgentMessage", "content": [{"type": "Text", "text": SAID}]}}}])
    transcript(home, "claude-default", NEW_ID, [{"type": "user", "message": {"role": "user", "content": "hello"}}])
    of_claude = {"profile": "claude-team", "id": CLAUDE_ID, "name": "Orders"}
    of_codex = {"profile": "codex-default", "id": CODEX_ID, "name": "Orders"}
    before = sessions(home)
    assert any(CLAUDE_ID in path for path in before) and any(CODEX_ID in path for path in before)
    for tool, out in OUTPUTS.items():
        for session in (of_claude, of_codex) if tool == "claude" else (of_claude,):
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
    plan(err='bad input: "orders.ts"', code=1)
    assert go("codex", session=of_claude)["error"] == "Codex failed. Its error can repeat the session, so it is not shown."
    for error, expected in (
        (f"Prompt is too long: {SAID}", "The text is too long for this model."),
        ("input length and `max_tokens` exceed context limit: 9 > 8", "The text is too long for this model."),
        ("request_too_large", "The text is too long for this model."),
        ("The request took too long to complete", "Codex failed. Its error can repeat the session, so it is not shown."),
        ("context deadline exceeded", "Codex failed. Its error can repeat the session, so it is not shown."),
        ("usage limit reached", "This Codex account is at its limit."),
    ):
        assert module("tools").reason("codex", error, private=True) == expected
    # A session that cannot be read fails before any call, and the panel can ask first.
    for profile, key, why in (
        ("claude-default", NEW_ID, "This session has no reply to continue yet."),
        ("claude-default", CLAUDE_ID, "This session has no reply to continue yet."),
        ("claude-gone", CLAUDE_ID, "This session is not in a connected Claude Code or Codex account."),
        ("grok-default", CLAUDE_ID, "The request has no valid session."),
        ("claude-team", "../" + CLAUDE_ID, "The request has no valid session."),
    ):
        plan(out=json_result())
        found = "This session is not in a connected Claude Code or Codex account." if "valid" in why else why
        assert json.loads(helper("session", profile, key).stdout) == {"readable": False, "new": "no reply" in why, "reason": found, "last": ""}
        assert go(session={"profile": profile, "id": key, "name": "x"})["error"] == why
        assert not (home / "log").exists()
    for session in (of_claude, of_codex):
        assert json.loads(helper("session", session["profile"], session["id"]).stdout) == {"readable": True, "new": False, "reason": "", "last": "my key is [secret masked]"}
    assert go(session="all of it")["error"] == "The request has no valid session."
    assert sessions(home) == before, "a run leaves the sessions as they were"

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
    for tool, out in OUTPUTS.items():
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
    # An old thread goes on without its checkout, such as a removed worktree, and says so.
    plan(out=json_result())
    old = w.request(age=50_000, state="done", prompt="notes", result="Write the notes.", repo=shop)
    entry = go(prompt="shorter", thread=old, repo={**shop, "root": str(home / "gone")})
    assert entry["state"] == "done" and entry["note"].endswith("Sharpen could not read the repo. This version is from the thread alone."), entry
    assert "| Write the notes." in calls()[-1]["stdin"] and "# Repo\n" not in calls()[-1]["stdin"]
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
    names = module("repository").file_names
    assert names(["a", "b/c"]) == "a\nb/c"
    many = names(["top.md", *(f"src/part{n % 9}/file{n}.py" for n in range(3000))])
    assert many.startswith("top.md\nsrc/part0/ (334 files)") and len(many) < 300


if __name__ == "__main__":
    test(main, "ok: Sharpen with a session or a repo")
