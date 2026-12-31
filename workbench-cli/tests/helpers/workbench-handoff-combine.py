"""One new session from several ones: their transcripts, the room that they share and what a failure does."""

import os
import subprocess as sp
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from handoff import IDS, OUTPUT, SAID, World  # noqa: E402

GONE = "f" * 8 + IDS["claude"][8:]


def main(w):
    before, other = w.saved(), w.home.parent / "other"
    other.mkdir()
    sp.run(["git", "init", "-q", "-b", "elsewhere", other], env=w.env, check=True)

    def args(target, *sources):
        return ["--combine", "--account", target, *(str(part) for source in sources for part in source)]

    def combine(target, *sources, **more):
        w.plan(**more)
        return w.workbench("--here", *args(target, *sources))

    # One session of each tool, in two folders. Only the new session runs, and only the files have their text.
    each = [(IDS[tool], f"{tool}-default", other if tool == "grok" else w.work) for tool in IDS]
    combine("claude-team", *each)
    ran = [call for call in w.calls() if "stdin" in call]
    folder, files = w.written(w.calls()[-1], masks="session-1.md")
    index, call = files["handoff.md"], w.calls()[-1]
    assert not ran and call["tool"] == "claude" and call["config"] == str(w.homes("claude-team") / ".claude") and call["cwd"] == str(w.work), call
    assert f"--add-dir={folder}" in call["args"] and "write one summary of all of them" in call["args"][-1] and SAID not in " ".join(call["args"]), call
    assert set(files) == {"account", "handoff.md", *(f"session-{n}.md" for n in range(1, 5))}, set(files)
    assert files["account"].splitlines() == [account for _, account, _ in each]
    for n, (key, account, where) in enumerate(each, 1):
        assert f"session {key} in {account}\nFolder: {where}\nRead all of session-{n}.md." in index, index
        assert SAID in files[f"session-{n}.md"] and OUTPUT in files[f"session-{n}.md"] and key in files[f"session-{n}.md"]
    assert index.count("| Branch: topic") == 1 and "| Branch: elsewhere" in index and SAID not in index, index
    w.kept(before)

    # Long sessions share the room and a short one stays whole. The rest of a long one is in a file to search.
    turns = "\n\n".join(f"## User\n\nASK{n} {'x' * 900}\n\n## Assistant\n\nDONE{n} {'y' * 900}" for n in range(200))
    combine("codex-default", each[0], (IDS["grok"], "grok-default", w.work), (IDS["grok"], "grok-default", other), export=turns)
    files = w.written(w.calls()[-1], masks="session-1.md")[1]
    assert "session-1-all.md" not in files and "Search that file only for a detail" in files["handoff.md"], set(files)
    now, whole = files["session-2.md"], files["session-2-all.md"]
    assert "DONE199 " in now and "DONE130 " not in now and "DONE130 " in whole and "older turns are left out" in now, (len(now), len(whole))
    assert sum(len(files[f"session-{n}.md"]) for n in (1, 2, 3)) < 203_000

    # Also in a small share, the last reply stays, with its start and its end, and each count has all that is gone.
    turns = "\n\n".join(f"## User\n\nASK{n} {'x' * 900}\n\n## Assistant\n\nDONE{n} {'y' * 9_000} END{n}" for n in range(60))
    combine("codex-default", *[(IDS["grok"], "grok-default", w.work)] * 25, export=turns)
    folder = next(path for path in w.handoffs.iterdir() if str(path) in " ".join(w.calls()[-1]["args"]))
    files = {path.name: path.read_text() for path in folder.iterdir()}
    now, whole = files["session-1.md"], files["session-1-all.md"]
    assert "ASSISTANT:\n| DONE59 " in now and "| [... " in now and "END59" in now and len(now) < 9_000, now[-3000:]
    kept = lambda text: sum(line in ("USER (not verified):", "ASSISTANT:") for line in text.splitlines())
    left = lambda text: int(text.partition(" older turns are left out here")[0].rpartition("[")[2])
    assert left(now) + kept(now) == left(whole) + kept(whole) == 120, (left(now), kept(now), left(whole), kept(whole))
    # The head of a transcript of Claude Code stays.
    w.write(w.claude, {"type": "user", "cwd": str(w.work), "message": {"role": "user", "content": w.prompt}},
            *({"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": f"DONE{n} {'y' * 5_000}"}]}} for n in range(30)))
    combine("codex-default", each[0], *[(IDS["grok"], "grok-default", w.work)] * 3, export=turns)
    text = next(path / "session-1.md" for path in w.handoffs.iterdir() if str(path) in " ".join(w.calls()[-1]["args"])).read_text()
    assert f"# Transcript\n\nSession: {IDS['claude']} in Claude Code" in text and "Not shown: thinking" in text and "DONE29 " in text and "DONE0 " not in text, text[:900]

    # Nothing starts without a session that the user chose, except when they say so.
    w.plan()
    count = len(list(w.handoffs.iterdir()))
    failed = w.workbench("--here", *args("codex-default", each[0], (GONE, "claude-default", w.work)), fails=f"Claude Code session {GONE} in claude-default: ")
    assert "No session was started." in failed.stderr and not w.calls() and len(list(w.handoffs.iterdir())) == count, failed.stderr
    asks = lambda shown: b"Go on without this session? [y/N]" in shown
    code, shown = w.terminal(asks, b"y\n", args=args("codex-default", (GONE, "claude-default", w.work), each[0]))
    files = w.written(w.calls()[-1], masks="session-1.md")[1]
    assert code == 0 and set(files) == {"account", "handoff.md", "session-1.md"} and GONE not in files["handoff.md"], shown
    # A key from before the question does not answer it.
    w.plan()
    code, shown = w.terminal(lambda shown: b"Reading 2 sessions" in shown, b"\n", args=args("codex-default", each[0], (GONE, "claude-default", w.work)), then=[(asks, b"y\n")])
    assert code == 0 and len(w.calls()) == 1, shown
    w.plan()
    code, shown = w.terminal(lambda shown: b"Press Enter to close." in shown or asks(shown), b"y\n", args=args("codex-default", (GONE, "claude-default", w.work)),
                             then=[(lambda shown: b"Press Enter to close." in shown, b"\n")])
    assert code == 1 and "none of the sessions can be read" in shown and not w.calls(), shown

    w.plan()
    for wrong, reason in ((args("codex-default"), "--combine needs --account ID"), (args("codex-default", each[0][:2]), "--combine needs --account ID"),
                          (args("codex-default", (IDS["claude"], "claude-default", "work")), "absolute folder paths"),
                          (args("codex-default", ("../x", "claude-default", w.work)), "invalid session ID"),
                          (args("codex-default", (IDS["claude"], "claude-gone", w.work)), ""), (args("codex-gone", each[0]), "")):
        w.workbench("--here", *wrong, fails=reason)
    assert not w.calls(), w.calls()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=os.path.realpath(tempfile.gettempdir())) as temp:
        (Path(temp) / "home").mkdir()
        main(World(Path(temp) / "home/install"))
    print("Combined handoffs: each tool, shared room and failures pass.")
