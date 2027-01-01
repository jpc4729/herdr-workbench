"""What the user already has: tool folders that work in place, and histories to copy."""

import fcntl
import json
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import FOLDERS
from provider import TOOLS
from signins import test


def snapshot(folder):
    """What the user has. The fake tools write their calls there."""
    return {str(path.relative_to(folder)): (path.lstat().st_mode, path.lstat().st_mtime_ns, path.read_bytes() if path.is_file() else None)
            for path in folder.rglob("*") if path.name != "calls"}


def sources(w):
    return {row["source"]: row for row in json.loads(w.act("folders").stdout)}


def linked(w):
    """Existing folders of the user work in place, and nothing in them changes."""
    own = {}
    for tool, folder in FOLDERS.items():
        for suffix in ("", "-regular") if tool in ("claude", "codex") else ("",):
            path = w.home / (folder + suffix)
            path.mkdir(mode=0o755)
            path.chmod(0o755)
            (path / "settings.json").write_text("{}")
            (path / "shared").symlink_to(w.folder)
            if tool in ("codex", "grok"):
                (path / "auth.json").write_text("{}")
            if tool == "agy":
                (path / "antigravity-cli").mkdir()
            own[f"{tool}{suffix or '-default'}"] = path
    (w.home / "signed-in").touch()
    assert sources(w) == {name: {"source": name, "id": name, "folder": str(path), "use": True} for name, path in own.items()}
    assert "Unknown folder" in w.act("use", "claude-other", fail=True).stderr
    # A folder without a login gives no account, and neither does one whose tool is gone or that others can change.
    (w.home / "logged-out").touch()
    assert "Sign in with claude first" in w.act("use", "claude-default", fail=True).stderr
    (w.home / "logged-out").unlink()
    (w.home / "signed-in").unlink()
    assert "Sign in with agy first" in w.act("use", "agy-default", fail=True).stderr
    (w.home / "signed-in").touch()
    (w.home / ".codex/auth.json").rename(w.home / "auth.json")
    assert "Sign in with codex first" in w.act("use", "codex-default", fail=True).stderr
    (w.home / "auth.json").rename(w.home / ".codex/auth.json")
    own["codex-regular"].chmod(0o777)
    w.act("use", "codex-regular", fail=True)
    own["codex-regular"].chmod(0o755)
    (w.tools / "grok").rename(w.tools / "hidden")
    assert "Install grok" in w.act("use", "grok-default", fail=True).stderr
    (w.tools / "hidden").rename(w.tools / "grok")
    assert not list(w.accounts.iterdir())

    before = snapshot(w.home)
    for name, path in own.items():
        assert json.loads(w.act("use", name).stdout) == {"id": name, "folder": str(path)}
        w.act("use", name, fail=True)
        home, tool = w.accounts / name, name.partition("-")[0]
        assert (home / ".linked").read_text() == f"{path}\n" and stat.S_IMODE((home / ".linked").stat().st_mode) == 0o600
        # The fake tool answers with the name of the folder around its own.
        assert (home / ".ready").read_text() == (f"{w.home.name}@example.org" if tool == "agy" else "")
        assert w.ready(name)
        call = json.loads((w.home / "calls").read_text().splitlines()[-1])
        # With its variable set, Claude Code would look for another login.
        assert call[0] == tool and call[3].get(TOOLS[tool][2]) == (None if name == "claude-default" else str(path))
        assert call[3]["HOME"] == str(w.home) and "AGY_CLI_FORCE_FILE_TOKEN_STORAGE" not in call[3]
        assert "inherited" not in call[3].values()
    assert sources(w) == {} and snapshot(w.home) == before
    # The user can sign in there again. Only the tool writes in the folder.
    w.act("sign-in", "claude-default")
    assert w.ready("claude-default") and snapshot(w.home) == before
    assert {path.name for path in (w.accounts / "claude-default").iterdir()} == {"tmp", ".linked", ".ready"}


