"""Remove an account: what stops it, what stays, and how a removal that was interrupted goes on."""

import hashlib
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[2] / "support"))
from accounts import THREAD, TOOLS, test
from install import CLI
from wait import until

NODE = shutil.which("node")


def removal(w):
    root, tools, env, run, calls = w.root, w.tools, w.env, w.run, w.calls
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
    command = [CLI / "target/release/workbench", "--remove-account", "claude-work"]
    with subprocess.Popen(
        [*command, "--history", "delete"], env=env, stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE, text=True
    ) as removal:
        until((claude / ".removing").exists, "removal starts", timeout=30)
        started = run("--here", "--start", "claude-work", error=True)
        assert "--remove-account claude-work" in started.stderr
        assert "still open" in run("--relogin", "claude-work", error=True).stderr
        removal.send_signal(signal.SIGINT)
        assert "nothing was removed" in removal.communicate(timeout=30)[1]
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

    # What new sessions got from the account goes with its history, also together with other accounts.
    handoffs = base / "state/workbench/handoffs"
    kept = "c" * 8 + THREAD[8:]
    for key, name in ((THREAD, "codex-work"), ("d" * 8 + THREAD[8:], "claude-work\ncodex-work"), (kept, "claude-work")):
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
    model = (CLI.parent / "herdr-app/mods/accounts/removal.js").as_uri()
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
        until((claude / ".removing").exists, "removal starts", timeout=30)
        with subprocess.Popen(wait) as waiter:
            lock = base / "state/workbench/removals/claude-work.lock"

            def waiting():
                assert waiter.poll() is None and removal.poll() is None
                return subprocess.run(["lsof", "-a", "-p", str(waiter.pid), lock], capture_output=True, check=False).returncode == 0

            until(waiting, "Accounts opens the removal lock")
            assert waiter.poll() is None and removal.poll() is None
            assert removal.wait(30) == 0
            assert waiter.wait(30) == 0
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


def first_login(w):
    """A first sign-in that did not finish keeps its ID, shows in Accounts and can go on."""
    run, calls, accounts = w.run, w.calls, w.base / "accounts"
    w.workspace()
    for tool in ("du", "lsof", "ps"):
        (w.tools / tool).symlink_to(shutil.which(tool))
    for command in (("--here", "--start"), ("--relogin",), ("--remove-account",)):
        for name, connect in (("claude-default", "--connect claude"), ("claude-1", "--connect claude"), ("codex-work", "--connect codex work")):
            lost = run(*command, name, error=True).stderr
            assert lost == f"workbench: there is no account {name}. Connect one with workbench {connect}\n", lost

    def not_ready():
        return [line.split("\t")[:2] for line in run("--list", "not-ready").stdout.splitlines()]

    for tool, (login, status, _) in TOOLS.items():
        name, answer = f"{tool}-default", "yes\n" * 2
        # The login command fails, and then the check after a login that worked.
        for step in (login, status):
            check = tool == "agy" and step == status  # it also runs before the login
            (w.root / "fail").write_text("agy check" if check else " ".join([tool, *step]))
            failed = run("--connect", tool, answer=answer, error=True)
            assert f"retry with workbench --relogin {name}" in failed.stderr, failed
            assert not_ready() == [[name, "pending"]] and name not in run("--list", "profiles").stdout
            started = run("--here", "--start", name, error=True)
            assert f"--relogin {name}" in started.stderr, started
        (w.root / "fail").write_text("")
        if tool == "agy":
            assert (accounts / name / "signed-in").exists()
            keyring = w.root / "keyring"
            keyring.write_text("Signed in as guest@example.org (Google OAuth).")
            shared = run("--connect", tool, answer=answer, error=True)
            assert "Check your system keyring" in shared.stderr, shared
            keyring.unlink()
            (accounts / f".empty-{name}/.gemini").mkdir(parents=True)  # of a check that was killed
        done = run("--connect", tool, answer=answer)
        assert not list(accounts.glob(".empty-*"))
        assert str(accounts / name) in done.stdout, "it says where the settings are"
        assert f"Connected {name}." in done.stdout and not_ready() == [], done
        assert not (accounts / f"{tool}-1").exists()
        run("--here", "--start", name)
        run("--connect", tool, answer=answer)
        assert (accounts / f"{tool}-1/.ready").exists(), "a finished account is not used again"

    # An older Workbench left no mark in the folder.
    old = accounts / "claude-1"
    (old / ".ready").unlink()
    assert not_ready() == [["claude-1", "pending"]]
    run("--relogin", "claude-1")
    # An import has the history of another folder, so only its own sign-in uses it.
    history = w.home / ".claude-2/projects/-dir/one.jsonl"
    history.parent.mkdir(parents=True)
    history.write_text("{}\n")
    run("--import", "claude-2")
    run("--connect", "claude")
    assert not_ready() == [["claude-2", "pending"]] and (accounts / "claude-3/.ready").exists()
    # The login of an account that did not finish goes away with a removal.
    (w.root / "fail").write_text("claude auth status --json")
    run("--connect", "claude", error=True)
    (w.root / "fail").write_text("")
    run("--remove-account", "claude-4", "--history", "keep")
    assert ["auth", "logout"] in [call[1] for call in calls(accounts / "claude-4")]


