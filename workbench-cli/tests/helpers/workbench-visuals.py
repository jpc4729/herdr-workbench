"""Make a page and ask about a visual with fake tools. The session never changes, and no run leaves one of its own."""

import hashlib
import json
import os
import shutil
import subprocess as sp
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from install import CLI, PYTHON, program  # noqa: E402
from sharpen import CLAUDE_ID, CODEX_ID, FAKE, KEY, NEW_ID, SAID, codex_result, json_result, test, until  # noqa: E402

DEMO = CLI.parent / "skills/demo/scripts"
QUESTION = "Why is there a QUEUETEXT?"
PAGE = {"caption": "A failed webhook is tried again", "lead": "Up to four times.", "blocks": [{"type": "flow", "items": [{"who": "Shop", "text": "Sends it"}]}]}
# As the real tools do: a run saves a session of its own if nothing forbids it, and a resumed session gets the new turn.
SAVES = r'''
import os, subprocess, sys, time
from pathlib import Path
(Path(sys.argv[0]).parents[1] / "called").write_text(str(time.time() * 1000))
move = Path(sys.argv[0]).parents[1] / "move"
if move.exists():
    subprocess.run(["git", "-C", move.read_text(), "symbolic-ref", "HEAD", "refs/heads/later"], check=True)
words, claude = sys.argv[1:], Path(sys.argv[0]).name == "claude"
folder = Path(os.environ["CLAUDE_CONFIG_DIR"], "projects/-work") if claude else Path(os.environ["CODEX_HOME"], "sessions/2026/12/28")
if any(word in words for word in ("--resume", "-r", "--continue", "-c", "--fork-session", "resume", "fork")):
    for path in folder.glob("*.jsonl"):
        path.write_text(path.read_text() + "{}\n")
if ("--no-session-persistence" if claude else "--ephemeral") not in words:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "of-this-run.jsonl").write_text("{}\n")
'''
# Outside macOS, this takes the place of the program that draws a page.
DRAW = r'''
import sys
from pathlib import Path
file, folder, name, *views = sys.argv[4:]
for view in views:
    image = f"{name}-{view.replace('x', '-')}.png"
    Path(folder, image).write_bytes(b"png")
    print(image, 680, 400)
'''


def write_transcript(home, account, key, records):
    claude = account.startswith("claude")
    folder = home / "accounts" / account / (".claude/projects/-work" if claude else ".codex/sessions/2026/12/28")
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{key}.jsonl" if claude else f"rollout-2026-12-28T10-00-00-{key}.jsonl"
    (folder / name).write_text("".join(json.dumps(record, separators=(",", ":")) + "\n" for record in records))


def sessions(home):
    """Each file and folder of the tools, which has the transcripts, with its content, inode and times."""
    found = {}
    for path in sorted(path for folder in ("claude-default/.claude", "claude-team/.claude", "codex-default/.codex") for path in (home / "accounts" / folder).rglob("*")):
        info = path.lstat()
        content = hashlib.sha256(path.read_bytes()).hexdigest() if path.is_file() else sorted(os.listdir(path))
        found[str(path)] = (content, info.st_ino, info.st_size, info.st_mtime_ns)
    return found


