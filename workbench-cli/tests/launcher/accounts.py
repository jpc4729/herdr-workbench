"""Connect accounts, start tools and sessions with them, and refuse what is not safe, with private homes and fake tools."""

import hashlib
import json
import os
import re
import stat
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from accounts import THREAD, TOOLS, test  # noqa: E402


def main(w):
    root, home, base, tools, notes, env, run, calls = w.root, w.home, w.base, w.tools, w.notes, w.env, w.run, w.calls
    accounts = base / "accounts"
    default = (
        home
        / (
            "Library/Application Support"
            if sys.platform == "darwin"
            else ".local/share"
        )
        / "herdr-workbench"
    )
    assert run("--root").stdout == f"{default}\n"
    env["XDG_DATA_HOME"] = "relative"
    assert run("--root").stdout == f"{default}\n"
    env["XDG_DATA_HOME"] = str(root / "xdg data")
    assert run("--root").stdout == f"{root}/xdg data/herdr-workbench\n"
    env["XDG_DATA_HOME"] = str(home / ".codex/xdg")
    run("--init-root", error=True)
    env["XDG_DATA_HOME"] = str(root / "xdg data")
    alias = root / "alias"
    alias.symlink_to(home)
    for bad in (
        "/",
        str(home),
        str(home / ".."),
        "relative",
        str(alias),
        f"{alias}/root",
        str(home / ".codex"),
        str(home / ".grok/sessions"),
        str(home / ".claude-remote/private"),
        str(home / ".gemini-1"),
        str(home / ".AGY-3"),
    ):
        env["WORKBENCH_ROOT"] = bad
        run("--root", error=True)
        assert re.fullmatch(r"workbench v\d+\.\d+\.\d+ \(commit unknown\)\n", run("--version").stdout)
        run("--init-root", error=True)
        run("--list", "profiles", error=True)
    env["WORKBENCH_ROOT"] = str(base)
    assert run("--root").stdout == f"{base}\n"
    assert run("--list", "imports").stdout == ""
    assert not base.exists() and not (root / "xdg data").exists()
    assert not list(home.iterdir())
    base.mkdir(mode=0o700)
    receipt = base / "bin/.workbench-install"
    receipt.parent.mkdir(mode=0o700)
    assert "empty directory" in run("--init-root", error=True).stderr
    receipt.touch(mode=0o600)
    receipt.write_text("other app\n")
    run("--init-root", error=True)
    receipt.write_text("herdr-workbench v1\n")
    assert run("--root").stdout == f"{base}\n"
    assert not (base / ".workbench-root").exists()
    receipt.unlink()
    receipt.parent.rmdir()
    unrelated = base / "something-important"
    unrelated.write_text("unrelated")
    for args in (("--init-root",), ("--root",), ("--list", "profiles")):
        run(*args, error=True)
        assert list(base.iterdir()) == [unrelated]
    unrelated.unlink()
    assert run("--init-root").stdout == f"{base}\n"
    assert stat.S_IMODE(base.stat().st_mode) == 0o700
    marker = base / ".workbench-root"
    assert stat.S_IMODE(marker.stat().st_mode) == 0o600
    marker.unlink()
    marker.symlink_to(home)
    run("--root", error=True)
    marker.unlink()
    assert run("--init-root").stdout == f"{base}\n"
    base.chmod(0o755)
    run("--list", "accounts", error=True)
    base.chmod(0o700)
    (base / "tmp").symlink_to(home)
    run("--list", "profiles", error=True)
    (base / "tmp").unlink()
    marker.unlink()
    base.rmdir()
    run("--connect", "unknown", error=True)
    run(b"--\xff", error=True)
    run("--list", "accounts", "--start", "codex-default", error=True)
    run("--list", "profiles", "--refresh", error=True)
    assert run("--list", "accounts").stdout == ""
    run("--here", "--start", "claude-default", error=True)
    assert "keyring" in run("--connect", "agy", answer="no\n", error=True).stderr
    assert not accounts.exists()
    for name in ["", "-bad", ".name", "../bad", "A", "a b", "a/b", "a" * 33, "default"]:
        run("--connect", "claude", name, error=True)
    for tool in ("agy", "grok"):
        run("--connect", tool, "work", error=True)
    assert not accounts.exists()
    for tool, (login, status, variable) in TOOLS.items():
        for suffix in ("default", "1"):
            name = f"{tool}-{suffix}"
            profile = accounts / name
            run("--connect", tool, answer="yes\n")
            assert stat.S_IMODE(profile.stat().st_mode) == 0o700
            assert stat.S_IMODE((profile / ".ready").stat().st_mode) == 0o600
            expected = [login, status] if tool != "agy" else [status, login, status]
            assert [row[1] for row in calls(profile)] == expected
            assert stat.S_IMODE(base.stat().st_mode) == 0o700
            assert stat.S_IMODE(accounts.stat().st_mode) == 0o700
            if tool == "codex":
                config = profile / ".codex/config.toml"
                assert 'cli_auth_credentials_store = "file"' in config.read_text()
            run("--here", "--start", name)
            for command, args, cwd, child in calls(profile):
                assert command == tool
                assert cwd == str(profile if args in (login, status) else notes)
                folder = ".gemini" if tool == "agy" else f".{tool}"
                assert child[variable] == str(profile / folder)
                if tool == "agy":
                    assert child["HOME"] == str(profile)
                    assert child["XDG_CONFIG_HOME"] == str(profile / ".config")
                    assert child["XDG_CACHE_HOME"] == str(profile / ".cache")
                    assert child["XDG_DATA_HOME"] == str(profile / ".local/share")
                    assert child["XDG_STATE_HOME"] == str(profile / ".local/state")
                    for key in ("TMPDIR", "TMP", "TEMP", "XDG_RUNTIME_DIR"):
                        assert child[key] == str(profile / "tmp")
                        assert stat.S_IMODE(Path(child[key]).stat().st_mode) == 0o700
                else:
                    # Git, SSH and other tools work as in the user's own terminal.
                    assert child["HOME"] == str(home)
                    if args == [] or args[0].startswith("--"):
                        assert child["XDG_CACHE_HOME"] == env["XDG_CACHE_HOME"]
                        assert child["TMPDIR"] == str(root)
                    assert "XDG_CONFIG_HOME" not in child
                for key in ("SSH_AUTH_SOCK", "GH_TOKEN", "HC_SESSION", "HC_SOCKET"):
                    assert child[key] == env[key]
                assert "inherited" not in child.values()
                assert "WORKBENCH_ROOT" not in child
                assert "WORKBENCH_HERD_CONFIG" not in child
                assert not [key for key in child if key.startswith("WORKBENCH_")]
            assert calls(profile)[-1][1] == (
                ["--ask-for-approval=on-request"] if tool == "codex" else []
            )
            run("--account-helper", name, "herd", "--test-template", "task")
            command, args, _, child = calls(profile)[-1]
            assert command == tool and args == ["--test-template", "task"]
            assert child.get("HERD_WORKER") == ("1" if tool == "claude" else None)
            assert child["HOME"] == str(profile if tool == "agy" else home)
            assert child["WORKBENCH_HERD_CONFIG"] == str(base / "config")
            run("--account-helper", name, "sharpen", "--models")
            command, args, cwd, child = calls(profile)[-1]
            assert command == tool and args == ["--models"]
            assert cwd == str(notes) == child["PWD"]
            assert "inherited" not in child.values()
            assert "HERD_WORKER" not in child and "WORKBENCH_HERD_CONFIG" not in child

    # Worktree preparation asks the same launcher to validate without starting anything.
    check = ("--account-helper", "claude-default", "check-start")
    profile = accounts / "claude-default"
    before = calls(profile)
    receipt.parent.mkdir(mode=0o700, exist_ok=True)
    receipt.touch(mode=0o600)
    receipt.write_text("herdr-workbench v1\n")
    marker = base / ".workbench-root"
    marker.unlink()
    folders = (base / "tmp", profile / "tmp")
    for folder in folders:
        folder.rmdir()
    run(*check)
    assert not marker.exists() and not any(folder.exists() for folder in folders)
    for folder in folders:
        folder.symlink_to(home)
        run(*check, error=True)
        folder.unlink()
    run("--init-root")
    receipt.unlink()
    options = profile / "options.json"
    options.touch(mode=0o600)
    options.write_text("[false]")
    run(*check, error=True)
    options.unlink()
    assert calls(profile) == before

    (base / "config").symlink_to(home)
    run("--account-helper", "claude-default", "herd", "task", error=True)
    (base / "config").unlink()

    # Only login markers written by a successful connection are usable.
    for name in ("agy-1", "grok-1"):
        marker = accounts / name / ".ready"
        original = marker.read_bytes()
        marker.write_text("incomplete")
        assert name not in run("--list", "profiles").stdout, name
        run("--here", "--start", name, error=True)
        marker.write_bytes(original)

    # A shared system login can change even after the provider returns success.
    keyring = root / "keyring"
    keyring.write_text("Signed in as agy-1@example.org (Google OAuth).")
    run("--here", "--start", "agy-default", error=True)
    run("--account-helper", "agy-default", "refresh", error=True)
    run("--account-helper", "agy-default", "sessions", str(notes), error=True)
    run("--account-helper", "agy-default", "status", error=True)
    run("--account-helper", "agy-default", "herd", "task", error=True)
    run("--account-helper", "agy-default", "sharpen", "--models", error=True)
    run("--relogin", "agy-default", answer="no\n", error=True)
    run("--relogin", "agy-default", answer="yes\n", error=True)
    assert (accounts / "agy-default/.ready").read_text() == "agy-default@example.org"
    run("--here", "--start", "agy-1")
    keyring.write_text("Signed in as guest@@example.org (Google OAuth).")
    run("--connect", "agy", answer="yes\n", error=True)
    assert [row[1] for row in calls(accounts / "agy-2")] == [["login", "--status"]]
    # A second identity past the status size limit must not go unnoticed.
    keyring.write_text(
        "Signed in as agy-1@example.org (Google OAuth).\n"
        + "." * 16384
        + "\nSigned in as other@example.org (Google OAuth)."
    )
    run("--here", "--start", "agy-1", error=True)
    keyring.write_text("Signed in")
    run("--here", "--start", "agy-1", error=True)
    run("--connect", "agy", answer="yes\n", error=True)
    assert not (accounts / "agy-3/.ready").exists()
    keyring.unlink()
    for _, _, _, child in calls(accounts / "agy-default"):
        assert child["GEMINI_HOME"] == str(accounts / "agy-default/.gemini")
        assert child["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] == "1"

    with ThreadPoolExecutor(2) as executor:
        list(executor.map(lambda _: run("--connect", "grok"), range(2)))
    for suffix in ("2", "3"):
        assert (accounts / f"grok-{suffix}/.ready").exists()

    for tool, failure in (("codex", "login"), ("claude", "auth status --json")):
        (root / "fail").write_text(f"{tool} {failure}")
        run("--connect", tool, error=True)
        assert not (accounts / f"{tool}-2/.ready").exists()
        run("--here", "--start", f"{tool}-2", error=True)
        run("--relogin", f"{tool}-2", error=True)
    before = {dir: calls(dir) for dir in accounts.iterdir()}
    rows = run("--list", "profiles").stdout.splitlines()
    assert [row.split("\t")[0] for row in rows] == [
        "claude-default",
        "claude-1",
        "codex-default",
        "codex-1",
        "agy-default",
        "agy-1",
        "grok-default",
        "grok-1",
        "grok-2",
        "grok-3",
    ], rows
    listed = [
        line.split("\t") for line in run("--list", "accounts").stdout.splitlines()
    ]
    assert all(len(line) == 14 for line in listed), listed
    assert {line[1] for line in listed} == {row.split("\t")[0] for row in rows}
    for tool, name, _, config, *_ in listed:
        folder = ".gemini" if tool == "agy" else f".{tool}"
        assert config == str(accounts / name / folder)
    assert before == {dir: calls(dir) for dir in accounts.iterdir()}
    # On a case-insensitive volume a differently named home is not a listed ID.
    named = accounts / "grok-3"
    renamed = named.rename(accounts / "Grok-3")
    run("--here", "--start", "grok-3", error=True)
    renamed.rename(named)
    # The user can keep the checkouts in another folder.
    setup = base / "setup.json"
    setup.touch(mode=0o600)
    (root / "code/owner/project/main").mkdir(parents=True)
    setup.write_text(json.dumps({"projects": str(root / "code")}))
    assert run("--list", "repos").stdout == (
        f"owner/project\tproject\t{root}/code/owner/project/main\t0\n"
    )
    for bad in ("{", '{"projects": "code"}'):
        setup.write_text(bad)
        assert "setup.json" in run("--list", "repos", error=True).stderr
    setup.unlink()
    run("--pin", "owner/project")
    assert (base / "pins").read_text().strip() == "owner/project"
    run("--unpin", "owner/project")
    assert not (base / "pins").read_text().strip()

    resume = ("--here", "--session", THREAD, "--account")
    run(*resume, "codex-default", error=True)
    # A stalled agy status check must not block another provider's resume.
    slow = accounts / "agy-default/slow"
    slow.touch()
    unrelated = [accounts / name for name in ("agy-default", "agy-1", "codex-default")]
    before = [calls(profile) for profile in unrelated]
    started = time.monotonic()
    run(*resume, "codex-1")
    assert time.monotonic() - started < 20
    slow.unlink()
    assert calls(accounts / "codex-1")[-1][1] == [
        "--ask-for-approval=on-request",
        "resume",
        THREAD,
    ]
    assert not any("resume" in call[1] for call in calls(accounts / "codex-default"))
    transcript = (
        Path(".claude/projects") / re.sub("[^a-zA-Z0-9]", "-", str(notes)) / "one.jsonl"
    )
    source = accounts / "claude-default" / transcript
    source.parent.mkdir(parents=True)
    source.write_text(
        json.dumps({"cwd": str(notes), "lastPrompt": "First"}, separators=(",", ":"))
        + "\n"
    )
    run("--here", "--session", str(source), "--account", "claude-1")
    # Both resumes must leave all other providers and profiles alone.
    assert [calls(profile) for profile in unrelated] == before
    assert (accounts / "claude-1" / transcript).read_text() == source.read_text()
    assert calls(accounts / "claude-1")[-1][1] == ["--resume", "one"]

    # Pause the first transfer after its conflict check. A second transfer
    # must not overwrite a different history with the same session ID.
    (root / "fail").write_text("")
    for name in ("claude-2", "claude-3"):  # the sign-in that failed goes on first
        run("--connect", "claude")
        assert (accounts / name / ".ready").exists(), name
    other = accounts / "claude-1" / transcript
    other.write_text(source.read_text().replace("First", "Other"))
    cp = tools / "cp"
    cp.unlink()
    cp.write_text(
        "#!/bin/sh\n"
        'case "$*" in *claude-default*)\n'
        '  : > "$TMPDIR/copying"\n'
        "  left=1500\n"
        '  while [ ! -e "$TMPDIR/continue" ] && [ "$left" -gt 0 ]; do\n'
        "    /bin/sleep 0.02; left=$((left - 1))\n"
        "  done;;\n"
        "esac\n"
        'exec /bin/cp "$@"\n'
    )
    cp.chmod(0o755)
    with ThreadPoolExecutor(1) as executor:
        first = executor.submit(
            run, "--here", "--session", str(source), "--account", "claude-3"
        )
        try:
            deadline = time.monotonic() + 30
            while not (base / "tmp/copying").exists():
                assert time.monotonic() < deadline
                time.sleep(0.02)
            run("--here", "--session", str(other), "--account", "claude-3", error=True)
        finally:
            (base / "tmp/continue").touch()
        first.result()
    assert (accounts / "claude-3" / transcript).read_bytes() == source.read_bytes()

    # An unrelated Claude home cannot exhaust the resume search limit.
    project = (accounts / "claude-3" / transcript).parent
    for index in range(30):
        (project / f"other-{index}.jsonl").write_bytes(other.read_bytes())
    run("--here", "--session", str(source), "--account", "claude-default")

    for name in ("default", "codex-01", "../claude-default", "grok-0", "agy-"):
        run("--here", "--start", name, error=True)
    run("--here", "--session", "1234", error=True)
    run("--here", "--start", "claude-default", "--config", str(home), error=True)
    run("--account-helper", "grok-1", "sessions", str(notes), error=True)
    run("--account-helper", "codex-default", "exec", "codex", error=True)
    run("--account-helper", "codex-default", "mcp", error=True)
    run("--account-helper", "grok-1", "app-server", error=True)
    run("--account-helper", "codex-default", "recover", "--bad", error=True)
    run("--account-helper", "codex-default", "export", THREAD, error=True)
    run("--account-helper", "grok-1", "export", "--bad", error=True)
    for action, flag in (("recover", "--resume"), ("export", "export")):
        run("--account-helper", "grok-1", action, THREAD)
        command, args, _, child = calls(accounts / "grok-1")[-1]
        assert command == "grok" and args == [flag, THREAD]
        assert child["GROK_HOME"] == str(accounts / "grok-1/.grok")
        assert "inherited" not in child.values()
    run("--account-helper", "codex-default", "read")

    # A new name reserves exactly one home. A clash cannot run a provider.
    for tool in ("claude", "codex"):
        name = f"{tool}-work_2"
        profile = accounts / name
        run("--connect", tool, "work_2")
        before = calls(profile)
        run("--connect", tool, "work_2", error=True)
        assert calls(profile) == before
        renamed = profile.rename(accounts / f"{tool}-Work_2")
        run("--connect", tool, "work_2", error=True)
        run("--relogin", name, error=True)
        renamed.rename(profile)
        run("--here", "--start", name)
        assert calls(profile)[-1][3][TOOLS[tool][2]] == str(profile / f".{tool}")
        assert name in run("--list", "profiles").stdout
        run("--account-helper", name, "status")
        (profile / "logged-out").touch()
        run("--account-helper", name, "status", error=3)
        if tool == "claude":
            stamp = profile / ".cache/workbench" / name
        else:
            key = hashlib.sha256(os.fsencode(profile / ".codex")).hexdigest()[:16]
            stamp = profile / f".cache/workbench-limits/codex-{key}.attempt"
        stamp.parent.mkdir(parents=True, exist_ok=True)
        stamp.touch()
        run("--relogin", name, error=True)
        assert stamp.exists()
        (profile / "logged-out").unlink()
        # A failed status check cannot leave the replacement login usable.
        assert name not in run("--list", "profiles").stdout
        run("--here", "--start", name, error=True)
        run("--account-helper", name, "herd", "task", error=True)
        run("--relogin", name)
        assert not stamp.exists()
        run("--here", "--start", name)

    for tool in ("codex", "claude"):
        name = f"{tool}-retry"
        profile = accounts / name
        (root / "fail").write_text(" ".join([tool, *TOOLS[tool][1]]))
        failure = run("--connect", tool, "retry", error=True)
        assert not (profile / ".ready").exists()
        before = calls(profile)
        (root / "fail").write_text("")
        run("--connect", tool, "retry", error=True)
        run("--here", "--start", name, error=True)
        assert calls(profile) == before
        run("--relogin", name)
        assert f"--relogin {name}" in failure.stderr
        assert not (profile / ".pending").exists()
        assert (profile / ".ready").exists()
        assert calls(profile)[:2] == before
        # Interruption between recording the identity and clearing the marker.
        (profile / ".pending").touch(mode=0o600)
        run("--relogin", name)
        assert not (profile / ".pending").exists()

    # A retry must not run a second browser login while the first is open.
    locked = accounts / "codex-lock"
    with ThreadPoolExecutor(1) as executor:
        first = executor.submit(run, "--connect", "codex", "lock")
        try:
            deadline = time.monotonic() + 30
            while not (locked / "waiting").exists():
                assert time.monotonic() < deadline
                time.sleep(0.02)
            busy = run("--relogin", locked.name, error=True)
            assert "still open" in busy.stderr
            assert len(calls(locked)) == 1
        finally:
            (locked / "continue").touch()
        first.result()
    run("--relogin", locked.name)
    claude = accounts / "claude-work_2"
    run("--account-helper", claude.name, "refresh")
    _, args, cwd, child = calls(claude)[-1]
    assert args[:2] == ["-p", "/usage"]
    assert "--no-session-persistence" in args and "--strict-mcp-config" in args
    assert cwd == str(claude / ".cache/workbench")
    assert child["CLAUDE_CONFIG_DIR"] == str(claude / ".claude")
    assert "inherited" not in child.values()
    (claude / ".cache/workbench").rmdir()
    (claude / ".cache/workbench").symlink_to(home)
    run("--account-helper", claude.name, "refresh", error=True)
    run("--relogin", claude.name, error=True)

    auth = accounts / "codex-1/.codex/auth.json"
    for protected in (auth, accounts / "grok-default/.grok/auth.json"):
        protected.chmod(0o644)
        run("--here", "--start", protected.parent.parent.name, error=True)
        protected.chmod(0o600)
        name = protected.parent.parent.name
        protected.unlink()
        run("--here", "--start", name, error=True)
        assert name not in run("--list", "profiles").stdout
        assert any(
            row.split("\t")[1:5:3] == [name, "out"]
            for row in run("--list", "accounts").stdout.splitlines()
        )
        run("--relogin", name)
    auth.unlink()
    os.mkfifo(auth)
    run("--here", "--start", "codex-1", error=True)
    auth.unlink()

    # A setting in a named table cannot keep this account out of the keyring.
    config = accounts / "codex-1/.codex/config.toml"
    original = config.read_text()
    config.write_text('cli_auth_credentials_store = "keyring"\n[other]\n' + original)
    run("--here", "--start", "codex-1", error=True)
    run("--account-helper", "codex-1", "sessions", str(notes), error=True)
    run("--account-helper", "codex-1", "status", error=True)
    run("--relogin", "codex-1", error=True)
    assert "codex-1" not in run("--list", "profiles").stdout
    config.write_text(original)

    auth.symlink_to(home / "auth.json")
    run("--here", "--start", "codex-1", error=True)
    (accounts / "claude-1/.ready").unlink()
    (accounts / "claude-1/.ready").symlink_to(accounts / "claude-default/.ready")
    run("--here", "--start", "claude-1", error=True)
    (accounts / "grok-4").symlink_to(home)
    run("--here", "--start", "grok-4", error=True)
    missing = (tools / "grok").rename(tools / "hidden")
    assert "install grok" in run("--connect", "grok", error=True).stderr
    assert "install grok" in run("--here", "--start", "grok-default", error=True).stderr
    missing.rename(tools / "grok")
    accounts.rename(base / "original")
    assert run("--list", "accounts").stdout == ""
    assert run("--list", "accounts", "--refresh").stdout == ""
    accounts.symlink_to(home)
    run("--connect", "claude", error=True)
    assert not list(home.iterdir())


if __name__ == "__main__":
    test(main)
