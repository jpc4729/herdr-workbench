"""Run directly with python3 -I on macOS. Start and stop only a disposable hc Core."""

import json
import os
import runpy
import shutil
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path
from uuid import UUID

REPO = Path(__file__).resolve().parents[4]
FAKE = r"""#!/usr/bin/python3 -I
import json, os, signal, sys, time
from pathlib import Path

if len(sys.argv) == 1:
    root = Path(os.environ["HOME"])
    (root / f"{os.environ['HC_TERMINAL_ID']}.plain").write_text(str(os.getpid()))
    while not (root / f"hangup-{os.getpid()}").exists():
        time.sleep(0.05)
    os.kill(os.getpid(), signal.SIGHUP)
flag, key = sys.argv[1:]
assert flag in ("--session-id", "--resume")
assert "OSC7577_TOKEN" not in os.environ and "WORKBENCH_FOREGROUND" not in os.environ
config = Path(os.environ["CLAUDE_CONFIG_DIR"])
home = Path(os.environ["HOME"])
pid = os.getpid()
root = os.getsid(0)
assert pid == os.getpgrp() == os.tcgetpgrp(1)
assert root == pid or os.getpgid(os.getppid()) == os.getppid()
data = {"pid": pid, "sessionId": key, "cwd": os.getcwd(), "entrypoint": "cli"}
session = config / f"sessions/{pid}.json"
session.parent.mkdir(exist_ok=True)
session.write_text(json.dumps(data | {"kind": "interactive"}))
history = config / f"projects/test/{key}.jsonl"
history.parent.mkdir(parents=True, exist_ok=True)
message = {"role": "user", "content": "example"}
if flag == "--resume":
    original = json.loads(history.read_text())
    assert original["sessionId"] == key and original["message"] == message and original["cwd"] == data["cwd"]
with history.open("a") as file:
    file.write(json.dumps(data | {"type": "user", "message": message}) + "\n")
ready = home / (os.environ["HC_TERMINAL_ID"] + ".log")
with ready.open("a") as file:
    file.write(json.dumps(data | {"flag": flag, "config": str(config), "root": root}) + "\n")
while not (home / f"hangup-{pid}").exists():
    if (home / f"exit-{pid}").exists():
        sys.exit(0)
    time.sleep(0.05)
os.kill(pid, signal.SIGHUP)
"""


def wait_for(condition):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        result = condition()
        if result:
            return result
        time.sleep(0.05)
    raise AssertionError("Timed out waiting for the disposable terminal")


def desktop(core, fixture, account, parent=None, *, labelled=True):
    # Herdr Desktop 0.1.21 window.rs (new_space, unix_agent_argv) and
    # hc.rs (run). The launcher is a foreground child of the login shell.
    argv = ["/bin/zsh", "-lic", '"$@"; exec "$0" -li', "/bin/zsh", "/bin/zsh", "-dfim",
            str(fixture.script.with_name("foreground.zsh")), "python3", "start", account.name]
    params = {"argv": argv, "cwd": str(fixture.project), "keep": True, "on": None,
              "labels": {"herdr.space": "s1", "herdr.tab": "t1", "herdr.seen": "0"},
              "env": {"TERM_PROGRAM": "herdr", "TERM": "xterm-256color", "COLORTERM": "truecolor"}}
    if parent:
        params["parent"] = parent
    if not labelled:
        del params["labels"]
    call = {"jsonrpc": "2.0", "id": 1, "method": "terminal.run", "params": params}
    path = Path((core.files / "core.lock").read_text().strip()).resolve()
    if not core.proven or core.root not in path.parents or not path.is_socket():
        raise ValueError("No private Core socket")
    with socket.socket(socket.AF_UNIX) as connection:
        connection.settimeout(10)
        connection.connect(str(path))
        connection.sendall((json.dumps(call) + "\n").encode())
        with connection.makefile("rb") as stream:
            result = json.loads(stream.readline())["result"]
    result = core.json("get", result["address"], "--json")
    assert result["argv"] == argv and result["keep"] and result["parent"] == parent
    return result


def shell_after_restart(core, address):
    state = core.json("get", address, "--json")
    return state["pid"] and (state.get("foreground") or {}).get("pid") == state["pid"]


