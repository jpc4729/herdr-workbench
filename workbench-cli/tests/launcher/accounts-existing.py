"""What the user already has: tool folders that work in place, histories to copy, and the user's own editor."""

import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from accounts import THREAD, TOOLS, test  # noqa: E402
from install import CLI  # noqa: E402


def linked(w):
    """Existing folders of the user work in place, and nothing in them changes."""
    root, home, base, notes, env, run = w.root, w.home, w.base, w.notes, w.env, w.run
    w.workspace()
    for tool in TOOLS:
        run("--connect", tool, answer="yes\n")
    accounts = base / "accounts"

    def files(folder):
        return {
            str(path.relative_to(folder)): (path.stat().st_mode, path.read_bytes())
            for path in folder.rglob("*")
            if path.is_file()
        }

    folders = {}
    for tool, folder in (
        ("claude", ".claude"),
        ("codex", ".codex"),
        ("grok", ".grok"),
        ("agy", ".gemini"),
    ):
        for suffix in ("", "-regular") if tool in ("claude", "codex") else ("",):
            path = home / (folder + suffix)
            path.mkdir(mode=0o755)
            (path / "settings.json").write_text("{}")
            (path / "shared").symlink_to(root)
            if tool in ("codex", "grok"):
                (path / "auth.json").write_text("{}")
            if tool == "agy":
                (path / "antigravity-cli").mkdir()
            folders[f"{tool}{suffix or '-default'}"] = path
    (home / ".claude.json").write_text(
        '{"oauthAccount":{"accountUuid":"u1","emailAddress":"mine@example.org"}}'
    )
    (home / "signed-in").touch()
    before = {id: files(path) for id, path in folders.items()}
    offered = run("--list", "imports").stdout.split()
    # An ID that Workbench already has is not offered, so a user chooses first.
    assert offered == ["claude-regular", "codex-regular"], offered
    moved = accounts.rename(base / "accounts-before")
    try:
        assert run("--list", "imports").stdout.split() == sorted(folders)
        assert "unknown profile" in run("--use", "claude-other", error=True).stderr
        (home / "logged-out").touch()
        assert "Sign in with claude first" in run(
            "--use", "claude-default", error=True
        ).stderr
        assert not list(accounts.iterdir())
        (home / "logged-out").unlink()
        for id, path in folders.items():
            assert f"{id} uses {path}. Nothing in it changed." in run("--use", id).stdout
            run("--use", id, error=True)
        ids = run("--recovery-accounts").stdout.splitlines()
        assert dict(line.split("\t") for line in ids) == {
            id: str(path) for id, path in folders.items()
        }
        rows = [r.split("\t") for r in run("--list", "accounts").stdout.splitlines()]
        assert {row[1]: row[3] for row in rows} == {i: str(p) for i, p in folders.items()}
        assert rows[0][1] == "claude-default" and rows[0][5] == "mine@example.org", rows
        for id, path in folders.items():
            tool = id.partition("-")[0]
            run("--here", "--start", id)
            last = json.loads((home / "calls").read_text().splitlines()[-1])
            command, _, _, child = last
            assert command == tool and child["HOME"] == str(home)
            # With its variable set, Claude Code would look for another login.
            default = id == "claude-default"
            assert child.get(TOOLS[tool][2]) == (None if default else str(path)), id
            assert "AGY_CLI_FORCE_FILE_TOKEN_STORAGE" not in child
            assert "inherited" not in child.values()
        # The separate window has its own XDG folders. A tool gets the user's again.
        env["XDG_CONFIG_HOME"] = str(base / "config")
        env["WORKBENCH_USER_XDG_CONFIG_HOME"] = str(home / "my config")
        env["XDG_STATE_HOME"] = str(base / "state")
        env["GNUPGHOME"] = str(base / "data/gnupg")  # derived by a shell profile
        run("--here", "--start", "codex-default")
        child = json.loads((home / "calls").read_text().splitlines()[-1])[3]
        assert child["XDG_CONFIG_HOME"] == str(home / "my config")
        assert not {"XDG_STATE_HOME", "GNUPGHOME"} & child.keys()
        for key in ("XDG_CONFIG_HOME", "WORKBENCH_USER_XDG_CONFIG_HOME", "XDG_STATE_HOME", "GNUPGHOME"):
            del env[key]

        # A session goes from one existing folder to the other, and to no other place.
        notes = root / "any folder"
        name = re.sub("[^a-zA-Z0-9]", "-", str(notes))
        source = folders["claude-default"] / f"projects/{name}/{THREAD}.jsonl"
        source.parent.mkdir(parents=True)
        source.write_text(
            json.dumps({"cwd": str(notes), "lastPrompt": "Mine"}, separators=(",", ":"))
            + "\n"
        )
        (row,) = run("--list", "sessions").stdout.splitlines()
        assert row.split("\t")[1:4] == [str(source), "claude", "claude-default"], row
        run("--here", "--session", str(source), "--account", "claude-regular")
        copy = folders["claude-regular"] / source.relative_to(folders["claude-default"])
        assert copy.read_bytes() == source.read_bytes()
        for path in (source, copy):
            path.unlink()

        folders["codex-regular"].chmod(0o777)
        run("--here", "--start", "codex-regular", error=True)
        folders["codex-regular"].chmod(0o755)
        # To stop the use of a folder needs no logout, and leaves it as it is.
        shown = run("--remove-account", "claude-default", "--show").stdout
        assert shown.rstrip("\n").split("\t")[2:] == ["mine@example.org", "0", "", "unlink", ""]
        run("--remove-account", "claude-default", "--history", "delete", error=True)
        (accounts / "claude-default/options.json").touch(mode=0o600)
        (accounts / "claude-default/options.json").write_text('["--verbose"]')
        # Only the themes that Workbench linked go.
        themes = folders["codex-default"] / "themes"
        themes.mkdir()
        (themes / "dark-2026.tmTheme").symlink_to(base / "themes/codex/dark-2026.tmTheme")
        (themes / "mine.tmTheme").touch()
        for id in folders:
            assert "unchanged" in run("--remove-account", id, "--history", "keep").stdout
        assert [path.name for path in themes.iterdir()] == ["mine.tmTheme"]
        shutil.rmtree(themes)
        assert not list(accounts.iterdir())
        assert (base / "state/workbench/removals/claude-default/options.json").exists()
        assert not any(
            "logout" in json.loads(line)[1]
            for line in (home / "calls").read_text().splitlines()
        )
        run("--use", "claude-default")
        assert {id: files(path) for id, path in folders.items()} == before
    finally:
        shutil.rmtree(accounts)
        moved.rename(accounts)
        for path in folders.values():
            shutil.rmtree(path)
        for name in (".claude.json", "signed-in", "calls"):
            (home / name).unlink()