def imports(w):
    claude, codex, grok = w.home / ".claude-team", w.home / ".codex", w.home / ".grok"
    managed = w.home / ".local/share/herdr-workbench/accounts/claude-default/.claude"
    for folder in (claude, codex, grok, managed, w.home / ".gemini/antigravity-cli"):
        folder.mkdir(parents=True)
        (folder / "auth.json").write_text("private")
        (folder / "settings.json").write_text("untrusted")
    # Only how long Claude Code keeps old transcripts comes along, or it would delete some of the copy.
    (claude / "settings.json").write_text('{"cleanupPeriodDays": 3650, "model": "untrusted"}')
    (w.home / ".codex-unsafe").symlink_to(codex)
    for name in (".codex-default", ".grok-3", ".agy-2", ".gemini-7/antigravity-cli", ".gemini-8", ".grok-0", ".agy-team",
                 ".claude-secret", ".claude-Invalid", "claude-visible", ".claude-"):
        (w.home / name).mkdir(parents=True)
    (w.home / ".gemini-8/antigravity-cli").symlink_to(w.home / ".gemini/antigravity-cli")
    (w.home / ".gemini-9").symlink_to(w.home / ".gemini")
    (w.home / ".claude-secret/projects").symlink_to(claude)
    modified = 1_690_000_000_123_456_789
    for folder, transcript in ((claude, "projects/-dir/one.jsonl"), (managed, "projects/-dir/two.jsonl"),
                               (codex, "sessions/2026/12/31/rollout-2026-12-31.jsonl"), (codex, "sessions/2026/11/30/rollout-zipped.jsonl.zst"),
                               (codex, "archived_sessions/rollout-archived.jsonl")):
        path = folder / transcript
        path.parent.mkdir(parents=True)
        path.write_text('{"cwd":"/dir","lastPrompt":"Hello"}\n')
        os.utime(path, ns=(modified, modified))
        for other in ("hooks.js", "-option.jsonl", ".hidden.jsonl"):
            (path.parent / other).write_text("untrusted")
    for name in ("settings.jsonl", "auth.jsonl"):
        (codex / "sessions/2026/12/31" / name).write_text("private")
    # Two folders that give the same account have a longer name.
    found = sources(w)
    assert list(found) == [".codex-default/codex-default", ".codex/codex-default", "agy-2", "agy-7", "agy-default", "claude-secret",
                           "claude-team", "grok-3", "grok-default", "workbench/claude-default"], list(found)
    assert found[".codex/codex-default"] == {"source": ".codex/codex-default", "id": "codex-default", "folder": str(codex), "use": True}
    assert not found["workbench/claude-default"]["use"]
    assert "Import this one" in w.act("use", "workbench/claude-default", fail=True).stderr
    for bad in ("codex-default", "../.codex", "codex-unsafe", "workbench/../claude-team", "claude-missing", "claude-secret"):
        w.act("import", bad, fail=True)
    one = claude / "projects/-dir/one.jsonl"
    unsafe = one.with_name("unsafe.jsonl")
    for make in (lambda: unsafe.symlink_to(claude / "auth.json"), lambda: os.link(claude / "auth.json", unsafe), lambda: os.mkfifo(unsafe),
                 lambda: unsafe.touch(mode=0o700)):
        make()
        w.act("import", "claude-team", fail=True)
        unsafe.unlink()
    assert not list(w.accounts.iterdir())
    shutil.rmtree(w.home / ".claude-secret")
    del found["claude-secret"], found[".codex-default/codex-default"]

    before = snapshot(w.home)
    for source, row in found.items():
        name, home = row["id"], w.accounts / row["id"]
        assert w.act("import", source).stdout == f"Imported {name}. Sign in to it in Accounts.\n"
        kept = {str(path.relative_to(home)) for path in home.rglob("*") if path.is_file()}
        history = {"claude-team": {".claude/projects/-dir/one.jsonl"}, "claude-default": {".claude/projects/-dir/two.jsonl"},
                   "codex-default": {".codex/sessions/2026/12/31/rollout-2026-12-31.jsonl", ".codex/sessions/2026/11/30/rollout-zipped.jsonl.zst",
                                     ".codex/archived_sessions/rollout-archived.jsonl"}}.get(name, set())
        new = {"claude": ".claude/settings.json", "codex": ".codex/config.toml"}.get(name.partition("-")[0])
        assert kept == {".pending", *history, new} - {None}, (name, kept)
        if new == ".claude/settings.json":
            settings = json.loads((home / new).read_text())
            assert "statusLine" in settings and settings.get("cleanupPeriodDays") == (3650 if name == "claude-team" else None)
            assert "untrusted" not in str(settings)
        for copy in map(home.joinpath, history):
            assert copy.read_bytes() == one.read_bytes() and copy.stat().st_mtime_ns == modified
            assert stat.S_IMODE(copy.stat().st_mode) == 0o600
        assert not w.ready(name) and not w.calls(name)
        w.act("import", source, fail=True)
        w.act("sign-in", name, answer="yes\n")
        assert w.ready(name)
    assert sources(w) == {} and snapshot(w.home) == before


def stopped(w):
    """A stop in the middle of a copy leaves no account."""
    folder = w.home / ".claude-old/projects/-dir"
    folder.mkdir(parents=True)
    with (folder / "big.jsonl").open("wb") as file:
        file.truncate(4 << 30)  # It has no blocks on the disk.
    with subprocess.Popen(w.command("import", "claude-old"), cwd=w.project, env=w.env, stderr=subprocess.PIPE) as child:
        while not list(w.accounts.glob(".new-*/.claude/projects/-dir/big.jsonl")):
            assert child.poll() is None, child.stderr.read()
        child.terminate()
        child.wait(30)
    assert not list(w.accounts.iterdir()) and list(sources(w)) == ["claude-old"]
    # What a killed import left goes with the next one. A folder in use stays, and so does one that is too new to have its lock.
    shutil.copy(__file__, folder / "big.jsonl")
    left, used, new = (w.accounts / f".new-{name}" for name in ("left", "used", "new"))
    for home in (left, used, new):
        (home / ".claude").mkdir(parents=True)
        os.utime(home, None if home == new else (1, 1))
    fd = os.open(used, os.O_RDONLY)
    fcntl.flock(fd, fcntl.LOCK_EX)
    w.act("import", "claude-old")
    os.close(fd)
    assert sorted(w.accounts.iterdir()) == sorted([used, new, w.accounts / "claude-old"])


if __name__ == "__main__":
    test(linked, imports, stopped)
