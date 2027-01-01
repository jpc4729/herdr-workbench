"""Continue a saved session with another Claude account, and stop the copy at each step. It calls no model."""

import fcntl
import json
import os
import shutil
import stat
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from sessions import IDS, OUTPUT, World

KEY = IDS["claude"]
RESUME = ["--resume", KEY]


def place(w):
    """The session is of the current folder, with subagents and tool results beside its transcript."""
    folder = "".join(c if c.isascii() and c.isalnum() else "-" for c in str(w.work))
    old, new = (w.homes(name) / ".claude/projects" for name in ("claude-default", "claude-team"))
    shutil.rmtree(new)
    (old / "-work").rename(old / folder)
    path, twin = old / folder / w.claude.name, new / folder / w.claude.name
    for name in ("subagents/agent-1.jsonl", "tool-results/one.txt"):
        w.write(path.parent / KEY / name, {"text": f"{name} {OUTPUT}"})
    # A session can save a program too. An import refuses one, but this is the user's own session.
    (path.parent / KEY / "tool-results/one.txt").chmod(0o755)
    return path, twin


def tree(folder):
    return {str(path.relative_to(folder)): path.read_bytes() for path in folder.rglob("*") if path.is_file()}


def allowed(w, path, twin):
    before = w.saved()
    w.plan()
    w.run("continue", KEY, "claude-default", "claude-team")
    (call,) = w.calls()
    assert (call["args"], call["cwd"], call["config"]) == (RESUME, str(w.work), str(w.homes("claude-team") / ".claude")), call
    assert tree(twin.parent) == tree(path.parent) and twin.stat().st_mtime_ns == path.stat().st_mtime_ns
    assert all(stat.S_IMODE(file.stat().st_mode) == (0o700 if file.is_dir() else 0o600) for file in twin.parent.rglob("*"))
    w.kept(before)
    # A copy that went on stays. One that is behind gets the rest.
    whole = path.read_bytes()
    twin.write_bytes(whole + b"{}\n")
    w.run("continue", KEY, "claude-default", "claude-team")
    assert twin.read_bytes() == whole + b"{}\n"
    for behind in (b"", whole[:100]):
        twin.write_bytes(behind)
        w.run("continue", KEY, "claude-default", "claude-team")
        assert twin.read_bytes() == whole
    # Also when only a file beside it went on. Of a small file that Claude Code writes again, the newer one stays.
    agent, title = (Path(KEY) / name for name in ("subagents/agent-1.jsonl", "custom-title.json"))
    more = (path.parent / agent).read_bytes() + b"{}\n"
    (twin.parent / agent).write_bytes(more)
    for home, text, age in ((path, "old", 9), (twin, "new", 0)):
        w.write(home.parent / title, {"title": text})
        os.utime(home.parent / title, (1e9 - age, 1e9 - age))
    twin.write_bytes(whole[:100])
    w.run("continue", KEY, "claude-default", "claude-team")
    assert twin.read_bytes() == whole and (twin.parent / agent).read_bytes() == more and b"new" in (twin.parent / title).read_bytes()
    (path.parent / title).unlink()