def trial(core, fixture, account, other, case, ended):
    finished = case in ("exit", "hangup", "clean")
    wrapped = case == "desktop" or finished
    claims = fixture.root / "state/workbench/kept"
    before = set(claims.glob("*"))
    if wrapped:
        terminal = desktop(core, fixture, account)
    else:
        terminal = core.json("run", "--bg", "--json", "--no-parent", "--keep", "--cwd", str(fixture.project),
                             "--", "/usr/bin/python3", "-I", str(fixture.script), "start", account.name)
    address = terminal["address"]
    config = account / ".claude"
    log = fixture.home / f"{address}.log"

    def launches():
        if not log.is_file():
            return []
        data = log.read_text()
        return [json.loads(line) for line in data.splitlines()] if data.endswith("\n") else []

    def started():
        assert not (fixture.home / f"{address}.plain").exists(), "kept launch received no session ID"
        return launches()

    (first,) = wait_for(started)
    assert first["root"] == core.json("get", address, "--json")["pid"]
    assert (first["root"] != first["pid"]) == wrapped
    key = first["sessionId"]
    assert first["flag"] == "--session-id" and UUID(key).version == 4
    assert first["cwd"] == str(fixture.project) and first["config"] == str(config)
    history = config / f"projects/test/{key}.jsonl"
    decoy = other / ".claude/projects/test" / history.name
    decoy.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(history, decoy)
    if case == "missing":
        history.unlink()
    if case == "wrong":
        history.write_text(json.dumps(json.loads(history.read_text()) | {"cwd": str(fixture.home)}))
    if wrapped:
        wait_for(lambda: (core.json("get", address, "--json").get("foreground") or {}).get("pid") == first["pid"])
        (claim,) = set(claims.iterdir()) - before
        if case == "exit":
            core.run("keys", address, "ctrl+z").check_returncode()
            wait_for(lambda: "Exit this shell to continue" in core.run("read", address).stdout)
            assert claim.exists() and len(launches()) == 1
            core.run("keys", address, "ctrl+d").check_returncode()
            wait_for(lambda: (core.json("get", address, "--json").get("foreground") or {}).get("pid") == first["pid"])
            assert claim.exists() and len(launches()) == 1
        if finished:
            if case == "clean":
                (config / f"sessions/{first['pid']}.json").unlink()
            action = "hangup" if case == "hangup" else "exit"
            (fixture.home / f"{action}-{first['pid']}").touch()

            def shell():
                state = core.json("get", address, "--json")
                return (state.get("foreground") or {}).get("pid") == first["root"]

            wait_for(shell)
            assert ended(first["pid"]) and not claim.exists()
        # A foreground-only hangup would just return to the surviving shell.
        # Park the whole terminal, then start the same private Core again.
        old = core.json("server", "status", "--json")
        core.json("server", "stop", "--json")
        assert ended(first["pid"]) and ended(first["root"])
        # Inspect only this disposable Core's parked command. Check it
        # immediately, before its two-second exit grace could expire.
        assert (key in (core.files / "terminals.json").read_text()) == (not finished)
        assert claim.exists() == (not finished)
        new = core.json("server", "status", "--json")
        assert old["core"]["id"] == new["core"]["id"] and old["pid"] != new["pid"]
    else:
        (fixture.home / f"hangup-{first['pid']}").touch()

    if finished:
        wait_for(lambda: shell_after_restart(core, address) or len(launches()) > 1)
        assert launches() == [first], f"{case} replayed a finished conversation"
        assert "Cannot verify" not in core.run("read", address).stdout
    elif case in ("saved", "desktop"):
        _, second = wait_for(lambda: launches() if len(launches()) >= 2 else None)
        assert second["pid"] != first["pid"] and second["root"] != first["root"]
        assert second == first | {"pid": second["pid"], "root": second["root"], "flag": "--resume"}
        restored = core.json("get", address, "--json")
        assert restored["pid"] == second["root"] and restored["keep"] and restored["parent"] is None
        assert (second["root"] != second["pid"]) == wrapped
        if wrapped:
            wait_for(lambda: (core.json("get", address, "--json").get("foreground") or {}).get("pid") == second["pid"])
    else:
        def refused():
            return "Cannot verify this Claude session" in core.run("read", address).stdout or len(launches()) > 1

        wait_for(refused)
        assert launches() == [first]
    if core.json("get", address, "--json")["state"] == "live":
        core.json("kill", address, "--json")
    core.json("rm", address, "--json")


