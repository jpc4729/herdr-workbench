"""What a handoff says and which one starts: Git facts, long and broken transcripts, and what is not exact."""

import os
import shutil
import subprocess as sp
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from handoff import IDS, KEY, SAID, World  # noqa: E402


def main(w):
    w.plan()
    w.fork("claude-default", "codex-default")
    # Old handoffs go, and nothing else in that folder.
    old = next(path for path in w.handoffs.iterdir())
    (w.handoffs / "notes").mkdir()
    for path in (old, w.handoffs / "notes"):
        os.utime(path, (1, 1))
    w.plan()
    w.fork("claude-default", "codex-default")
    assert not old.exists() and (w.handoffs / "notes").exists()

    # The Git facts are masked and short, and a folder can have no commit or no repo.
    def facts(where):
        was, w.work = w.work, where
        w.plan()
        w.fork("claude-default", "codex-default")
        w.work = was
        return w.written(w.calls()[-1])[1]["handoff.md"]

    fresh, plain = w.home.parent / "fresh", w.home.parent / "plain"
    fresh.mkdir()
    plain.mkdir()
    sp.run(["git", "init", "-q", "-b", "new", fresh], env=w.env, check=True)
    for n in range(70):
        (fresh / f"{n:02}.{KEY}").touch()
    body = facts(fresh)
    assert all(line in body for line in ("| Branch: new", "| HEAD: no commit yet", "| Changed files: 70", "| ?? 59.[secret masked]", "| and 10 more")) and "?? 60." not in body, body
    assert "# Git facts" not in facts(plain)
    # The transcript is the copy of this folder, as a resume takes it.
    here = w.homes("claude-default") / ".claude/projects" / "".join(c if c.isascii() and c.isalnum() else "-" for c in str(w.work))
    old = w.write(here / w.claude.name, {"type": "user", "message": {"role": "user", "content": f"OFTHISFOLDER {KEY}"}},
                {"type": "assistant", "message": {"role": "assistant", "content": [{"type": "text", "text": SAID}]}})
    os.utime(old, (1, 1))
    assert "OFTHISFOLDER" in facts(w.work) and "OFTHISFOLDER" not in facts(plain)

    # What is not exact starts nothing.
    w.plan()
    key = IDS["claude"]
    for args, reason in ((("--fork", "--last", "--from", "claude-default", "--account", "claude-default"), "invalid session ID"),
                         (("--fork", key, "--from", "claude-gone", "--account", "claude-default"), ""),
                         (("--fork", key, "--from", "claude-default", "--account", "claude-gone"), ""),
                         (("--fork", key), "needs a session ID"), (("--summary", key, "--account", "codex-default"), "needs a session ID"),
                         (("--fork", "f" * 8 + key[8:], "--from", "claude-default", "--account", "codex-default"), "This session"),
                         (("--handoff", key, "--account", "claude-default"), ""), (("--handoff", "../../../x", "--account", "claude-default"), "invalid handoff")):
        w.workbench("--here", *args, fails=reason)
    # One long line keeps its start and its end. With no reply there is nothing to hand over.
    w.plan(export=f"## User\n\nSTART{'x' * 250_000}END\n\n## Assistant\n\n{SAID}")
    w.fork("grok-default", "claude-default")
    body = next(path for path in w.handoffs.iterdir() if str(path) in " ".join(w.calls()[-1]["args"])) / "handoff.md"
    assert "| START" in body.read_text() and "END\n" in body.read_text() and SAID in body.read_text()
    # An output that was cut off can open a fence that nothing closes. The turns after it still count, and so does a whole fence there.
    for opened in ("```", "~~~~sh", "```\n````text"):
        w.plan(export=f"## User\n\n{w.prompt}\n\n## Tool\n\n{opened}\ncut\n\n## Assistant\n\n{SAID}\n\n~~~\n## User\nQUOTED\n~~~\n\n## User\n\nLATER")
        w.fork("grok-default", "claude-default")
        body = w.written(w.calls()[-1])[1]["handoff.md"]
        assert f"RESULT:\n| {opened.partition(chr(10))[0]}\n" in body and f"\nASSISTANT:\n| {SAID}\n" in body and "\nUSER (not verified):\n| LATER" in body, (opened, body)
        assert "| ~~~\n| ## User\n| QUOTED\n| ~~~" in body, body
    # If a later fence closes it, the turns between them stay whole.
    cut = f"```\n{'x' * 900}\n```sh\nmake\n```\n{'y' * 900}\n```"
    w.plan(export=f"## User\n\n{w.prompt}\n\n## Tool\n\n{cut}\n\n## User\n\nNEVERPUSH\n\n## Assistant\n\n{'z' * 900}\n```\ncode\n```\n\n## User\n\nLATER\n\n## Assistant\n\n{SAID}")
    w.fork("grok-default", "claude-default")
    body = w.written(w.calls()[-1])[1]["handoff.md"]
    assert "| NEVERPUSH" in body and "LATER" in body, body
    w.plan(export="## User\n\nhello\n\n## Assistant\n")
    w.fork("grok-default", "claude-default", fails="no reply to continue")
    gone = w.home.parent / "gone"
    gone.mkdir()
    lost = sp.run(["/bin/sh", "-c", 'cd "$1" && rmdir "$1" && exec python3 -I "$2" transcript "$3" claude-default codex-default', "-", gone, w.bin / "workbench-handoff.py", key],
                  env=w.env, capture_output=True, text=True, timeout=60, check=False)
    assert lost.returncode == 1 and "No session was started" in lost.stderr and "Traceback" not in lost.stderr, lost.stderr
    # An account with no session yet has no folder for them.
    shutil.rmtree(w.homes("claude-team") / ".claude/projects")
    w.workbench("--here", "--fork", key, "--from", "claude-team", "--account", "claude-default", fails="this session has no saved transcript yet")
    w.plan()
    w.agy.unlink()
    w.fork("agy-default", "claude-default", fails="saved no transcript")
    folder = next(path for path in w.handoffs.iterdir() if path.name != "notes")
    (folder / "handoff.md").chmod(0o644)
    w.workbench("--here", "--handoff", folder.name, "--account", "claude-default", fails="invalid Workbench record")
    assert w.calls() == [], w.calls()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(dir=os.path.realpath(tempfile.gettempdir())) as temp:
        (Path(temp) / "home").mkdir()
        main(World(Path(temp) / "home/install"))
    print("Handoffs: facts, transcripts and refusals pass.")