def refused(w, path, twin):
    def refuses(reason, *args):
        before = w.saved()
        w.plan()
        w.run("continue", *(args or (KEY, "claude-default", "claude-team")), fails=reason)
        assert w.saved() == before and not w.calls(), (reason, w.calls())

    shutil.rmtree(twin.parents[1])
    for tool in ("codex", "agy", "grok"):
        refuses("Only Claude Code can continue", IDS[tool], f"{tool}-default", "claude-team")
        refuses("Only Claude Code can continue", KEY, "claude-default", f"{tool}-default")
    refuses("Only Claude Code can continue", IDS["codex"], "codex-default", "codex-team")
    for tool in IDS:
        refuses(f"already in {tool}-default. Resume it there", IDS[tool], f"{tool}-default", f"{tool}-default")
    refuses("Expected an action", "../x", "claude-default", "claude-team")
    refuses("Expected an action", KEY, "claude-team")
    refuses("There is no account", KEY, "claude-gone", "claude-team")
    refuses("There is no account", KEY, "claude-default", "claude-gone")
    refuses("not a saved session", "f" + KEY[1:], "claude-default", "claude-team")

    # Another folder with the same project name, a session of the SDK, and one without a message.
    whole = path.read_text()
    for text in (whole.replace(str(w.work), str(w.work).replace(" ", "-")), whole.replace('"type":"user"', '"entrypoint":"sdk-cli","type":"user"'), "", "{}\n"):
        path.write_text(text)
        refuses("not a saved session")
    path.write_text(whole)

    # A session that is open, there or here. The file of a process that ended or that is half written says nothing.
    for name, reason in (("claude-default", "or it is open"), ("claude-team", "already open in claude-team")):
        folder = w.homes(name) / ".claude/sessions"
        folder.mkdir()
        (folder / "half.json").write_text('{"pid":')
        (folder / "open.json").write_text(json.dumps({"pid": os.getpid(), "sessionId": KEY}))
        refuses(reason)
        shutil.rmtree(folder)
        folder.symlink_to(w.folder)
        refuses("Unsafe")
        folder.unlink()

    # Nothing leads a copy out of the account.
    elsewhere = w.folder / "elsewhere"
    elsewhere.mkdir()
    twin.parent.mkdir(parents=True)
    beside, copy = path.with_suffix(""), twin.with_suffix("")
    for link, target in ((beside / "link", elsewhere), (beside / "subagents/link", path), (copy, elsewhere), (twin, elsewhere / "gone")):
        link.symlink_to(target)
        refuses("Unsafe")
        link.unlink()
    for file in (path, beside / "tool-results/one.txt"):
        os.link(file, w.folder / "second-name")
        refuses("Unsafe history file")
        (w.folder / "second-name").unlink()
    twin.parent.rmdir()
    twin.parent.symlink_to(elsewhere)
    refuses("Unsafe folder")
    twin.parent.unlink()
    twin.parent.mkdir()
    twin.write_text("other\n")
    refuses("differs")
    # Also when they differ only after a megabyte.
    for file, end in ((path, "one\n"), (twin, "two\n")):
        file.write_text(whole + "x" * (1 << 20) + end)
    refuses("differs")
    path.write_text(whole)
    twin.unlink()
    # A subagent that went another way there stops the copy before its first file.
    w.write(copy / "subagents/agent-1.jsonl", {"text": "other"})
    refuses("differs")
    shutil.rmtree(copy)

    # An account that cannot start gets no copy.
    options = w.homes("claude-team") / "options.json"
    options.touch(mode=0o600)
    refuses("options.json")
    options.unlink()
    with (w.homes("claude-team") / ".ready").open("r+b") as marker:
        fcntl.flock(marker, fcntl.LOCK_EX)
        w.run("continue", KEY, "claude-default", "claude-team", fails="Another session is on its way to claude-team")
    assert not twin.exists()


def stopped(w, path, twin, before):
    """At each step, the other account has all of the session or what it had before, and the next try goes on."""
    whole, last, done = tree(path.parent), 0, None
    while not done or done.returncode:
        last += 1
        shutil.rmtree(twin.parents[1], ignore_errors=True)
        if before is not None:
            twin.parent.mkdir(parents=True)
            twin.write_bytes(before)
        w.plan()
        done = w.stop(last, w.home, "continue", KEY, "claude-default", "claude-team")
        assert done.returncode in (0, 42), done.stderr
        found = {name: data for name, data in tree(twin.parents[1]).items() if not name.endswith(".part")}
        main = found.pop(f"{twin.parent.name}/{twin.name}", None)
        assert all(whole[name.partition("/")[2]] == data for name, data in found.items()), (last, found.keys())
        assert main == before or main == whole[twin.name] and len(found) == len(whole) - 1, (last, main)
        w.run("continue", KEY, "claude-default", "claude-team")
        assert tree(twin.parent) == whole, last
    assert last > 12 and tree(path.parent) == whole, last


def answers(w, path, twin):
    allowed(w, path, twin)
    refused(w, path, twin)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp, ThreadPoolExecutor() as pool:
        # Each world changes the umask. Finish them all before starting a thread.
        worlds = [World(Path(temp).resolve() / str(n)) for n in range(3)]
        places = [place(w) for w in worlds]
        jobs = [pool.submit(answers, worlds[0], *places[0]), pool.submit(stopped, worlds[1], *places[1], None),
                pool.submit(stopped, worlds[2], *places[2], places[2][0].read_bytes()[:100])]
        for job in jobs:
            job.result()
    print("Continued sessions: copies, refusals and stops pass.")