def plain_start(core, fixture, account, parent=None, wrapped=False):
    # A child is also the Unix session leader in its terminal. Even when it
    # has --keep, recovery must leave it to the Core's ordinary shell.
    options = ["--parent", parent, "--keep"] if parent else ["--no-parent"]
    if wrapped:
        result = desktop(core, fixture, account, parent, labelled=bool(parent))
    else:
        result = core.json("run", "--bg", "--json", *options, "--cwd", str(fixture.project),
                           "--", "/usr/bin/python3", "-I", str(fixture.script), "start", account.name)
    address = result["address"]
    plain = fixture.home / f"{address}.plain"
    logged = fixture.home / f"{address}.log"
    wait_for(lambda: (plain.exists() and plain.stat().st_size) or logged.exists())
    assert not logged.exists(), "an ineligible terminal received a session ID"
    pid = int(plain.read_text())
    state = core.json("get", address, "--json")
    assert (state["pid"] != pid) == wrapped and state["parent"] == parent
    assert bool(state.get("keep")) == bool(parent or wrapped)
    if wrapped:
        wait_for(lambda: (core.json("get", address, "--json").get("foreground") or {}).get("pid") == pid)
    (fixture.home / f"hangup-{pid}").touch()

    def ended():
        current = core.json("get", address, "--json")
        if wrapped:
            return current if (current.get("foreground") or {}).get("pid") == state["pid"] else None
        return current if current.get("pid") not in (None, pid) or current["state"] == "finished" else None

    after = wait_for(ended)
    if parent or wrapped:
        assert after["state"] == "live" and Path(after["argv"][0]).name == "zsh"
        core.json("kill", address, "--json")
    else:
        assert after["state"] == "finished"
    assert not logged.exists()
    core.json("rm", address, "--json")


def test(root):
    # Reuse the independent Core ID, socket, lock-holder and shutdown checks.
    if any(root.iterdir()):
        raise ValueError("Use an empty scratch directory")
    core = None
    try:
        sys.dont_write_bytecode = True
        hc = runpy.run_path(str(REPO / "tests/skills/workbench/hc.py"))
        accounts = runpy.run_path(str(REPO / "tests/herdr-app/mods/accounts/scripts/session.py"))
        tools, folder = root / "tools", root / "c"
        tools.mkdir()
        folder.mkdir()
        (tools / "hc").symlink_to(shutil.which("hc"))
        core = hc["Core"](folder)
        core.env.update(PATH=f"{tools}:/bin:/usr/bin:/usr/sbin", SHELL="/bin/zsh", TMPDIR=str(root))
        # The holder path includes the whole PID-based session name. A
        # five-digit PID adds one byte to the four-digit example.
        holder = folder / "run/herdr-core" / f"{core.session}.holder.00000000.sock"
        if len(os.fsencode(holder)) > 103:
            raise ValueError("Scratch path too long for a private hc socket")
        status = core.prove_separate()
        fixture = accounts["Fixture"](folder, True)
        shutil.copyfile(accounts["SCRIPT"].with_name("foreground.zsh"), fixture.script.with_name("foreground.zsh"))
        fixture.project = fixture.project.rename(fixture.home / "example '$(touch BAD); &")
        trial_account = fixture.add("claude-trial")
        other = fixture.add("claude-other")
        for account in (trial_account, other):
            state = {"oauthAccount": {"accountUuid": account.name}}
            (account / ".claude/.claude.json").write_text(json.dumps(state))
        # The fake wins both the PATH preflight and the final lookup after setup.
        (tools / "claude").write_text(FAKE)
        (tools / "claude").chmod(0o700)
        shutil.copy(tools / "claude", fixture.root / "bin")
        (fixture.root / "setup").mkdir()
        setup = {"args": [], "rules": {"args": [], "env": {}}, "needs": []}
        (fixture.root / "setup/claude.json").write_text(json.dumps(setup))
        for case in ("exit", "hangup", "clean", "saved", "missing", "wrong", "desktop"):
            trial(core, fixture, trial_account, other, case, hc["ended"])
        parent = core.json("run", "--bg", "--json", "--no-parent", "--", "sleep", "120")["address"]
        plain_start(core, fixture, trial_account, parent)
        plain_start(core, fixture, trial_account, parent, wrapped=True)
        core.json("kill", parent, "--json")
        core.json("rm", parent, "--json")
        plain_start(core, fixture, trial_account)
        plain_start(core, fixture, trial_account, wrapped=True)  # kept root without the Desktop labels
        assert not list(folder.rglob("BAD"))
    finally:
        if core is not None:
            failure = core.stop()
            if core.left or failure:
                raise RuntimeError(f"Cannot confirm private Core shutdown at {root}: {failure}")
        shutil.rmtree(root)
    print(f"hc {status['version']}: direct and Desktop resumed, Ctrl+Z returned to the same job, exit and hangup retired,"
          " missing and wrong history refused,"
          " kept children, unkept root and unlabelled shell skipped, scratch Core stopped")


def main():
    os.umask(0o077)
    made = subprocess.run([REPO / "bin/scratch", "r"], cwd=REPO, env=os.environ | {"TMPDIR": "/tmp"},
                          capture_output=True, text=True, check=True, timeout=10)
    for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, lambda n, _: sys.exit(f"Stopped by signal {n}"))
    test(Path(made.stdout.strip()).resolve())


if __name__ == "__main__":
    main()
