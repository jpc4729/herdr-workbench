"""Exercise the managed workbench CLI with private homes and fake providers."""

import hashlib
import json
import os
import pty
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

VIEW = Path(__file__).resolve().parents[1]
NODE = shutil.which("node")
THREAD = "01234567-89ab-7def-8123-456789abcdef"
TOOLS = {
    "claude": (["auth", "login"], ["auth", "status", "--json"], "CLAUDE_CONFIG_DIR"),
    "codex": (["login"], ["login", "status"], "CODEX_HOME"),
    "agy": (["login"], ["login", "--status"], "GEMINI_HOME"),
    "grok": (["login"], ["whoami", "--format", "json"], "GROK_HOME"),
}


def provider(tool, args):
    # The tool folder is .claude in this folder, unless it is the default one.
    config = os.environ.get(TOOLS[tool][2])
    home = Path(config).parent if config else Path.home()
    with (home / "calls").open("a") as log:
        print(json.dumps([tool, args, os.getcwd(), dict(os.environ)]), file=log)
    if (Path(__file__).parent / "fail").read_text() == " ".join([tool, *args]):
        sys.exit(2)
    if args[-1:] == ["logout"]:
        (home / "logged-out").touch()
        (home / "by-logout").touch()
        (home / f".{tool}/auth.json").unlink(missing_ok=True)
        (home / f".{tool}/.credentials.json").unlink(missing_ok=True)
    if args == ["app-server", "daemon", "stop"]:
        os.kill(int((home / "daemon").read_text()), signal.SIGTERM)
    if args == TOOLS[tool][0]:
        if (home / "by-logout").exists():
            (home / "by-logout").unlink()
            (home / "logged-out").unlink()
        if home.name == "codex-lock" and not (home / "waiting").exists():
            (home / "waiting").touch()
            deadline = time.monotonic() + 6
            while not (home / "continue").exists():
                assert time.monotonic() < deadline
                time.sleep(0.02)
        if tool == "agy":
            (home / "signed-in").touch()
        if tool in ("codex", "grok"):
            auth = home / f".{tool}/auth.json"
            auth.touch(mode=0o600)
            auth.write_text("{}")
    if args == TOOLS[tool][1] and (home / "logged-out").exists():
        print(
            '{"loggedIn":false,"isAuthenticated":false}'
            if tool != "codex"
            else "Not logged in"
        )
        sys.exit(1)
    if tool == "claude" and args == ["auth", "status", "--json"]:
        print('{"loggedIn":true,"email":"claude@example.org"}')
    if tool == "grok" and args == ["whoami", "--format", "json"]:
        print('{"isAuthenticated":true,"userInfo":{"email":"grok@example.org"}}')
    if tool == "agy" and args == ["login", "--status"]:
        if (home / "slow").exists():
            time.sleep(6)
        override = Path(__file__).parent / "keyring"
        if override.exists():
            print(override.read_text(), file=sys.stderr)
        elif not (home / "signed-in").exists():
            print("Not signed in.", file=sys.stderr)
            sys.exit(1)
        else:
            print(f"Signed in as {home.name}@example.org (Google OAuth).")
    if tool == "codex" and args == ["app-server"]:
        for line in sys.stdin:
            request = json.loads(line)
            if request["method"] == "initialized":
                continue
            result = {}
            if request["method"] == "thread/list" and home.name == "codex-1":
                result = {
                    "data": [
                        {
                            "id": THREAD,
                            "cwd": str(Path(__file__).parent / "any folder"),
                            "updatedAt": 1_770_000_000,
                            "name": "Private thread",
                        }
                    ]
                }
            print(json.dumps({"id": request["id"], "result": result}), flush=True)


def waits(env, *args, answer=""):
    """Run a command as the program of a terminal, which closes with it, up to its wait for Enter."""
    master, slave = pty.openpty()
    with subprocess.Popen(
        [VIEW / "target/release/workbench", *args],
        env=env, stdin=slave, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    ) as process:
        try:
            os.close(slave)
            os.write(master, answer.encode())
            shown = ""
            while "Press Enter to close." not in shown:
                line = process.stdout.readline()
                assert line, f"the terminal closed after: {shown}"
                shown += line
            time.sleep(0.2)
            assert process.poll() is None, shown
            os.write(master, b"\n")
            return process.wait(10), shown
        finally:
            process.kill()
            os.close(master)