class Runs:
    def __init__(self, w):
        self.w, self.count = w, 0
        self.script = shutil.copy(CLI / "helpers/workbench-visuals.py", w.bin)
        shutil.copytree(DEMO, w.home / "skills/demo/scripts", ignore=shutil.ignore_patterns("__pycache__"))
        if not Path("/usr/bin/osascript").is_file():
            file, fake = w.home / "skills/demo/scripts/visuals.py", program(w.bin / "osascript", DRAW)
            file.write_text(file.read_text().replace('"/usr/bin/osascript"', repr(str(fake))))
        for tool in ("claude", "codex"):
            program(w.bin / tool, SAVES + FAKE)
        (w.home / "herdr-app").mkdir()
        self.sets = w.home / "herdr-app/data/session-visuals"
        self.folder = w.home / "state/workbench/visuals"
        assert self.entries() == []

    def helper(self, *args, check=True):
        done = sp.run([*PYTHON, self.script, *args], env=self.w.env, capture_output=True, text=True, timeout=30, check=False)
        assert not check or done.returncode == 0, done.stderr
        return done

    def entries(self):
        reply = json.loads(self.helper("list").stdout)
        assert reply["folder"] == str(self.folder)
        return reply["entries"]

    def request(self, **fields):
        self.count += 1
        key = f"{int(time.time() * 1000)}-{self.count:08x}"
        (self.folder / f"{key}.json").write_text(json.dumps({"state": "queued", **fields}))
        return key

    def ended(self, key):
        until(lambda: json.loads((self.folder / f"{key}.json").read_text())["state"] in ("done", "failed"), key)
        return next(entry for entry in self.entries() if entry["id"] == key)

    def go(self, **fields):
        key = self.request(**fields)
        self.helper("run", key)
        return self.ended(key)

    def saved(self):
        return [(path.name, json.loads((path / "set.json").read_text())) for path in sorted(self.sets.glob("[0-9]*"), reverse=True)]