def never_signed_in(w):
    """Workbench logs Antigravity and Grok out of nothing, so it removes only an account that has nothing to lose."""
    run, accounts, trash = w.run, w.base / "accounts", w.root / "Trash"
    w.workspace()
    trash.mkdir()
    for tool in ("du", "lsof", "ps"):
        (w.tools / tool).symlink_to(shutil.which(tool))

    def fake_trash(text):
        (w.tools / "trash").write_text(f"#!/bin/sh\n{text}\n")
        (w.tools / "trash").chmod(0o755)

    def show(name):
        fields = run("--remove-account", name, "--show").stdout.removesuffix("\n").split("\t")
        return [fields[1], fields[5]]

    def refused(name, *args):
        home = accounts / name
        before = sorted(home.rglob("*"))
        message = run("--remove-account", name, *args, error=True).stderr
        assert sorted(home.rglob("*")) == before, message
        return message

    for tool, folder, login, places in (
        ("agy", ".gemini", "antigravity-cli/antigravity-oauth-token", (
            "antigravity-cli/conversations/one.db", "antigravity-cli/brain/one/log",
            "antigravity-cli/implicit/one.pb", "antigravity-cli/conversation_summaries.db", "antigravity-cli/history.jsonl",
        )),
        ("grok", ".grok", "auth.json", (
            "sessions/%2Fdir/prompt_history.jsonl", "agent-host/sessions/one/session.sqlite",
            "agent-host-daemon/sessions/one/meta.json",
        )),
    ):
        name = f"{tool}-default"
        home, answer = accounts / name, "yes\n" * 2
        (w.root / "fail").write_text(f"{tool} login")
        run("--connect", tool, answer=answer, error=True)
        # What the tools write at any start is no reason to keep the folder.
        (home / folder / "logs/sessions").mkdir(parents=True)
        (home / folder / "logs/unified.jsonl").touch()
        (home / folder / places[0]).parent.mkdir(parents=True)

        (w.tools / "trash").unlink(missing_ok=True)
        assert show(name) == ["pending", ""]
        assert "no trash command" in refused(name, "--history", "delete")
        fake_trash("exit 0")
        assert show(name) == ["pending", "delete"]
        assert "--history delete" in refused(name)
        assert "no history to keep" in refused(name, "--history", "keep")

        # A login can be there when only the check after it failed, and Workbench does not end it.
        for place in (login, *places):
            path = home / folder / place
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch(mode=0o600)
            for args in (["--show"], ["--history", "delete"]):
                message = refused(name, *args)
                assert str(path) in message and str(home) in message, message
            path.unlink()
        # A folder that cannot be read can have a session.
        closed = (home / folder / places[0]).parent
        closed.chmod(0)
        message = refused(name, "--history", "delete")
        closed.chmod(0o700)
        assert f"cannot read {closed}" in message, message
        # A sign-in can end after the first check. This lsof, which runs between the two, ends it.
        lsof, path = w.tools / "lsof", home / folder / login
        lsof.unlink()
        lsof.write_text(f'#!/bin/sh\ntouch "{path}"\nexec "{shutil.which("lsof")}" "$@"\n')
        lsof.chmod(0o755)
        late = run("--remove-account", name, "--history", "delete", error=True).stderr
        assert "nothing was removed" in late and str(path) in late and not (home / ".removing").exists(), late
        path.unlink()
        lsof.unlink()
        lsof.symlink_to(shutil.which("lsof"))

        # A removal that stopped goes on, and no session or sign-in starts before that.
        failed = run("--remove-account", name, "--history", "delete", error=True)
        assert "could not move" in failed.stderr and show(name) == ["removing", "delete"]
        assert f"--remove-account {name}" in run("--relogin", name, answer=answer, error=True).stderr
        fake_trash(f'exec /bin/mv "$1" "{trash}/"')
        done = run("--remove-account", name)
        assert "Nothing was logged out." in done.stdout and "history" not in done.stdout, done
        assert not home.exists() and run("--list", "not-ready").stdout == ""
        assert not any("logout" in call[1] for call in w.calls(trash / name))

        # A finished account stays, also when a later sign-in fails.
        (w.root / "fail").write_text("")
        run("--connect", tool, answer=answer)
        assert (home / ".ready").exists(), "the ID is free again"
        for step in ("", f"{tool} login"):
            (w.root / "fail").write_text(step)
            if step:
                run("--relogin", name, answer=answer, error=True)
            for args in (["--show"], ["--history", "delete"]):
                assert "Workbench can remove only" in refused(name, *args)


if __name__ == "__main__":
    test(removal, first_login, never_signed_in)