def linked(root, home, base, env, run):
    """Existing folders of the user work in place, and nothing in them changes."""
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
        for id in folders:
            assert "unchanged" in run("--remove-account", id, "--history", "keep").stdout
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


def test(root):
    home = root / "personal"
    base = root / "private workbench"
    accounts = base / "accounts"
    tools = root / "bin"
    notes = root / "any folder"
    for folder in (home, tools, notes):
        folder.mkdir()
    (root / "fail").touch()
    shutil.copy(__file__, root / "fake.py")
    for tool in TOOLS:
        exe = tools / tool
        exe.write_text(
            f'#!/bin/sh\nexec "{sys.executable}" -I "{root}/fake.py" "${{0##*/}}" "$@"\n'
        )
        exe.chmod(0o755)
    for tool in (
        "awk",
        "bash",
        "cp",
        "jq",
        "mkdir",
        "mktemp",
        "mv",
        "python3",
        "rg",
        "rm",
        "tail",
        "touch",
        "zsh",
    ):
        target = sys.executable if tool == "python3" else shutil.which(tool)
        (tools / tool).symlink_to(target)
    env = {
        "HOME": str(home),
        "PATH": str(tools),
        "TMPDIR": str(root),
        "WORKBENCH_BIN": "spoof",
        "WORKBENCH_HERD_CONFIG": "inherited",
        "HC_SESSION": "private",
        "HC_SOCKET": str(base / "state/herdr-core/private/private.sock"),
        "HC_TERMINAL_SOCKET": str(home / "other.sock"),
        "WORKBENCH_ACCOUNTS": "claude-default",
        "WORKBENCH_TMP": str(home / "overwrite"),
        "CLAUDE_CONFIG_DIR": str(home / ".claude"),
        "CODEX_HOME": str(home / ".codex"),
        "GROK_HOME": str(home / ".grok"),
        "XDG_CACHE_HOME": str(home / ".cache"),
        "CLAUDE_CODE_OAUTH_TOKEN": "inherited",
        "ANTHROPIC_API_KEY": "inherited",
        "OPENAI_API_KEY": "inherited",
        "GOOGLE_APPLICATION_CREDENTIALS": "inherited",
        "XAI_API_KEY": "inherited",
        "OPENAI_BASE_URL": "inherited",
        "CLAUDECODE": "inherited",
        "SSH_AUTH_SOCK": str(root / "agent.sock"),
        "GH_TOKEN": "kept",
    }

    def run(*args, answer="", error=False):
        result = subprocess.run(
            [VIEW / "target/release/workbench", *args],
            cwd=notes,
            env=env,
            input=answer,
            text=True,
            capture_output=True,
            timeout=10,
            check=False,
        )
        assert result.returncode == int(error), result
        return result

    def calls(profile):
        return [
            json.loads(line) for line in (profile / "calls").read_text().splitlines()
        ]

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
    assert time.monotonic() - started < 5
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
    run("--connect", "claude")
    other = accounts / "claude-1" / transcript
    other.write_text(source.read_text().replace("First", "Other"))
    cp = tools / "cp"
    cp.unlink()
    cp.write_text(
        "#!/bin/sh\n"
        'case "$*" in *claude-default*)\n'
        '  : > "$TMPDIR/copying"\n'
        "  left=300\n"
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
            deadline = time.monotonic() + 5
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

    linked(root, home, base, env, run)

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
            deadline = time.monotonic() + 5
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

    accounts.unlink()
    check_imports(home, base, run)
    check_removal(root, tools, env, run, calls)
    check_templates(root, home, env, run, calls)
    check_editor(env, run, calls)


def check_editor(env, run, calls):
    """A session that starts inside a session still knows the user's own editor."""
    before = dict(env)
    # The launcher sets no editor for a root with a space, which this checkout can have in its path.
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp).resolve() / "root"
        env["WORKBENCH_ROOT"] = str(base)
        run("--init-root")
        editor = base / "bin/workbench-editor"
        editor.parent.mkdir(mode=0o700)
        shutil.copy(VIEW / "helpers/workbench-editor", editor)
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
                capture_output=True, text=True, timeout=10, check=False,
            )
            assert opened.stdout == "own COMMIT_EDITMSG\n", (inner, opened)
    env.clear()
    env.update(before)