def main(w):
    home, plan, calls = w.home, w.plan, w.calls
    write_transcript(home, "claude-team", CLAUDE_ID, [
        {"type": "user", "cwd": "/work/shop", "message": {"role": "user", "content": f"my key is {KEY}"}},
        {"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": SAID}]}}])
    write_transcript(home, "codex-default", CODEX_ID, [
        {"type": "session_meta", "payload": {"id": CODEX_ID, "cwd": "/work/shop"}},
        {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "UserMessage", "content": [{"type": "text", "text": "hello"}]}}},
        {"type": "event_msg", "payload": {"type": "item_completed", "item": {"type": "AgentMessage", "content": [{"type": "Text", "text": SAID}]}}}])
    r = Runs(w)
    repo = home.parent / "shop"
    sp.run(["git", "init", "-q", "-b", "main", str(repo)], check=True)
    before = sessions(home)
    of_claude, of_codex = {"profile": "claude-team", "id": CLAUDE_ID}, {"profile": "codex-default", "id": CODEX_ID}

    # A page: the tool and the account of the session make it, from the transcript as text.
    for session, result in ((of_claude, json_result), (of_codex, codex_result)):
        plan(out=result("Here it is:\n```json\n" + json.dumps(PAGE) + "\n```"))
        entry = r.go(kind="page", page="flow", prompt="User flow", session=session, cwd=str(repo))
        assert entry["state"] == "done", entry
        name, saved = r.saved()[0]
        tool = session["profile"].partition("-")[0]
        assert (entry["set"], saved["by"], saved["session"]) == (name, "panel", {"tool": tool, **session})
        assert (saved["checkout"], saved["branch"], saved["claims"]) == (str(repo.resolve()), "main", [])
        (page,) = saved["visuals"]
        assert (page["kind"], page["label"], page["caption"]) == ("page", "user flow", PAGE["caption"]) and "Shop: Sends it" in page["text"]
        (call,) = calls()
        text = call["stdin"]
        assert (call["tool"], call["files"]) == (tool, []) and "Show the main user flow" in text and "A PAGE" in text and f"| {SAID}" in text and KEY not in text
        assert not any(word in " ".join(call["args"]) for word in (session["id"], "TRANSCRIPTTEXT", "resume", "fork", "continue")), call["args"]
        assert call["env"][{"claude": "CLAUDE_CONFIG_DIR", "codex": "CODEX_HOME"}[tool]] == str(home / "accounts" / session["profile"] / f".{tool}")
    # It is as old as the transcript that the model got: an edit during the run is not in the page.
    assert entry["at"] <= page["at"] <= float((home / "called").read_text())
    # A second page joins the first one, and the same page takes its place.
    for page, labels in (("summary", ["summary", "user flow"]), ("flow", ["user flow", "summary"])):
        plan(out=json_result(json.dumps({**PAGE, "caption": f"New {page}"})))
        entry = r.go(kind="page", page=page, prompt=page, session=of_claude, cwd=str(repo))
        saved = dict(r.saved())
        assert len(saved) == 2, "one set for each session"
        visuals = saved[entry["set"]]["visuals"]
        assert [visual["label"] for visual in visuals] == labels and visuals[0]["caption"] == f"New {page}"
        files = {name for n, visual in enumerate(visuals, 1) for name in (visual["page"], *(view["image"] for view in visual["views"])) if name.startswith(str(n))}
        assert files | {"set.json"} == {path.name for path in (r.sets / entry["set"]).iterdir()} and len(files) == 2 * 27

    # Another branch during the run does not get the page.
    (home / "move").write_text(str(repo))
    plan(out=json_result(json.dumps(PAGE)))
    entry = r.go(kind="page", page="flow", prompt="User flow", session=of_claude, cwd=str(repo))
    assert dict(r.saved())[entry["set"]]["branch"] == "main"
    (home / "move").unlink()
    sp.run(["git", "-C", str(repo), "symbolic-ref", "HEAD", "refs/heads/main"], check=True)

    # A reply that does not fit goes back once with the reason, and then the run fails.
    kept = r.saved()
    plan(out=json_result('{"caption": "x"}'))
    entry = r.go(kind="page", page="summary", prompt="Summary", session=of_claude, cwd=str(repo))
    assert entry["state"] == "failed" and entry["error"] == "The page of the model cannot be saved. The page needs blocks."
    first, second = calls()
    assert second["stdin"].startswith(first["stdin"]) and "It did not fit the format: The page needs blocks." in second["stdin"]
    assert r.saved() == kept

    # So does a page that is too long for the panel.
    if Path("/usr/bin/osascript").is_file():
        long = {"text": "word " * 39, "detail": "word " * 59}
        plan(out=json_result(json.dumps({"caption": "x", "blocks": [{"type": "list", "items": [long] * 12}] * 3})))
        entry = r.go(kind="page", page="summary", prompt="Summary", session=of_claude, cwd=str(repo))
        assert entry["state"] == "failed" and "too long for a small panel" in entry["error"] and "too long for a small panel" in calls()[1]["stdin"], entry
        assert r.saved() == kept
    # A computer that cannot draw needs no second call.
    script = home / "skills/demo/scripts/snapshot.js"
    drawer = script.read_text()
    if Path("/usr/bin/osascript").is_file():
        script.write_text("function run() { throw Error('no'); }")
        plan(out=json_result(json.dumps(PAGE)))
        entry = r.go(kind="page", page="summary", prompt="Summary", session=of_claude, cwd=str(repo))
        assert entry["state"] == "failed" and "macOS could not draw the page" in entry["error"] and len(calls()) == 1, entry
        # Stop during the drawing keeps the page that it would replace.
        plan(out=json_result(json.dumps(PAGE)))
        key = r.request(kind="page", page="summary", prompt="Summary", session=of_claude, cwd=str(repo))
        stop = json.dumps(str(r.folder / f"{key}.stop"))
        script.write_text(drawer.replace("function run(", f"function run(args) {{ $.NSFileManager.defaultManager.createFileAtPathContentsAttributes({stop}, $(), $()); return drawn(args); }}\nfunction drawn("))
        r.helper("run", key)
        assert r.ended(key)["error"] == "You stopped this run." and len(calls()) == 1
        assert r.saved() == kept
        script.write_text(drawer)

    # A question gets the visual, the transcript and the earlier answers.
    set_id, saved = kept[0]
    visual = {"set": set_id, "place": 1, **{name: saved["visuals"][0][name] for name in ("when", "label", "at")}}
    plan(out=json_result("Because a send can fail."))
    entry = r.go(kind="question", prompt=QUESTION, session=of_claude, visual=visual)
    assert (entry["state"], entry["result"]) == ("done", "Because a send can fail."), entry
    (call,) = calls()
    text = call["stdin"]
    assert text.index("Use no tools.") < text.index("| 1. Shop: Sends it") < text.index(f"| {SAID}") < text.rindex("# Question") < text.index(QUESTION)
    assert "# Earlier questions" not in text and KEY not in text and "QUEUETEXT" not in " ".join(call["args"])
    for flag in (["--safe-mode"], ["--tools", ""], ["--no-session-persistence"]):
        assert "\0".join(flag) in "\0".join(call["args"]), flag
    plan(out=json_result("Four."))
    r.go(kind="question", prompt="How many times?", session=of_claude, visual=visual)
    text = calls()[0]["stdin"]
    assert text.index("# Earlier questions") < text.index(f"| {QUESTION}") < text.index("| Because a send can fail.") < text.index("How many times?")

    # They stay when another page moves this visual to a new set.
    plan(out=json_result(json.dumps(PAGE)))
    moved = r.go(kind="page", page="system", prompt="How it works", session=of_claude, cwd=str(repo))["set"]
    place = next(n for n, one in enumerate(dict(r.saved())[moved]["visuals"], 1) if one["at"] == visual["at"] and one["label"] == visual["label"])
    visual = {**visual, "set": moved, "place": place}
    plan(out=json_result("Yes."))
    r.go(kind="question", prompt="Sure?", session=of_claude, visual=visual)
    assert f"| {QUESTION}" in calls()[0]["stdin"]

    # The transcripts and all other files of the accounts are the same files with the same content.
    assert any(CLAUDE_ID in path for path in before) and any(CODEX_ID in path for path in before)
    assert sessions(home) == before, "a page or a question changed a session"
    # Neither the history nor a left file holds the transcript.
    left = [path for folder in ("state", "tmp") for path in (home / folder).rglob("*") if path.is_file()]
    assert left and not any(SAID in path.read_text(errors="replace") for path in left)
    assert all(path.stat().st_mode & 0o077 == 0 for path in left)

    # What cannot run says why, before any call.
    plan(out=json_result("no"))
    log = home / "log"
    for fields, why in (
        ({"kind": "question", "prompt": "x", "session": of_claude, "visual": {**visual, "at": 1}}, "A newer save replaced this visual."),
        ({"kind": "question", "prompt": "x", "session": of_codex, "visual": visual}, "A newer save replaced this visual."),
        ({"kind": "question", "prompt": "x", "session": of_claude, "visual": {**visual, "set": "../../x"}}, "no valid visual"),
        ({"kind": "question", "prompt": "x" * 2001, "session": of_claude, "visual": visual}, "Shorten the question"),
        ({"kind": "page", "page": "flow", "prompt": "x", "session": {**of_claude, "id": NEW_ID}, "cwd": str(repo)}, "This session has no reply to continue yet."),
        ({"kind": "page", "page": "other", "prompt": "x", "session": of_claude, "cwd": str(repo)}, "no valid page"),
        ({"kind": "page", "page": "flow", "prompt": "x", "session": {"profile": "grok-default", "id": CLAUDE_ID}, "cwd": str(repo)}, "no valid session"),
    ):
        entry = r.go(**fields)
        assert entry["state"] == "failed" and why in entry["error"] and "Sharpen" not in entry["error"], entry
        assert not log.exists(), fields

    # Stop ends the tool, and the history says so.
    plan(hang="yes")
    key = r.request(kind="question", prompt=QUESTION, session=of_claude, visual=visual)
    r.helper("run", key)
    until((home / "ready").exists, "the fake runs")
    assert next(entry for entry in r.entries() if entry["id"] == key)["state"] == "running"
    assert r.helper("run", key, check=False).returncode == 1
    r.helper("stop", key)
    assert r.ended(key)["error"] == "You stopped this run."
    assert sessions(home) == before

    # The fakes do show a run that would touch a session, so the checks above mean something.
    plan(out=json_result("x"))
    sp.run([w.bin / "claude", "--resume", CLAUDE_ID], env={**w.env, "CLAUDE_CONFIG_DIR": str(home / "accounts/claude-team/.claude")}, stdin=sp.DEVNULL,
           capture_output=True, timeout=30, check=False)
    changed = sessions(home)
    assert changed != before
    sp.run([w.bin / "codex", "exec", "resume", CODEX_ID], env={**w.env, "CODEX_HOME": str(home / "accounts/codex-default/.codex")}, stdin=sp.DEVNULL,
           capture_output=True, timeout=30, check=False)
    assert sessions(home) != changed


if __name__ == "__main__":
    test(main, "ok: Visuals makes pages and answers questions, and leaves the session alone")
