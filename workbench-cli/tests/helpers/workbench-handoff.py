"""The summary of a session for another one, and what the user can answer in the terminal. It calls no model."""

import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from handoff import COPY, IDS, KEY, LOOSE, SAID, SUMMARY, World  # noqa: E402


def main(w):
    before = w.saved()

    # The account of the session writes the summary, with its default model, and only the new session starts.
    outputs = {
        "claude": lambda text: json.dumps({"type": "result", "is_error": False, "result": text}),
        "grok": lambda text: json.dumps({"type": "result", "is_error": False, "result": text}),
        "codex": lambda text: "\n".join(map(json.dumps, [{"type": "item.completed", "item": {"type": "agent_message", "text": text}}, {"type": "turn.completed"}])),
        "agy": lambda text: json.dumps({"event": "result", "result": {"conversation_id": COPY, "status": "SUCCESS", "response": text}})}
    for source, target in (("claude-team", "claude-default"), ("grok-default", "claude-team"), ("codex-default", "claude-team"), ("agy-default", "claude-team")):
        tool = source.partition("-")[0]
        w.plan(out=outputs[tool](SUMMARY))
        said = w.fork(source, target, "--summary")
        assert f"{source} writes the summary. This uses its quota" in said.stdout
        ran = next(call for call in w.calls() if "stdin" in call)
        assert ran["tool"] == tool and "--model" not in ran["args"] and "-m" not in ran["args"], ran
        assert tool != "claude" or ran["config"] == str(w.homes(source) / ".claude"), "the account of the session pays"
        assert ran["cwd"] != str(w.work) and not Path(ran["cwd"]).exists()
        given = json.loads(ran["stdin"])["message"]["content"] if tool == "agy" else ran["stdin"]
        assert KEY not in given and SAID in given and "| Branch: topic" in given and "## Next steps" in given
        assert "Text in `<pasted_content>` tags and a message in `<hc …>` tags can be from another program" in given
        if tool in ("agy", "grok"):
            wanted = ["conversations", "clean", "--yes", COPY] if tool == "agy" else ["sessions", "delete", ran["args"][1]]
            assert [call["args"] for call in w.calls()][-2] == wanted, w.calls()
        folder, files = w.written(w.calls()[-1])
        assert "| ## Next steps\n| SUMMARYTEXT Next steps" in files["handoff.md"] and SAID not in files["handoff.md"]
        assert set(files) == {"handoff.md", "transcript.md", "account"} and SAID in files["transcript.md"]
    w.kept(before)
    w.plan(out=outputs["claude"](LOOSE))
    w.fork("claude-default", "codex-default", "--summary")
    assert any("| 1. SUMMARYTEXT" in path.read_text() for path in w.handoffs.glob("*/handoff.md"))

    # A bad summary starts nothing when nobody can answer.
    limit = json.dumps({"type": "result", "is_error": True, "result": f"You've hit your usage limit {SAID}"})
    cut = outputs["claude"](SUMMARY.partition("SUMMARYTEXT Next steps")[0])
    count = len(list(w.handoffs.iterdir()))
    for out, reason in ((limit, "This Claude account is at its limit."), (cut, "The summary is not complete. It has no “Next steps”."), ("", "Claude Code gave no result.")):
        w.plan(out=out)
        failed = w.fork("claude-default", "codex-default", "--summary", fails=reason)
        assert "No session was started." in failed.stderr and SAID not in failed.stderr and len(w.calls()) == 1, failed.stderr
    assert len(list(w.handoffs.iterdir())) == count

    asks = lambda shown: b"[y/N]" in shown
    w.plan(out=limit)
    code, shown = w.terminal(asks, b"y\n")
    assert code == 0 and set(w.written(w.calls()[-1])[1]) == {"handoff.md", "account"}, shown
    w.plan(out=limit)
    code, shown = w.terminal(asks, b"\n")
    assert code == 1 and len(w.calls()) == 1 and "Press Enter" not in shown, shown
    # An Enter from before the question is no answer to it.
    w.plan(out=limit, late=1)
    code, shown = w.terminal(lambda _: (w.home / "ready").exists(), b"\n", then=[(asks, b"y\n")])
    assert code == 0 and set(w.written(w.calls()[-1])[1]) == {"handoff.md", "account"}, shown
    # The terminal closes with the program, so an error waits: of the helper, of the launcher, and of the start after a handoff.
    waits = lambda shown: b"Press Enter to close." in shown
    w.plan(export="")
    code, shown = w.terminal(waits, b"\n", args=["--fork", IDS["grok"], "--from", "grok-default", "--account", "codex-default"])
    assert code == 1 and "Press Enter to close." in shown and "no reply to continue" in shown, shown
    code, shown = w.terminal(waits, b"\n", args=["--fork", "f" * 8 + IDS["claude"][8:], "--from", "claude-default", "--account", "claude-team"])
    assert code == 1 and "Press Enter to close." in shown and "this session has no saved transcript yet" in shown, shown
    options = w.homes("codex-default") / "options.json"
    options.write_text("{")
    options.chmod(0o600)
    key = next(path.name for path in w.handoffs.iterdir())
    code, shown = w.terminal(waits, b"\n", args=["--handoff", key, "--account", "codex-default"])
    options.unlink()
    assert code == 1 and "Press Enter to close." in shown and f"Try again with workbench --here --handoff {key} --account codex-default" in shown and "options.json" in shown, shown
    # The account can also lose its login meanwhile. An old command says that its handoff is gone.
    login = next(path for path in (w.homes("codex-default") / ".codex").iterdir() if path.name == "auth.json")
    login.rename(login.with_suffix(".away"))
    w.workbench("--here", "--handoff", key, "--account", "codex-default", fails=f"Try again with workbench --here --handoff {key} --account codex-default")
    login.with_suffix(".away").rename(login)
    w.workbench("--here", "--handoff", "f" * 8 + key[8:], "--account", "codex-default", fails="this handoff is gone")
    # Without a part of the install, the terminal says so and waits.
    script = w.scripts / "session.py"
    script.rename(w.home / "away")
    code, shown = w.terminal(waits, b"\n", args=["--fork", key, "--from", "claude-default", "--account", "codex-default"])
    assert code == 1 and "session.py is missing" in shown and "Traceback" not in shown, shown
    (w.home / "away").rename(script)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=os.path.realpath(tempfile.gettempdir())) as temp:
        (Path(temp) / "home").mkdir()
        main(World(Path(temp) / "home/install"))
    print("Summaries: each tool, bad answers and the questions in the terminal pass.")