def check_removal(root, tools, env, run, calls):
    base = root / "removal root"
    accounts = base / "accounts"
    trash = root / "Trash"
    trash.mkdir()
    env["WORKBENCH_ROOT"] = str(base)
    (root / "fail").write_text("")
    for tool in ("du", "lsof", "ps"):
        (tools / tool).symlink_to(shutil.which(tool))

    def fake(name, text):
        (tools / name).write_text(f"#!/bin/sh\n{text}\n")
        (tools / name).chmod(0o755)

    def show(name):
        fields = run("--remove-account", name, "--show").stdout.removesuffix("\n")
        account, *rest = fields.split("\t")
        assert account == name and len(rest) == 6, fields
        return rest

    def not_ready():
        lines = run("--list", "not-ready").stdout.splitlines()
        return [line.split("\t") for line in lines]

    def refused(name, *args):
        result = run("--remove-account", name, *args, error=True)
        assert not (accounts / name / ".removing").exists()
        return result.stderr

    run("--connect", "agy", answer="yes\n")
    for name in ("agy-default", "claude-none", "../removal root", "codex"):
        run("--remove-account", name, "--show", error=True)
        run("--remove-account", name, "--history", "keep", error=True)
    run("--remove-account", "claude-work", "--history", "all", error=True)
    run("--connect", "claude", "work")
    run("--connect", "codex", "work")
    claude, codex = accounts / "claude-work", accounts / "codex-work"
    (claude / ".claude/.credentials.json").touch(mode=0o600)
    (claude / ".claude/.claude.json").write_text(
        '{"oauthAccount":{"emailAddress":"work@example.org"}}'
    )
    session = claude / ".claude/projects/-dir/one.jsonl"
    session.parent.mkdir(parents=True)
    session.write_text("{}\n")
    (session.parent / "one").mkdir()
    (session.parent / "one/agent.jsonl").write_text("{}\n")
    for path in ("sessions/2026/12/31/rollout-a.jsonl", "archived_sessions/rollout-b.jsonl"):
        (codex / ".codex" / path).parent.mkdir(parents=True)
        (codex / ".codex" / path).write_text("{}\n")

    # Without a trash command, only the history can stay.
    assert not_ready() == []
    status, email, sessions, size, answers, users = show("claude-work")
    assert [status, email, sessions, answers, users] == [
        "ready",
        "work@example.org",
        "1",
        "keep",
        "",
    ]
    assert re.fullmatch(r"\d+ KB", size), size
    assert show("codex-work")[2] == "2"
    assert "no trash command" in refused("claude-work", "--history", "delete")
    fake("trash", f'exec /bin/mv "$1" "{trash}/"')
    assert show("claude-work")[4] == "keep,delete"
    # Without a terminal to ask in, the answer must be explicit.
    assert "--history keep" in refused("claude-work")

    # Whatever has the account open stops the removal: a program in its folder,
    # or a Claude Code session, which keeps no file open.
    with subprocess.Popen(["/bin/sleep", "60"], cwd=codex / ".codex") as user:
        try:
            assert show("codex-work")[5] == f"sleep (pid {user.pid})"
            message = refused("codex-work", "--history", "keep")
            assert f"open in sleep (pid {user.pid})" in message, message
        finally:
            user.kill()
    with subprocess.Popen(["claude", "60"], executable="/bin/sleep", cwd="/") as user:
        record = claude / f".claude/sessions/{user.pid}.json"
        record.parent.mkdir()
        try:
            assert show("claude-work")[5] == ""
            record.write_text("{}")
            (record.parent / "99999999.json").write_text("{}")
            assert show("claude-work")[5] == f"claude (pid {user.pid})"
            refused("claude-work", "--history", "delete")
        finally:
            user.kill()
    lsof = (tools / "lsof").rename(tools / "hidden-lsof")
    assert "lsof" in refused("claude-work", "--history", "keep")
    lsof.rename(tools / "lsof")

    # Until the logout starts, an interrupted removal takes its marker back, and
    # a session cannot start while the marker is there.
    command = [VIEW / "target/release/workbench", "--remove-account", "claude-work"]
    with subprocess.Popen(
        [*command, "--history", "delete"], env=env, stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE, text=True
    ) as removal:
        deadline = time.monotonic() + 5
        while not (claude / ".removing").exists():
            assert time.monotonic() < deadline
            time.sleep(0.01)
        started = run("--here", "--start", "claude-work", error=True)
        assert "--remove-account claude-work" in started.stderr
        assert "still open" in run("--relogin", "claude-work", error=True).stderr
        removal.send_signal(signal.SIGINT)
        assert "nothing was removed" in removal.communicate(timeout=10)[1]
    assert removal.returncode == 1 and not (claude / ".removing").exists()
    assert not any("logout" in call[1] for call in calls(claude))
    run("--here", "--start", "claude-work")

    # A failed logout keeps the answer, and only that removal can go on.
    (root / "fail").write_text("claude auth logout")
    failed = run("--remove-account", "claude-work", "--history", "keep", error=True)
    assert "login of claude-work is still there" in failed.stderr
    assert (claude / ".ready").exists()
    assert stat.S_IMODE((claude / ".removing").stat().st_mode) == 0o600
    assert not_ready() == [["claude-work", "removing", "work@example.org", "1"]]
    assert show("claude-work")[4] == "keep"
    assert "claude-work" not in run("--list", "accounts").stdout
    assert "claude-work" not in run("--list", "profiles").stdout
    assert "claude-work" not in run("--recovery-accounts").stdout
    again = run("--connect", "claude", "work", error=True)
    assert "--remove-account claude-work" in again.stderr
    for args in (
        ("--here", "--start", "claude-work"),
        ("--account-helper", "claude-work", "herd", "task"),
        ("--account-helper", "claude-work", "recover", THREAD),
        ("--relogin", "claude-work"),
        ("--remove-account", "claude-work", "--history", "delete"),
    ):
        assert "--remove-account claude-work" in run(*args, error=True).stderr, args

    # The next try finishes it. The email stays after the logout deletes it.
    (root / "fail").write_text("")
    items = root / "items"
    items.write_text("")
    fake(
        "security",
        f"""case $1 in
find-generic-password) /usr/bin/grep -qxF -- "$3" "{items}" || exit 44;;
delete-generic-password) echo "$3" >> "{items}.deleted"
  /usr/bin/grep -vxF -- "$3" "{items}" > "{items}.new"; /bin/mv "{items}.new" "{items}";;
esac""",
    )
    key = hashlib.sha256(os.fsencode(claude / ".claude")).hexdigest()[:8]
    left = f"Claude Code-credentials-{key}-overflow-a"
    items.write_text(f"{left}\nClaude Code-credentials-other\n")
    (claude / ".claude/.claude.json").write_text("{}")
    stamp = claude / ".cache/workbench/claude-work"
    stamp.parent.mkdir(parents=True)
    stamp.touch()
    run("--remove-account", "claude-work")
    assert items.read_text() == "Claude Code-credentials-other\n"
    assert not stamp.exists() and session.exists()
    assert not (claude / ".ready").exists() and not (claude / ".removing").exists()
    assert not_ready() == [["claude-work", "removed", "work@example.org", "1"]]
    assert show("claude-work")[4] == "delete"
    again = run("--remove-account", "claude-work", "--history", "keep")
    assert "already removed" in again.stdout
    started = run("--here", "--start", "claude-work", error=True)
    assert "--relogin claude-work" in started.stderr
    connected = run("--connect", "claude", "work", error=True)
    assert "--relogin claude-work" in connected.stderr

    # A failed reconnect leaves the account out. The next one brings it back.
    (root / "fail").write_text("claude auth login")
    run("--relogin", "claude-work", error=True)
    assert not_ready()[0][:2] == ["claude-work", "pending"]
    run("--here", "--start", "claude-work", error=True)
    (root / "fail").write_text("")
    run("--relogin", "claude-work")
    assert not_ready() == [] and session.exists()
    assert not (claude / ".removed").exists() and not (claude / ".pending").exists()

    # A reconnect that stopped at its end left the login, which a removal takes away.
    (claude / ".removed").touch(mode=0o600)
    logouts = sum("logout" in call[1] for call in calls(claude))
    run("--remove-account", "claude-work", "--history", "keep")
    assert sum("logout" in call[1] for call in calls(claude)) == logouts + 1
    assert not_ready()[0][1] == "removed" and not (claude / ".ready").exists()
    run("--relogin", "claude-work")

    # The options of an account come before the ones that Workbench adds.
    options = claude / "options.json"
    for text in ("{}", '["-v", 1]', '["-v", ""]', '["-v\\n"]', "["):
        options.touch(mode=0o600)
        options.write_text(text)
        assert "options.json" in run("--here", "--start", "claude-work", error=True).stderr
    options.write_text('["--permission-mode", "auto"]')
    options.chmod(0o644)
    run("--here", "--start", "claude-work", error=True)
    options.chmod(0o600)
    run("--account-helper", "claude-work", "recover", THREAD)
    assert calls(claude)[-1][1] == ["--permission-mode", "auto", "--resume", THREAD]
    (codex / "options.json").touch(mode=0o600)
    (codex / "options.json").write_text('["--sandbox", "read-only"]')
    run("--here", "--start", "codex-work")
    assert calls(codex)[-1][1] == ["--sandbox", "read-only"]

    # What new sessions got from the account goes with its history.
    handoffs = base / "state/workbench/handoffs"
    kept = "c" * 8 + THREAD[8:]
    for key, name in ((THREAD, "codex-work"), (kept, "claude-work")):
        (handoffs / key).mkdir(parents=True)
        (handoffs / key / "account").write_text(name)

    # A removal stops the account's own Codex server. A copy of cat stands in for it.
    if sys.platform == "linux":
        server = codex / ".codex/packages/standalone/codex"
        server.parent.mkdir(parents=True)
        shutil.copy(shutil.which("cat"), server)
        os.mkfifo(root / "app-server")
        with subprocess.Popen([server, "app-server", "listen"], cwd=root) as daemon:
            (codex / "daemon").write_text(str(daemon.pid))
            assert show("codex-work")[5] == ""
            # Reap it, as the system does for a real background server.
            with ThreadPoolExecutor(1) as executor:
                ended = executor.submit(daemon.wait, 10)
                run("--remove-account", "codex-work", "--history", "delete")
                ended.result()
    else:
        run("--remove-account", "codex-work", "--history", "delete")
    assert not codex.exists()
    assert [path.name for path in handoffs.iterdir()] == [kept]
    assert (trash / "codex-work/.codex/archived_sessions/rollout-b.jsonl").exists()
    assert not (trash / "codex-work/.codex/auth.json").exists()
    run("--remove-account", "codex-work", "--show", error=True)
    run("--connect", "codex", "work")

    # Accounts, opened again during a removal, waits for its end and does not stop
    # it. The removal also goes on when nobody reads its warnings.
    model = (VIEW.parent / "herdr-app/shared/accounts.js").as_uri()
    script = "const { waitArgv } = await import(process.argv[1]); console.log(JSON.stringify(waitArgv(...process.argv.slice(2))))"
    wait = json.loads(
        subprocess.check_output(
            [NODE, "--input-type=module", "-e", script, model, "claude-work", str(base)]
        )
    )
    stamp.mkdir(parents=True)
    reader, writer = os.pipe()
    os.close(reader)
    with subprocess.Popen(
        [*command, "--history", "keep"],
        env=env, stdin=subprocess.DEVNULL, stdout=writer, stderr=writer,
    ) as removal:
        os.close(writer)
        deadline = time.monotonic() + 5
        while not (claude / ".removing").exists():
            assert time.monotonic() < deadline
            time.sleep(0.01)
        with subprocess.Popen(wait) as waiter:
            time.sleep(0.3)
            assert waiter.poll() is None and removal.poll() is None
            assert removal.wait(20) == 0
            assert waiter.wait(5) == 0
    assert (claude / ".removed").exists() and not (claude / ".removing").exists()
    stamp.rmdir()
    run("--relogin", "claude-work")

    # A trash command that does nothing leaves a removal that can go on.
    fake("trash", "exit 0")
    failed = run("--remove-account", "claude-work", "--history", "delete", error=True)
    assert "could not move" in failed.stderr and session.exists()
    assert not_ready()[0][:2] == ["claude-work", "removing"]
    fake("trash", f'exec /bin/mv "$1" "{trash}/"')
    run("--remove-account", "claude-work")
    assert not claude.exists() and not_ready() == []


