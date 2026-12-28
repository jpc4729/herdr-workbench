"""Exercise Herdr recovery with isolated terminal, process and session data."""

import json
import os
import select
import shutil
import sqlite3
import subprocess as sp
import sys
import tempfile
from contextlib import closing
from pathlib import Path
from uuid import UUID

CLI = Path(__file__).resolve().parents[1]
BOOT, OTHER_BOOT, CLAUDE, CODEX, CHILD, AGY = (str(UUID(int=n)) for n in range(1, 7))


def put(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def main(home):
    folder = home / "repo $(touch oops)"
    folder.mkdir()
    root = home / "Private Workbench"
    script = root / "bin/workbench-recovery.py"
    script.parent.mkdir(parents=True)
    shutil.copyfile(CLI / "helpers" / script.name, script)
    shutil.copyfile(CLI / "helpers/workbench-agy.py", script.with_name("workbench-agy.py"))
    script.with_name("workbench-core").symlink_to(CLI / "target/release/workbench")
    (root / ".workbench-root").touch()
    accounts = root / "accounts"

    def account(name):
        tool = name.partition("-")[0]
        config = accounts / name / (".gemini" if tool == "agy" else "." + tool)
        config.mkdir(parents=True)
        put(config.parent / ".ready", "agy@example.com" if tool == "agy" else "")
        if tool == "codex":
            put(config / "auth.json", "{}")
            put(config / "config.toml", 'cli_auth_credentials_store = "file"\n')
        return config

    profile = account("claude-work")
    other = account("claude-default")
    codex = account("codex-regular")
    primary = account("codex-default")
    agy = account("agy-1") / "antigravity-cli"
    state = root / "state"
    records = state / "workbench/recovery"
    env = dict(HOME=str(home), PATH=f".:{home}:/bin:/usr/bin", XDG_STATE_HOME="/unrelated",
               HC_TERMINAL_ID="t1", HC_SCOPE="test", BOOT=BOOT, CODEX_HOME="/wrong", CLAUDE_CONFIG_DIR="/wrong")

    def fake(name, script):
        put(home / name, "#!/bin/sh\nset -eu\n" + script).chmod(0o700)

    fake("sysctl", 'test "$*" = "-n kern.bootsessionuuid"\necho "$BOOT"')
    fake("hc", """
test "$1" = get && test "$3" = --json
if test -n "${COUNT-}"; then echo "$2" >> "$HOME/calls"; fi
if test "$2" = tgone; then echo '{"error":{"kind":"not_found"}}' >&2; exit 3; fi
cat "$HOME/$2"
if test -e "$HOME/next"; then mv "$HOME/next" "$HOME/$2"; fi
""")
    fake("lsof", """
if test -n "${PAUSE-}"; then
    echo ready > "$HOME/ready"
    read -r release < "$HOME/release"
fi
if test -n "${LSOF_STDERR-}"; then echo PRIVATE >&2; fi
if test -n "${LSOF_STDOUT-}"; then echo PRIVATE; fi
if test -n "${LSOF_EXIT-}"; then exit "$LSOF_EXIT"; fi
if test "$3" = -p; then cat "$HOME/files-$4"; exit; fi
if test -n "${BUSY-}"; then echo 42; exit; fi
exit 1
""")
    for tool in ("claude", "codex", "agy"):
        fake(tool, """
if test "$*" = 'login --status'; then
    echo 'Signed in as agy@example.com (Google OAuth).'
    exit 0
fi
test -z "${WORKBENCH_ROOT-}" || exit 1
test "$PATH" = "${0%/*}:/bin:/usr/bin" || exit 1
printf '%s\\n' "${0##*/}" "$PWD" "${CLAUDE_CONFIG_DIR-}" "${CODEX_HOME-}" "${GEMINI_HOME-}" "$@" >> "${0%/*}/log"
if test -e "${0%/*}/exit"; then exit 3; fi
""")

    def terminal(address, name="zsh", pid=0, root=None, **fields):
        root = root or os.getpid()
        current = dict(address=address, state="live", keep=True, pid=root, created_ms=123,
                       labels={"herdr.space": "s1", "herdr.tab": "tab1"},
                       foreground=dict(name=name, pid=pid or root, cwd=str(folder), argv=[name, "PRIVATE"]))
        put(home / address, json.dumps(current | fields))

    def run(*args, fail=False, stdin=sp.DEVNULL, identities=(), guard=False, **settings):
        command = [sys.executable, "-I"]
        if guard:
            command.extend(["-c", """
import os, runpy, sys
directory = os.path.join(os.environ["HOME"], "Private Workbench/state/workbench/recovery")
def guard(event, args):
    if event == "os.scandir" and args[0] == directory:
        raise AssertionError("scanned all recovery records")
    if event == "open" and args[0] == directory + "/t5.json":
        raise AssertionError("read an unrelated recovery record")
sys.addaudithook(guard)
sys.argv.pop(0)
runpy.run_path(sys.argv[0], run_name="__main__")
"""])
        result = sp.run([*command, script, *args], env=env | settings,
                        stdin=stdin, capture_output=True, text=True, timeout=5)
        assert bool(result.returncode) == fail, (args, result)
        assert "Traceback" not in result.stderr and "PRIVATE" not in result.stderr
        if "--report" in args:
            return json.loads(result.stdout)
        assert [json.loads(line) for line in result.stdout.splitlines()] == list(identities), (args, result)
        return result.stderr

    def rollout(key, source="cli", owner=codex):
        start = dict(type="session_meta", payload=dict(id=key, source=source, cwd=str(folder)))
        return put(owner / f"sessions/2026/01/02/rollout-2026-01-02T00-00-00-{key}.jsonl",
                   json.dumps(start) + "\nPRIVATE\n")

    session = put(profile / "sessions/111111.json",
                  json.dumps(dict(pid=111111, sessionId=CLAUDE, cwd=str(folder), kind="interactive")))
    transcript = put(profile / f"projects/repo/{CLAUDE}.jsonl", "PRIVATE\n")
    main_thread = rollout(CODEX)
    subagent = rollout(CHILD, {"subagent": {}})
    opened = put(home / "files-222222", f"n{subagent}\nn{main_thread}\nn{main_thread}\n")
    db = put(agy / f"conversations/{AGY}.db", "")
    presence = put(agy / f"presence/{AGY}.lock", "")
    put(home / "files-333333", f"n{presence}\n")
    with closing(sqlite3.connect(agy / "conversation_summaries.db")) as index:
        index.execute("CREATE TABLE conversation_summaries "
                      "(conversation_id, workspace_uris, nesting_depth, parent_conversation_id)")
        index.execute("INSERT INTO conversation_summaries VALUES (?, ?, 0, '')",
                      (AGY, json.dumps([folder.as_uri(), (root / "setup/agy").as_uri()])))
        index.commit()

    terminal("t1", "claude", 111111)
    terminal("t2", "codex", 222222, root=12345)
    terminal("t3", "agy", 333333, root=12345)
    identities = [
        dict(terminal="t2", tool="codex", id=CODEX, profile="codex-regular", folder=str(folder), pid=222222),
        dict(terminal="t3", tool="agy", id=AGY, profile="agy-1", folder=str(folder), pid=333333),
    ]
    run("snapshot", "t1:claude", "t2:codex", "t3:agy", identities=identities)
    one, two, three = (records / f"t{n}.json" for n in (1, 2, 3))
    for path, key in [(one, CLAUDE), (two, CODEX), (three, AGY)]:
        assert key in path.read_text() and "PRIVATE" not in path.read_text()
        assert path.stat().st_mode & 0o777 == 0o600
    assert records.stat().st_mode & 0o777 == 0o700
    assert CHILD not in two.read_text()
    log = home / "log"

    # Every poll needs verified live identities, even if the file is unchanged.
    run("snapshot", "t2:codex", "t3:agy", identities=identities)
    run("snapshot", "t2:agy", "t3:codex")
    run("snapshot", "t2:codex", "tmissing:codex", fail=True)
    terminal("t2", "codex", 222223, root=12345)
    (home / "t2").rename(home / "next")
    terminal("t2", "codex", 222222, root=12345)
    run("snapshot", "t2:codex")
    terminal("t2", "codex", 222222, root=12345)

    report = run("snapshot", "--report", "t1:claude", "tmissing:none", "t2:codex", "t3:agy", fail=True)
    verified = {row["terminal"]: row | {"created_ms": 123} for row in identities}
    verified["t1"] = dict(terminal="t1", tool="claude", id=CLAUDE, profile="claude-work",
                          folder=str(folder), pid=111111, created_ms=123)
    assert report == {"failed": ["tmissing"], "verified": verified}, report

    # Codex can exit between hc get and lsof. Core may still report the
    # old process, show the shell again, or have closed the terminal.
    saved = two.read_bytes()
    with sp.Popen(["true"]) as child:
        terminal("t2", "codex", child.pid)
    run("snapshot", "t2:codex", LSOF_EXIT="1")
    assert "recovery records" in run("snapshot", "t2:codex", LSOF_EXIT="2", fail=True)
    run("snapshot", "t2:codex", LSOF_EXIT="1", LSOF_STDERR="1", fail=True)
    run("snapshot", "t2:codex", LSOF_EXIT="1", LSOF_STDOUT="1", fail=True)

    # Use a live PID to check that only a confirmed change stops the warning.
    def recheck(warn, **change):
        terminal("t2", root=os.getppid(), **change)
        (home / "t2").rename(home / "next")
        terminal("t2", "codex", os.getpid(), root=os.getppid())
        run("snapshot", "t2:codex", LSOF_EXIT="1", fail=warn)
        assert two.read_bytes() == saved

    recheck(warn=False)  # back at the root shell
    recheck(warn=False, state="finished", reason="exited")
    recheck(warn=True, name="codex", pid=os.getpid())
    recheck(warn=True, foreground=None)
    recheck(warn=True, keep=False)

    terminal("t2", "codex", 222222, root=12345)

    # A disconnect, a delayed "gone" while an agent lives, and a new root
    # before its first prompt must all preserve the same record.
    saved = two.read_bytes()
    gone = put(records / "tgone.json", two.read_text().replace('"t2"', '"tgone"'))
    run("snapshot", "tgone:none", "t2:none")
    assert not gone.exists()
    (home / "t2").unlink()
    assert "recovery records" in run("snapshot", "t2:none", fail=True)
    terminal("t2")
    run("snapshot", "t2:none")
    run("clear", HC_TERMINAL_ID="t2")
    assert two.read_bytes() == saved
    terminal("t1")
    run("restore")
    assert not log.exists()
    terminal("t1", root=54321)
    run("restore")
    assert not log.exists()

    # Native resume and queued shell input both supersede the prior boot.
    terminal("t1")
    original = one.read_bytes()
    run("retire", BOOT=OTHER_BOOT)
    assert not one.exists()
    one.write_bytes(original)
    master, slave = os.openpty()
    with os.fdopen(slave, "r+b", buffering=0) as tty, os.fdopen(master, "r+b", buffering=0) as pane:
        pane.write(b"pending data")
        run("restore", BOOT=OTHER_BOOT, stdin=tty)
        assert not log.exists() and not one.exists()
        pane.write(b"\n")
        # Linux may deliver the partial line and the newline separately
        # when canonical mode is restored.
        received = b""
        while not received.endswith(b"\n"):
            assert select.select([tty], [], [], 1)[0], received
            chunk = tty.read(64)
            assert chunk, received
            received += chunk
        assert received == b"pending data\n", received
    one.write_bytes(original)

    # Same PID on another boot, with a stale Claude process file.
    put(other / "sessions/2147483646.json", "{")
    put(other / "sessions/1.json", json.dumps({"sessionId": CHILD}))
    terminal("t1")
    (home / "t1").rename(home / "next")
    terminal("t1", foreground=None)
    startup = json.loads((home / "t1").read_text())
    del startup["foreground"]
    put(home / "t1", json.dumps(startup))
    env["BOOT"] = OTHER_BOOT
    run("restore")
    assert log.read_text().splitlines() == ["claude", str(folder), str(profile), "", "", "--resume", CLAUDE]
    run("restore")
    assert len(log.read_text().splitlines()) == 7
    (home / "t1").rename(home / "next")
    terminal("t1", "claude", 111111)
    run("clear")
    assert not one.exists()
    env["BOOT"] = BOOT
    env["HC_TERMINAL_ID"] = "t2"
    log.unlink()
    two.write_text(json.dumps(json.loads(saved) | {"boot": None, "pid": -1}))
    assert run("restore", fail=True)
    two.write_text(json.dumps(json.loads(saved) | {"file": str(accounts)}))
    assert run("restore", fail=True)
    two.write_bytes(saved)
    # Only this terminal and generation may claim the session.
    for fields in [dict(parent="t3"), dict(keep=False), dict(machine="other"), dict(created_ms=999), dict(labels={}),
                   dict(state="finished"), dict(name="codex", pid=222222)]:
        terminal("t2", **fields)
        run("restore")
    terminal("t2")
    run("restore", HC_TERMINAL_SOCKET="/other/socket")
    assert not log.exists() and two.read_bytes() == saved
    config = codex / "config.toml"
    original = config.read_bytes()
    config.unlink()
    config.symlink_to(main_thread)
    assert run("restore", fail=True)
    config.unlink()
    config.write_bytes(original)
    assert run("retry", fail=True, BUSY="1")
    folder.rmdir()
    assert run("retry", fail=True)
    folder.mkdir()
    assert not log.exists()
    (home / "exit").touch()
    run("retry", fail=True)
    (home / "exit").unlink()
    (home / "t2").rename(home / "after")
    terminal("t2", "codex", 222222)
    opened.write_text("")
    run("snapshot", "t2:codex")
    assert two.exists()
    (home / "after").rename(home / "next")
    run("failed")
    run("clear")
    run("snapshot", "t2:none")
    run("restore")
    expected = ["codex", str(folder), "", str(codex), "", "--no-daemon", "--ask-for-approval=on-request", "resume", CODEX]
    assert log.read_text().splitlines() == expected
    run("retry")
    assert log.read_text().splitlines() == expected * 2
    run("clear")
    assert not two.exists()

    # A primary session must not resume with another account's login or config.
    external = rollout(CODEX, owner=home / ".codex")
    opened.write_text(f"n{external}\n")
    terminal("t2", "codex", 222222, root=12345)
    run("snapshot", "t2:codex")
    assert not two.exists()
    primary_file = rollout(CODEX, owner=primary)
    opened.write_text(f"n{primary_file}\n")
    terminal("t2", "codex", 222222, root=12345)
    run("snapshot", "t2:codex", identities=[identities[0] | {"profile": "codex-default"}])
    terminal("t2")
    log.unlink()
    shared = codex / "auth.json"
    auth = primary / "auth.json"
    auth.unlink()
    auth.symlink_to(shared)
    run("restore", fail=True)
    auth.unlink()
    os.link(shared, auth)
    run("retry", fail=True)
    assert not log.exists()
    auth.unlink()
    put(auth, "{}")
    pending = put(primary.parent / ".pending", "")
    run("retry", fail=True)
    pending.unlink()
    run("retry")
    assert log.read_text().splitlines() == ["codex", str(folder), "", str(primary), "", "--no-daemon", "--ask-for-approval=on-request", "resume", CODEX]
    run("clear")

    # Same ID in two verified homes. Two shells also race for the reserve copy.
    for address, file in (("t2", primary_file), ("t6", main_thread), ("t7", main_thread)):
        terminal(address, "codex", 222222, root=12345)
        opened.write_text(f"n{file}\n")
        owner = "codex-default" if file == primary_file else "codex-regular"
        run("snapshot", f"{address}:codex", identities=[identities[0] | {"terminal": address, "profile": owner}])
        terminal(address)
    log.unlink()
    run("restore")
    run("clear")
    with sp.Popen([sys.executable, "-I", script, "restore"], stdin=sp.DEVNULL,
                  env=env | {"HC_TERMINAL_ID": "t6"}) as other_shell:
        run("restore", HC_TERMINAL_ID="t7")
        assert other_shell.wait(timeout=5) == 0
    assert log.read_text().splitlines() == expected[:3] + [str(primary)] + expected[4:] + expected
    for address in ("t6", "t7"):
        run("clear", HC_TERMINAL_ID=address)

    # Two records for one lost conversation must start just one process.
    terminal("t3")
    terminal("t4")
    broken = put(records / "t5.json", "{")
    put(records / "t4.json", three.read_text().replace('"t3"', '"t4"')).chmod(0o600)
    log.unlink()
    # An unrelated stalled snapshot cannot hold up a restore. A restore must
    # not even enumerate the other recovery records to suppress duplicates.
    terminal("t2", "codex", 222222)
    for fifo in ("ready", "release"):
        os.mkfifo(home / fifo)
    with (
        (home / "ready").open("r+b", buffering=0) as ready,
        (home / "release").open("r+b", buffering=0) as release,
        sp.Popen(
            [sys.executable, "-I", script, "snapshot", "t2:codex"],
            stdin=sp.DEVNULL,
            env=env | {"PAUSE": "1"},
        ) as stalled,
    ):
        assert select.select([ready], [], [], 3)[0]
        try:
            run("restore", HC_TERMINAL_ID="t3", guard=True)
        finally:
            release.write(b"go\n")
        assert stalled.wait(timeout=5) == 0
    terminal("t2")
    run("clear")
    run("clear", HC_TERMINAL_ID="t3")
    run("restore", HC_TERMINAL_ID="t4")
    assert log.read_text().splitlines() == ["agy", str(folder), "", "", str(agy.parent), "--conversation", AGY]
    assert not three.exists()
    broken.unlink()

    # No guess for another profile, ambiguous main threads, foreign folders,
    # incomplete or oversized metadata, or a process gone during discovery.
    terminal("t1", "claude", 111111)
    duplicate = put(other / "sessions/111111.json", session.read_text())
    terminal("t2", "codex", 222222)
    opened.write_text(f"n{main_thread}\nn{primary_file}\n")
    assert run("snapshot", "--report", "t2:codex") == {"failed": [], "verified": {}}
    opened.write_text(f"n{main_thread}\nn{rollout(CHILD, owner=primary)}\n")
    terminal("t3", "agy", 333333)
    put(home / "files-333333", f"n{db}\n")
    with closing(sqlite3.connect(agy / "conversation_summaries.db")) as index:
        index.execute("UPDATE conversation_summaries SET nesting_depth=1")
        index.commit()
    run("snapshot", "t1:claude", "t2:codex", "t3:agy", "../t5:claude")
    assert not list(records.glob("*.json"))
    duplicate.unlink()
    opened.write_text(f"n{main_thread}\n")
    row = main_thread.read_text()
    for invalid in ("{", " " * (2**20) + row, row.replace(str(folder), "/elsewhere")):
        main_thread.write_text(invalid)
        run("snapshot", "t2:codex")
        assert not two.exists()
    terminal("next")
    run("snapshot", "t1:claude")
    assert not one.exists()
    # A status change during capture leaves the identity valid. Starting a
    # session without a transcript must retire the prior ID, even on /clear.
    terminal("t1", "claude", 111111, status_ms=777)
    (home / "t1").rename(home / "next")
    terminal("t1", "claude", 111111, status_ms=111)
    run("snapshot", "t1:claude")
    assert one.exists()
    old = session.read_text()
    session.write_text(old.replace(CLAUDE, CHILD))
    run("snapshot", "t1:claude")
    assert not one.exists()
    session.write_text(old)
    for command in ("snapshot", "clear"):
        terminal("t1", "claude", 111111)
        run("snapshot", "t1:claude")
        assert one.exists()
        terminal("t1")
        if command == "clear":
            run("clear", HC_TERMINAL_ID="t1")
        else:
            run("snapshot", "t1:none")
        assert not one.exists()
    assert transcript.read_text() == "PRIVATE\n"

    # A removed account loses its records, and the others stay. A record that
    # cannot be read does not keep the others, and the failure shows.
    accounts = home / "Private Workbench/accounts"
    owners = {"t91": "claude-work", "t92": "codex-team", "t93": "claude-default", "t94": "claude-work-2"}
    for address, owner in owners.items():
        put(records / f"{address}.json", json.dumps({"file": str(accounts / owner / ".claude/projects/repo/a.jsonl")}))
    for address in ("t90", "t95"):
        put(records / f"{address}.json", "{")
    run("forget", "claude-work", fail=True)
    assert [address for address in owners if not (records / f"{address}.json").exists()] == ["t91"]
    for address in ("t90", "t92", "t93", "t94", "t95"):
        (records / f"{address}.json").unlink()


def prompts(home):
    helpers = home / "workbench root/bin"
    helpers.mkdir(parents=True)
    shutil.copyfile(CLI / "helpers/workbench-shell.zsh", helpers / "workbench-shell.zsh")
    (home / ".zshrc").write_text("""
unsetopt zle prompt_cr prompt_sp
export ROOT_SHELL=$$
export PATH="$HOME/workbench root/bin:$PATH"
herdr() { return 1 }
source "$HOME/workbench root/bin/workbench-shell.zsh"
PS1='ready> '
""")
    python = helpers / "python3"
    python.write_text("""#!/bin/sh
set -eu
[ -t 0 ] && [ -t 1 ] && [ -t 2 ] && [ "$PPID" = "$ROOT_SHELL" ] || exit 1
[ "$#" -eq 3 ] && [ "$1" = -I ] && [ "$2" = "$HOME/workbench root/bin/workbench-recovery.py" ] || exit 1
echo "$3" >> "$HOME/calls"
if [ "$3" = restore ] && [ -n "${FAIL-}" ]; then
    echo "agent failed" >&2
    exit 42
fi
""")
    python.chmod(0o755)
    cli = helpers / "workbench"
    cli.write_text("""#!/bin/sh
set -eu
case ${1-} in
    --desktop|--login-plist)
        echo "$1${WORKBENCH_CD_FILE+ set}" >> "$HOME/calls"
        for tmp in "$HOME/workbench root"/.workbench-cd.*; do
            if [ -d "$tmp" ]; then echo "unexpected picker folder" >> "$HOME/calls"; fi
        done
        exit 0
        ;;
esac
printf '%s' "$HOME/workbench root" > "$WORKBENCH_CD_FILE"
""")
    cli.chmod(0o755)
    calls = home / "calls"

    def run(*commands, saved=True, native=False, queued=False, **env):
        calls.write_text("")
        record = helpers.parent / "state/workbench/recovery/t1.json"
        record.parent.mkdir(parents=True, exist_ok=True)
        record.unlink(missing_ok=True)
        if saved:
            record.touch()
        args = ["zsh", "-i"]
        if native:
            args += ["-lc", '__resume() { print native >> "$HOME/calls"; }; __resume; exec zsh -i']
        master, slave = os.openpty()
        # Close the master first. Otherwise macOS waits for unread terminal output.
        with os.fdopen(slave, "r+b", buffering=0) as tty, os.fdopen(master, "r+b", buffering=0) as pane:
            if queued:
                pane.write(b'print queued >> "$HOME/calls"\n')
            settings = {"HOME": str(home), "PATH": os.environ["PATH"], "HC_SCOPE": "one", "HC_TERMINAL_ID": "t1", **env,
                        "skip_global_compinit": "1"}  # The global zshrc of Ubuntu can ask a question.
            with sp.Popen(args, stdin=tty, stdout=tty, stderr=tty, env=settings, cwd=home, start_new_session=True) as shell:
                output = b""
                try:
                    for command in (*commands, "exit 0"):
                        chunk = b""
                        while b"ready> " not in chunk:
                            assert select.select([pane], [], [], 5)[0], (args, output, chunk)
                            chunk += pane.read(4096)
                        output += chunk
                        pane.write(command.encode() + b"\n")
                    assert shell.wait(timeout=5) == 0
                finally:
                    if shell.poll() is None:
                        shell.kill()
        return calls.read_text().splitlines(), output

    attempts, output = run("true")
    assert attempts == ["restore", "clear", "clear"], (attempts, output)
    assert run(XDG_STATE_HOME=str(home / "custom state"))[0] == ["restore", "clear"]
    attempts, output = run("workbench-recover", FAIL="1")
    assert attempts[0:3] == ["restore", "failed", "retry"] and "clear" in attempts[3:], attempts
    assert b"agent failed" in output and b"workbench-recover" in output.split(b"ready> ")[0], output
    assert run(native=True)[0] == ["native", "retire"]
    calls_with_input, _ = run(queued=True)
    assert calls_with_input[:2] == ["retire", "queued"] and "restore" not in calls_with_input
    assert run(saved=False)[0] == []
    assert run('workbench; pwd >> "$HOME/calls"', saved=False)[0] == [str(helpers.parent)]
    assert not list(helpers.parent.glob(".workbench-cd.*"))
    attempts, _ = run(
        "workbench --desktop", "workbench --login-plist",
        saved=False, WORKBENCH_CD_FILE="inherited",
    )
    assert attempts == ["--desktop", "--login-plist"], attempts
    for name in ("SSH_TTY", "SSH_CONNECTION", "SSH_CLIENT", "TMUX", "HERDR_ENV", "HERDR_PANE_ID"):
        assert not run(**{name: "other"})[0], name
    assert not run(HC_SCOPE="")[0]
    assert not run(HC_TERMINAL_ID="")[0]
    assert run("exec zsh -i")[0] == ["restore", "clear", "retire"]
    assert run("zsh -i", "exit")[0] == ["restore", "clear", "clear"]
    assert run("export HC_SCOPE=two; exec zsh -i")[0].count("restore") == 2


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp:
        main(Path(tmp).resolve())
    with tempfile.TemporaryDirectory() as tmp:
        prompts(Path(tmp).resolve())