def imports(w):
    home, base, run = w.home, w.base, w.run
    w.workspace()
    accounts = base / "accounts"
    (home / ".codex-default").mkdir()
    assert run("--list", "imports").stdout.splitlines() == ["codex-default"]
    claude = home / ".claude-team"
    codex = home / ".codex"
    grok = home / ".grok"
    managed = home / ".local/share/herdr-workbench/accounts/claude-default/.claude"
    for folder in (claude, codex, grok, managed, home / ".gemini/antigravity-cli"):
        folder.mkdir(parents=True)
        (folder / "auth.json").write_text("private")
        (folder / "settings.json").write_text("untrusted")
    (home / ".codex-unsafe").symlink_to(codex)
    (home / ".grok-3").mkdir()
    (home / ".agy-2").mkdir()
    (home / ".gemini-7/antigravity-cli").mkdir(parents=True)
    (home / ".gemini-8").mkdir()
    (home / ".gemini-8/antigravity-cli").symlink_to(home / ".gemini/antigravity-cli")
    (home / ".gemini-9").symlink_to(home / ".gemini")
    (home / ".grok-0").mkdir()
    (home / ".agy-team").mkdir()
    (home / ".claude-secret").mkdir()
    (home / ".claude-secret/projects").symlink_to(claude)
    (home / ".claude-Invalid").mkdir()
    modified = 1_690_000_000_123_456_789
    for folder, transcript in (
        (claude, "projects/-dir/one.jsonl"),
        (codex, "sessions/2026/12/31/rollout-2026-12-31.jsonl"),
        (managed, "projects/-dir/two.jsonl"),
    ):
        src = folder / transcript
        src.parent.mkdir(parents=True)
        src.write_text('{"cwd":"/dir","lastPrompt":"Hello"}\n')
        os.utime(src, ns=(modified, modified))
        (src.parent / "hooks.js").write_text("untrusted")
    expected = [
        ".codex-default/codex-default",
        ".codex/codex-default",
        "agy-2",
        "agy-7",
        "agy-default",
        "claude-secret",
        "claude-team",
        "grok-3",
        "grok-default",
        "workbench/claude-default",
    ]
    listed = sorted(run("--list", "imports").stdout.splitlines())
    assert listed == expected, listed
    # Only the selected source contains the rollout checked below.
    run("--import", "codex-default", error=True)
    expected.remove(".codex-default/codex-default")
    assert not accounts.exists()
    run("--import", "claude-secret", error=True)
    (home / ".claude-secret/projects").unlink()
    (home / ".claude-secret").rmdir()
    expected.remove("claude-secret")
    assert run("--list", "accounts").stdout == ""
    assert not list(accounts.glob("*"))
    for bad in (
        "../.codex",
        "codex-unsafe",
        "workbench/../claude-team",
        "claude-missing",
    ):
        run("--import", bad, error=True)
    source = claude / "projects/-dir/one.jsonl"
    unsafe = source.with_name("unsafe.jsonl")
    for link in (unsafe.symlink_to, unsafe.hardlink_to):
        link(claude / "auth.json")
        run("--import", "claude-team", error=True)
        assert not (accounts / "claude-team").exists()
        unsafe.unlink()
    (codex / "sessions/2026/12/31/settings.jsonl").write_text("private")
    (codex / "sessions/2026/12/31/auth.jsonl").write_text("private")

    def snapshot():
        return {
            path: (path.lstat().st_mode, path.read_bytes() if path.is_file() else None)
            for path in home.rglob("*")
        }

    before = snapshot()
    for identifier in expected:
        name = identifier.split("/")[-1]
        profile = accounts / name
        assert f"--relogin {name}" in run("--import", identifier).stdout
        assert not (profile / ".ready").exists()
        assert not (profile / "calls").exists()
        assert not list(profile.rglob("auth.json"))
        assert not list(profile.rglob("auth.jsonl"))
        assert not list(profile.rglob("settings.jsonl"))
        assert not list(profile.rglob("settings.json"))
        assert not list(profile.rglob("hooks.js"))
        run("--import", identifier, error=True)
        run("--here", "--start", name, error=True)
        assert name not in run("--list", "profiles").stdout
        pending = profile / ".pending"
        pending.write_text("invalid")
        run("--relogin", name, answer="yes\n", error=True)
        assert not (profile / "calls").exists()
        pending.write_bytes(b"")
        run("--relogin", name, answer="yes\n")
        assert not pending.exists()
        assert name in run("--list", "profiles").stdout
    assert run("--list", "imports").stdout == ""
    run("--import", ".codex-default/codex-default", error=True)
    for name, path in (
        ("claude-team", ".claude/projects/-dir/one.jsonl"),
        ("claude-default", ".claude/projects/-dir/two.jsonl"),
        ("codex-default", ".codex/sessions/2026/12/31/rollout-2026-12-31.jsonl"),
    ):
        target = accounts / name / path
        assert target.read_bytes() == source.read_bytes()
        assert stat.S_IMODE(target.stat().st_mode) == 0o600
        assert target.stat().st_mtime_ns == modified, target.stat().st_mtime_ns
    assert snapshot() == before