def check_imports(home, base, run):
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


def check_templates(root, home, env, run, calls):
    """A new account starts with the settings of the profile, or with none."""
    base = root / "template root"
    accounts = base / "accounts"
    profile = root / "my profile"
    env["WORKBENCH_ROOT"] = str(base)
    (root / "fail").write_text("")
    run("--init-root")
    setup = base / "setup.json"
    setup.touch(mode=0o600)
    setup.write_text(json.dumps({"profile": str(profile)}))
    assert "does not exist" in run("--connect", "claude", error=True).stderr

    # No template, or an empty one, asks nothing and changes nothing.
    (profile / "accounts/codex").mkdir(parents=True)
    (profile / "accounts/codex/.DS_Store").touch()
    for tool in ("claude", "codex"):
        assert "Which settings" not in run("--connect", tool, "plain").stderr
    assert not list((accounts / "claude-plain/.claude").iterdir())
    vanilla = 'cli_auth_credentials_store = "file"\n'
    assert (accounts / "codex-plain/.codex/config.toml").read_text() == vanilla

    dotfiles = root / "dotfiles"
    dotfiles.mkdir()
    settings = {
        "model": "opus",
        "enabledPlugins": {"docs@market": True, "off@market": False, "own@builtin": True},
    }
    (dotfiles / "claude.json").write_text(json.dumps(settings))
    (dotfiles / "codex.toml.in").write_text(
        '# Mine\nmodel = "gpt"\n\n[projects."@HOME@/code"]\ntrust_level = "trusted"\n'
    )
    for name, text in {
        "claude/CLAUDE.md": "Be brief.\n",
        "claude/hooks/check.sh": "#!/bin/sh\n",
        "agy/antigravity-cli/settings.json": '{"model":"neon"}',
        "agy/AGENTS.md": "Be brief.\n",
        "grok/config.toml": "[ui]\n",
    }.items():
        path = profile / "accounts" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    (profile / "accounts/claude/hooks/check.sh").chmod(0o755)
    (profile / "accounts/claude/settings.json").symlink_to("../../../dotfiles/claude.json")
    (profile / "accounts/codex/config.toml").symlink_to(dotfiles / "codex.toml.in")

    def files(folder):
        return {
            str(path.relative_to(folder)): path.read_text()
            for path in folder.rglob("*")
            if path.is_file() and path.name != "auth.json"
        }

    # The account gets private copies, also of a link, and its plugins.
    asked = run("--connect", "claude", "work", answer="\nyes\n1\n")
    assert "CLAUDE.md, hooks/check.sh, settings.json" in asked.stderr, asked
    assert asked.stderr.count("Type 1 or 2") == 3
    work = accounts / "claude-work"
    template = files(profile / "accounts/claude")
    assert files(work / ".claude") == template and len(template) == 3
    for path in (work / ".claude").rglob("*"):
        private = 0o600 if path.is_file() and path.name != "check.sh" else 0o700
        assert not path.is_symlink() and stat.S_IMODE(path.stat().st_mode) == private, path
    login, status, sync, *installs = [row[1] for row in calls(work)]
    assert [login, status] == list(TOOLS["claude"][:2]) and sync[:2] == ["-p", "/usage"]
    # The same limits as the refresh of the usage, but with the settings that name the marketplaces.
    run("--account-helper", "claude-work", "refresh")
    assert sync[:-1] == calls(work)[-1][1][:-1] and sync[-2:] == ["--setting-sources", "user"]
    assert "--strict-mcp-config" in sync and sync[sync.index("--max-turns") + 1] == "1"
    assert installs == [["plugin", "install", "docs@market", "--scope", "user"]]
    child = calls(work)[3][3]
    assert child["CLAUDE_CONFIG_DIR"] == str(work / ".claude")
    assert "inherited" not in child.values()
    run("--here", "--start", "claude-work")
    run("--relogin", "claude-work")
    assert len([row for row in calls(work) if row[1][:1] == ["plugin"]]) == 1

    # Codex keeps its login in a file, and the rest of the text stays as it is.
    run("--connect", "codex", "work", answer="1\n")
    config = (accounts / "codex-work/.codex/config.toml").read_text()
    text = (dotfiles / "codex.toml.in").read_text()
    assert config == vanilla + text.replace("@HOME@", str(home)) != vanilla + text
    run("--here", "--start", "codex-work")
    run("--connect", "agy", answer="yes\n1\n")
    assert files(accounts / "agy-default/.gemini") == files(profile / "accounts/agy")
    run("--connect", "grok", answer="1\n")
    assert files(accounts / "grok-default/.grok") == {"config.toml": "[ui]\n"}

    # The other answer gives the same account as no template.
    for tool in ("claude", "codex"):
        run("--connect", tool, "vanilla", answer="2\n")
        plain, other = (accounts / f"{tool}-{name}/.{tool}" for name in ("plain", "vanilla"))
        assert files(plain) == files(other), tool
    assert len(calls(accounts / "claude-vanilla")) == 2

    # A failed plugin only warns. A failed login keeps the settings for the retry.
    (root / "fail").write_text("claude plugin install docs@market --scope user")
    warned = run("--connect", "claude", "warned", answer="1\n")
    assert "Could not install docs@market" in warned.stderr
    assert warned.stdout.endswith("Connected claude-warned.\n")
    # In a terminal that closes with the program, both stay on screen.
    code, shown = waits(env, "--connect", "claude", "seen", answer="1\n")
    assert code == 0 and "Could not install docs@market" in shown and "Connected claude-seen." in shown, shown
    (root / "fail").write_text("claude auth login")
    run("--connect", "claude", "retry", answer="1\n", error=True)
    code, shown = waits(env, "--relogin", "claude-retry")
    assert code == 1 and "claude login failed" in shown, shown
    (root / "fail").write_text("")
    retried = run("--relogin", "claude-retry")
    assert "Which settings" not in retried.stderr
    assert files(accounts / "claude-retry/.claude") == template
    assert calls(accounts / "claude-retry")[-1][1][0] == "plugin"

    # An import copies the history, and asks as well.
    history = home / ".claude-old/projects/-dir/one.jsonl"
    history.parent.mkdir(parents=True)
    history.write_text("{}\n")
    (home / ".claude-old/settings.json").write_text("untrusted")
    run("--import", "claude-old", answer="1\n")
    copied = files(accounts / "claude-old/.claude")
    assert copied == {**template, "projects/-dir/one.jsonl": "{}\n"}

    # Nothing is left of an account whose template is not usable, or with no answer.
    before = sorted(accounts.iterdir())
    folder = profile / "accounts/claude"
    (home / ".claude-old").rename(home / ".claude-other")
    for args in (("--connect", "claude", "bad"), ("--import", "claude-other")):
        assert "cancelled, and no account was made" in run(*args, error=True).stderr
    (root / "auth.json").write_text("private")
    for name, target, reason in (
        ("notes.json", root / "auth.json", "is a login"),
        ("history", home, "link to a file"),
        ("gone", root / "missing", "cannot read"),
    ):
        (folder / name).symlink_to(target)
        failed = run("--connect", "claude", "bad", answer="1\n", error=True)
        assert reason in failed.stderr and "Which settings" not in failed.stderr, failed
        (folder / name).unlink()
    for tool, name in (
        ("claude", ".Credentials.json"),
        ("grok", "mcp_credentials.json"),
        ("grok", "auth-xai-subscription-token.json"),
        ("agy", "antigravity-cli/mcp_oauth_tokens.json"),
    ):
        login = profile / "accounts" / tool / name
        login.write_text("private")
        failed = run("--connect", tool, answer="yes\n1\n", error=True)
        assert "is a login" in failed.stderr, failed
        login.unlink()
    for name, text in (
        (".claude.json", '{"oauthAccount":{"emailAddress":"mine@example.org"}}'),
        (".claude.json", '{"primaryApiKey":"private"}'),
        (".Claude.json", '{"primaryApiKey":"private"}'),
        (".claude.json", "{"),
    ):
        (root / name).write_text(text)
        for link in (folder / name, folder / "state.json"):
            link.symlink_to(root / name)
            failed = run("--connect", "claude", "bad", answer="1\n", error=True)
            assert "no oauthAccount" in failed.stderr and "private" not in failed.stderr, failed
            link.unlink()
    # A login in the settings would win over the login of the account.
    (dotfiles / "kept.json").write_text((dotfiles / "claude.json").read_text())
    for text, reason in (
        *(('{"env":{"%s":"private"}}' % name, f"sets {name} in env")
          for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN")),
        ('\ufeff{"env":{"ANTHROPIC_API_KEY":"private"}}', "sets ANTHROPIC_API_KEY in env"),
        ('{"env":{"ANTHROPIC_API_KEY":"private"', "is not valid JSON"),
    ):
        (dotfiles / "claude.json").write_text(text)
        failed = run("--connect", "claude", "bad", answer="1\n", error=True)
        assert reason in failed.stderr and "private" not in failed.stderr, failed
        assert "Which settings" not in failed.stderr, failed
    code, shown = waits(env, "--connect", "claude", "bad")
    assert code == 1 and "is not valid JSON" in shown, shown
    (dotfiles / "kept.json").rename(dotfiles / "claude.json")
    # Another command can take the name while the question is open.
    waiting = subprocess.Popen(
        [VIEW / "target/release/workbench", "--connect", "claude", "bad"],
        env=env, text=True, stdin=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    assert "Which settings" in waiting.stderr.readline()
    (accounts / "claude-bad").mkdir(mode=0o700)
    (accounts / "claude-bad/kept").touch()
    _, late = waiting.communicate("1\n", timeout=10)
    assert waiting.returncode == 1 and "claude-bad already exists" in late, late
    (accounts / "claude-bad/kept").unlink()
    (accounts / "claude-bad").rmdir()
    # A name that is in use needs no answer.
    assert "Which settings" not in run("--connect", "claude", "work", error=True).stderr
    shutil.rmtree(folder)
    folder.symlink_to(home)
    assert "not a link" in run("--connect", "claude", "bad", error=True).stderr
    for text, reason in (
        ('token = "secret', "not valid TOML"),
        ('cli_auth_credentials_store = "keyring"', 'to "file"'),
    ):
        (dotfiles / "codex.toml.in").write_text(text)
        failed = run("--connect", "codex", "bad", answer="1\n", error=True)
        assert reason in failed.stderr and "secret" not in failed.stderr, failed
    # On a disk that ignores case, this name stops the copy halfway.
    link = profile / "accounts/codex/config.toml"
    link.unlink()
    (link.parent / "Config.toml").write_text("")
    if link.exists():
        run("--connect", "codex", "bad", answer="1\n", error=True)
    (link.parent / "Config.toml").unlink()
    assert sorted(accounts.iterdir()) == before

    # A byte order mark is valid only at the start of a file.
    link.write_text('\ufeffmodel = "gpt"\n')
    run("--connect", "codex", "bad", answer="1\n")
    marked = accounts / "codex-bad/.codex/config.toml"
    assert marked.read_text() == vanilla + 'model = "gpt"\n'


if __name__ == "__main__":
    if sys.argv[1:]:
        provider(sys.argv[1], sys.argv[2:])
    else:
        with tempfile.TemporaryDirectory(dir=VIEW / "target") as tmp:
            test(Path(tmp).resolve())