def editor(w):
    """A session that starts inside a session still knows the user's own editor."""
    env, run, calls = w.env, w.run, w.calls
    before = dict(env)
    # A root with a space gets only the name of the editor, and this checkout can have one in its path.
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp).resolve() / "root"
        env["WORKBENCH_ROOT"] = str(base)
        run("--init-root")
        editor = base / "bin/workbench-editor"
        editor.parent.mkdir(mode=0o700)
        shutil.copy(CLI / "helpers/workbench-editor", editor)
        run("--connect", "claude")
        run("--connect", "agy", answer="yes\n")
        for inner, variable in (("claude", "VISUAL"), ("agy", "EDITOR")):
            child = {**before, "VISUAL": "echo own"}
            for tool in ("claude", inner):
                env.clear()
                env.update(child, WORKBENCH_ROOT=str(base))  # as the installed launcher sets it
                run("--here", "--start", f"{tool}-default")
                child = calls(base / f"accounts/{tool}-default")[-1][3]
            assert child[variable] == str(editor), child
            opened = subprocess.run(
                [editor, "COMMIT_EDITMSG"], env={**child, "PATH": child["PATH"] + ":/bin:/usr/bin"},
                capture_output=True, text=True, timeout=30, check=False,
            )
            assert opened.stdout == "own COMMIT_EDITMSG\n", (inner, opened)
    env.clear()
    env.update(before)


if __name__ == "__main__":
    test(linked, imports, editor)
