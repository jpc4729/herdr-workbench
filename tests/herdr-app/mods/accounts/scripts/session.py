"""Run the installed Accounts helper with a fake Claude and no launcher on PATH."""

import fcntl
import json
import os
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[5] / "herdr-app/mods/accounts/scripts/session.py"
SESSION = "01234567-89ab-cdef-0123-456789abcdef"
FAKE = """#!/bin/sh
exec "$PYTHON" -I -c '
import json, os, sys
print(json.dumps([os.getpid(), os.getcwd(), sys.argv[1:], dict(os.environ)]))
' "$@"
"""


class Fixture:
    def __init__(self, folder, standard):
        self.home = folder / "home"
        self.root = self.home / ".local/share/herdr-workbench" if standard else folder / "private root"
        self.app = self.home / ".config/herdr-app" if standard else self.root / "herdr-app"
        self.script = self.app / "mods/workbench-accounts/scripts/session.py"
        self.project = self.home / "test project"
        tools = folder / "tools"
        for path in (self.root / "bin", self.script.parent, self.project, tools):
            path.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SCRIPT, self.script)
        (self.root / ".workbench-root").touch()
        (tools / "claude").write_text(FAKE)
        (tools / "claude").chmod(0o700)
        self.env = {"PATH": str(tools), "HOME": str(self.home), "PYTHON": sys.executable}
        self.accounts = self.root / "accounts"

    def add(self, name, linked=None):
        path = self.accounts / name
        path.mkdir(parents=True)
        (path / ".ready").touch()
        if linked:
            (path / ".linked").write_text(f"{linked}\n")
        else:
            (path / ".claude").mkdir()
        return path

    def run(self, *args):
        return subprocess.Popen([sys.executable, "-ISB", self.script, *args], cwd=self.project, env=self.env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def call(self, *args, fail=False):
        with self.run(*args) as child:
            try:
                out, err = child.communicate(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                raise
        if fail:
            assert child.returncode == 1 and not out and err.startswith("workbench: "), (args, child.returncode, out, err)
            assert "secret" not in err and "Traceback" not in err, err
            return err
        assert child.returncode == 0 and not err, (args, child.returncode, err)
        if args == ("profiles",):
            return out
        pid, cwd, argv, env = json.loads(out)
        assert pid == child.pid and cwd == env["PWD"] == str(self.project), (pid, child.pid, cwd)
        marker = self.root / f"state/workbench/started/{pid}"
        assert marker.read_text() == f"{args[1]} main\n" and stat.S_IMODE(marker.stat().st_mode) == 0o600
        for directory in [marker.parent, marker.parents[1], marker.parents[2]]:
            assert stat.S_IMODE(directory.stat().st_mode) == 0o700
        return argv, env


def rebuild(f, account):
    # Pause the builder in the gap between folders. The launcher holds the
    # account lock while waiting, then reads the replacement setup.
    old = f.root / "old"
    with (f.root / ".setup-lock").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        (f.root / "setup").rename(old)
        child = f.run("start", account.name)
        fd = os.open(account, os.O_DIRECTORY)
        try:
            deadline = time.monotonic() + 10
            while True:
                assert time.monotonic() < deadline and child.poll() is None
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    break
                fcntl.flock(fd, fcntl.LOCK_UN)
                time.sleep(0.01)
            old.rename(f.root / "setup")
            fcntl.flock(lock, fcntl.LOCK_UN)
            out, err = child.communicate(timeout=10)
            assert child.returncode == 0 and "--plugin-dir" in json.loads(out)[2], err
        finally:
            os.close(fd)
            if child.poll() is None:
                child.kill()
                child.wait()


def handoffs(f):
    account = f.add("claude-work")
    folder = f.root / "state/workbench/handoffs"
    folder.mkdir(parents=True)
    old = time.time() - 8 * 24 * 3600

    def copy(key, expired=True):
        path = folder / key
        path.mkdir()
        (path / "account").write_text(account.name)
        (path / "handoff.md").write_text("# Handoff")
        if expired:
            os.utime(path, (old, old))
        return path

    fresh = copy("1" + SESSION[1:], False)
    other = copy("2" + SESSION[1:])
    (other / "keep").touch()
    os.utime(other, (old, old))
    (folder / ("3" + SESSION[1:])).symlink_to(other)
    for args in [("start", account.name), ("resume", account.name, SESSION)]:
        expired = copy(SESSION)
        f.call(*args)
        assert not expired.exists(), args
        assert (fresh / "handoff.md").exists() and (other / "keep").exists()
        assert (folder / ("3" + SESSION[1:])).is_symlink()

    # Both launchers leave new, unknown and malformed records untouched.
    invalid = copy("4" + SESSION[1:])
    (invalid / ".expiring-0").write_text("invalid")
    os.utime(invalid, (old, old))
    (fresh / f".expiring-{int(time.time())}").touch()

    def rust_start():
        launcher = SCRIPT.parents[4] / "workbench-cli/target/release/workbench"
        subprocess.run([launcher, "--here", "--start", account.name], cwd=f.project,
                       env={**f.env, "WORKBENCH_ROOT": str(f.root)}, capture_output=True, check=True, timeout=10)

    # A lost process never runs a finally block. Each unlink changes the folder's age.
    stop = """import os, runpy, sys
unlink = os.unlink
def interrupt(name, **kwargs):
    unlink(name, **kwargs)
    if name == sys.argv[2]:
        os._exit(42)
open_file = os.open
def created(name, flags, *args, **kwargs):
    fd = open_file(name, flags, *args, **kwargs)
    if flags & os.O_EXCL:
        os._exit(42)
    return fd
sweep = runpy.run_path(sys.argv[1])["sweep_handoffs"]
if sys.argv[2] == "marker":
    os.open = created
os.unlink = interrupt
sweep()
"""
    for start in (lambda: f.call("start", account.name), rust_start):
        for last in ("marker", "transcript.md", "handoff.md", "account"):
            expired = copy(SESSION)
            (expired / "transcript.md").touch()
            os.utime(expired, (old, old))
            command = [sys.executable, "-I", "-c", stop, f.script, last]
            assert subprocess.run(command, env=f.env, timeout=10, check=False).returncode == 42
            assert (expired / "account").exists() == (last != "account")
            assert (expired / "transcript.md").exists() == (last == "marker")
            if last == "transcript.md":
                # A second launch must leave a sweep in progress alone.
                fd = os.open(expired, os.O_DIRECTORY)
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX)
                    start()
                    assert (expired / "handoff.md").exists()
                finally:
                    os.close(fd)
            start()
            assert not expired.exists(), last
            assert (fresh / "handoff.md").exists() and (other / "keep").exists() and (invalid / "handoff.md").exists()

    # Interrupt a large sweep. Account removal must still find the copies,
    # and the next sweep must still recognize this as a handoff.
    expired = copy(SESSION)
    (expired / "transcript.md").touch()
    for i in range(1, 2049):
        (expired / f"session-{i}.md").touch()
    os.utime(expired, (old, old))
    sweep = runpy.run_path(str(f.script))["sweep_handoffs"]
    unlink = os.unlink
    removed = []

    def interrupt(name, **kwargs):
        if len(removed) == 1024:
            raise InterruptedError
        unlink(name, **kwargs)
        removed.append(name)

    with patch("os.unlink", interrupt):
        sweep()
    assert len(removed) == 1024 and (expired / "account").exists() and (expired / "handoff.md").exists()
    with patch("os.unlink", wraps=unlink) as deletes:
        sweep()
    assert not expired.exists()
    last = [call.args[0] for call in deletes.call_args_list[-3:]]
    assert last[:2] == ["handoff.md", "account"] and last[2].startswith(".expiring-")


def launches(f):
    root = f.root
    account = f.add("claude-work")
    (root / "bin/workbench-editor").touch()
    (root / ".setup-lock").touch()
    setup = root / "setup"
    setup.mkdir()
    rules = setup / "rules.md"
    rules.touch()
    args = ["--plugin-dir", str(setup / "claude"), "--agents", '{"worker":{}}']
    extra = ["--append-system-prompt-file", str(rules)]
    config = {"args": args, "needs": [str(rules)], "rules": {"args": extra, "env": {"TEST_RULE": "on"}},
              "env": {"TEST_SETUP": "on"}, "options": ["--model", "example"], "settings": {"theme": "test"}}
    (setup / "claude.json").write_text(json.dumps(config))
    for key in ("AGY_KEY", "ANTHROPIC_API_KEY", "ANTIGRAVITY_HOME", "CLAUDECODE", "CLAUDE_CONFIG_DIR", "CODEX_HOME",
                "GEMINI_HOME", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GROK_HOME", "HERD_WORKER",
                "OPENAI_API_KEY", "WORKBENCH_ROOT", "WORKBENCH_BIN", "XAI_API_KEY"):
        f.env[key] = "inherited"
    f.env.update(HC_TERMINAL_SOCKET=str(root / "config/core/socket"), HC_TERMINAL_ID="t1", XDG_STATE_HOME=str(root / "state"),
                 GNUPGHOME=str(root / "data/gnupg"), XDG_CONFIG_HOME=str(root / "config"), TMPDIR=str(root / "tmp"),
                 WORKBENCH_USER_XDG_CONFIG_HOME=str(f.home / ".config"), EDITOR="vi", VISUAL="vim -f", SSH_AUTH_SOCK="agent")
    argv, env = f.call("start", account.name)
    assert argv == [*args, *extra, "--settings", '{"theme":"test"}', "--model", "example"]
    assert env["HOME"] == str(f.home) and env["CLAUDE_CONFIG_DIR"] == str(account / ".claude")
    assert "inherited" not in env.values() and not {"GNUPGHOME", "XDG_STATE_HOME", "TMPDIR"} & env.keys()
    assert env["XDG_CONFIG_HOME"] == str(f.home / ".config") and env["SSH_AUTH_SOCK"] == "agent"
    assert env["HC_SOCKET"] == f.env["HC_TERMINAL_SOCKET"] and env["HC_TERMINAL_ID"] == "t1"
    assert env["HERDR_APP_HOME"] == str(f.app) and env["WORKBENCH_MAIN_CONFIG"] == str(root / "config")
    assert env["PATH"] == f"{root}/bin:{f.env['PATH']}" and env["TEST_RULE"] == env["TEST_SETUP"] == "on"
    assert env["VISUAL"] == (str(root / "bin/workbench-editor") if " " not in str(root) else "workbench-editor")
    assert env["WORKBENCH_USER_VISUAL"] == "vim -f" and env["EDITOR"] == "vi"
    # The account replaces the defaults. Claude reads only its last --settings.
    options = account / "options.json"
    options.write_text(json.dumps(["--settings", "unchanged", "--settings", '{"option":1}', "--permission-mode", "auto"]))
    f.env.update(VISUAL=env["VISUAL"], WORKBENCH_USER_VISUAL="vim -f")
    argv, env = f.call("resume", account.name, SESSION)
    assert argv == [*args, *extra, "--settings", "unchanged", "--settings", '{"option":1,"theme":"test"}',
                    "--permission-mode", "auto", "--resume", SESSION]
    assert env["WORKBENCH_USER_VISUAL"] == "vim -f"
    for own in (["--settings", '{"theme":"own"}'], ["--settings", "/my settings.json"]):
        options.write_text(json.dumps(own))
        assert f.call("start", account.name)[0] == [*args, *extra, *own]
    for bad in ('{"secret":', '"secret"', '["secret",1]', '[""]', '["x\\ny"]', 'null'):
        options.write_text(bad)
        assert "options.json" in f.call("start", account.name, fail=True)
    options.write_text("[]")
    options.chmod(0o644)
    f.call("start", account.name, fail=True)
    options.chmod(0o600)
    rebuild(f, account)
    rules.unlink()
    f.call("start", account.name, fail=True)
    rules.touch()
    for bad in ("secret", "{}", json.dumps({**config, "args": "secret"})):
        (setup / "claude.json").write_text(bad)
        f.call("start", account.name, fail=True)
    setup.rename(root / "old")
    (root / "bin/workbench-setup.py").touch()
    f.call("start", account.name, fail=True)


def provider(f):
    account = f.add("claude-test")
    f.env["HC_TERMINAL_SOCKET"] = "terminal"
    local = f.root / "bin/claude"
    local.write_text(FAKE.replace('exec "$PYTHON"', 'export LOCAL=1\nexec "$PYTHON"'))
    local.chmod(0o700)
    # A standalone account without setup uses the inherited PATH.
    _, env = f.call("start", account.name)
    assert "LOCAL" not in env and env["PATH"] == f.env["PATH"]
    # With setup, check that PATH first, then prepend Workbench's bin for exec.
    setup = f.root / "setup"
    setup.mkdir()
    override = {"PATH": "/missing", "HC_SOCKET": "wrong"}
    config = {"args": [], "rules": {"args": [], "env": override}, "needs": [], "env": override}
    (setup / "claude.json").write_text(json.dumps(config))
    inherited = f.env.pop("PATH")
    f.call("start", account.name, fail=True)
    f.env["PATH"] = inherited
    _, env = f.call("start", account.name)
    assert env.get("LOCAL") == "1" and env["PATH"] == f"{local.parent}:{f.env['PATH']}"
    assert env["HC_SOCKET"] == "terminal"
    local.unlink()
    _, env = f.call("resume", account.name, SESSION)
    assert env["PATH"] == f"{local.parent}:{f.env['PATH']}" and env["HC_SOCKET"] == "terminal"


def unicode_settings(f):
    account = f.add("claude-test")
    setup = f.root / "setup"
    setup.mkdir()
    # On macOS the UTF-8 value fits in argv, but escaping each character does
    # not. Linux also limits the size of a single argument.
    settings = {"theme": "ñ" * (209715 if sys.platform == "darwin" else 10000)}
    config = {"args": [], "rules": {"args": [], "env": {}}, "needs": [], "settings": settings}
    (setup / "claude.json").write_text(json.dumps(config))
    for options in ([], ["--settings", "{}"]):
        (account / "options.json").write_text(json.dumps(options))
        args, _ = f.call("start", account.name)
        assert args == ["--settings", json.dumps(settings, ensure_ascii=False, separators=(",", ":"))]


def setup_records(f):
    account = f.add("claude-test")
    path = f.root / "setup/claude.json"
    path.parent.mkdir()
    rules = {"args": [], "env": {}, "text": ""}
    settings = {"allow": False, "nested": [None, 0, 0.75, "🎨"]}
    config = {"args": [], "rules": rules, "needs": [], "themes": [], "settings": settings}
    path.write_text(json.dumps(config))
    args, _ = f.call("start", account.name)
    assert args[0] == "--settings" and json.loads(args[1]) == settings
    started = f.root / "state/workbench/started"
    before = list(started.iterdir())
    required = path.parent / "rules.md"
    required.touch()
    for suffix in ("/", "/."):
        path.write_text(json.dumps({**config, "needs": [str(required) + suffix]}))
        f.call("start", account.name, fail=True)
    for change in ({"rules": {**rules, "text": False}}, {"themes": False}, {"themes": [False]},
                   {"rules": None}, {"env": {"secret": False}}, {"settings": False}):
        path.write_text(json.dumps({**config, **change}))
        f.call("start", account.name, fail=True)
    for value in ("NaN", "Infinity", "-Infinity", "1e999", r'"\udfff"', 'NaN,"theme":"ok"', "[" * 126 + "]" * 126):
        path.write_text(json.dumps({**config, "settings": {"theme": "secret"}}).replace('"secret"', value))
        f.call("resume", account.name, SESSION, fail=True)
    path.write_text('{"rules":false,' + json.dumps(config)[1:])
    f.call("start", account.name, fail=True)
    assert list(started.iterdir()) == before


def accounts(f):
    assert not f.call("profiles") and not f.accounts.exists()
    other = f.home / "other"
    for suffix in ("", "-work"):
        config = other / (".claude" + suffix)
        config.mkdir(parents=True)
        config.chmod(0o755)
        (config / "shared").symlink_to(f.home)
        (config / "settings.json").write_text("unchanged")
        name = "claude-" + (suffix[1:] or "default")
        f.add(name, config)
        f.env["CLAUDE_CONFIG_DIR"] = "inherited"
        argv, env = f.call("start", name)
        assert not argv and env["HOME"] == str(other)
        assert env.get("CLAUDE_CONFIG_DIR") == (str(config) if suffix else None)
        assert sorted(p.name for p in config.iterdir()) == ["settings.json", "shared"]
        assert (config / "settings.json").read_text() == "unchanged"
    for name in ("claude-10", "claude-2", "claude-01", "codex-default", "claude-Bad"):
        f.add(name)
    for marker in (".pending", ".removed", ".removing"):
        path = f.add("claude-" + marker[1:])
        (path / marker).touch()
        f.call("start", path.name, fail=True)
    broken = f.add("claude-broken")
    ready = broken / ".ready"
    ready.unlink()
    f.call("start", broken.name, fail=True)
    ready.write_text("invalid")
    f.call("start", broken.name, fail=True)
    ready.write_text("")
    ready.chmod(0o644)
    f.call("resume", broken.name, SESSION, fail=True)
    ready.unlink()
    ready.symlink_to(f.accounts / "claude-default/.ready")
    f.call("start", broken.name, fail=True)
    # The profile chooser neither runs Claude nor writes to an account.
    before = set(f.root.rglob("*"))
    rows = f.call("profiles")
    assert rows == "".join(f"claude-{suffix}\tclaude-{suffix}\tclaude\t-\t-\t-\t{int(suffix == 'default')}\n"
                           for suffix in ("default", "2", "10", "01", "work"))
    assert before == set(f.root.rglob("*"))
    for bad in ("../claude-default", "claude-Bad", "codex-default", "claude-" + "a" * 33):
        f.call("start", bad, fail=True)
    f.call("start", "claude-2", "--fork-session", fail=True)
    for bad in (SESSION + " ", "--bad", SESSION.replace("-", ""), SESSION.replace("0", "x")):
        f.call("resume", "claude-2", bad, fail=True)
    home = f.accounts / "claude-2"
    fd = os.open(home, os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        f.call("start", home.name, fail=True)
        assert home.name not in f.call("profiles")
    finally:
        os.close(fd)
    config.chmod(0o777)
    f.call("start", "claude-work", fail=True)
    (f.accounts / "claude-work/.linked").write_text("relative")
    f.call("start", "claude-work", fail=True)
    os.link(home / ".ready", f.home / "other-ready")
    f.call("start", home.name, fail=True)
    (home / ".ready").unlink()
    (home / ".ready").touch()
    for link in ("tmp", ".claude/settings.json", ".cache/workbench", ".local/share"):
        path = home / link
        path.parent.mkdir(exist_ok=True)
        path.symlink_to(f.home)
        f.call("start", home.name, fail=True)
        path.unlink()
    for folder in (home / ".claude", home, f.accounts, f.root):
        folder.chmod(0o755)
        f.call("start", home.name, fail=True)
        folder.chmod(0o700)
    (f.root / ".workbench-root").unlink()
    f.call("start", home.name, fail=True)
    receipt = f.root / "bin/.workbench-install"
    for bad in (b"herdr-workbench v1\r", b"herdr-workbench v1\rsecret", b"herdr-workbench v1\n\xff"):
        receipt.write_bytes(bad)
        f.call("start", home.name, fail=True)
    for end in (b"", b"\n", b"\r\n"):
        receipt.write_bytes(b"herdr-workbench v1" + end)
        f.call("start", home.name)
    (f.root / "setup.json").symlink_to(f.home / "missing")
    f.call("start", home.name, fail=True)
    (f.root / "setup.json").unlink()
    (f.root / "state/workbench/started").rename(f.root / "old")
    (f.root / "state/workbench/started").symlink_to(other)
    f.call("start", home.name, fail=True)


def linked_paths(f):
    # A different spelling can select another Keychain entry.
    home = f"{f.home}//other"
    for suffix in ("", "-test"):
        config = home + "/.claude" + suffix
        Path(config).mkdir(parents=True)
        account = f.add("claude-" + (suffix[1:] or "default"), config)
        _, env = f.call("start", account.name)
        assert env["HOME"] == home and env.get("CLAUDE_CONFIG_DIR") == (config if suffix else None)


def profiles(f):
    linked = f.home / "linked"
    linked.mkdir()
    f.add("claude-default", linked)
    high = f.add("claude-2") / ".claude"
    low = f.add("claude-10") / ".claude"
    future = time.strftime("%Y-%m-%dT%H:%M:%S.000+00:00", time.gmtime(time.time() + 7800))

    def save(config, used, week, owner="test"):
        limits = {"five_hour": {"utilization": used}, "seven_day": {"utilization": week, "resets_at": future}}
        state = {"oauthAccount": {"accountUuid": "test"},
                 "cachedUsageUtilization": {"accountUuid": owner, "utilization": limits}}
        (config / ".claude.json").write_text(json.dumps(state))

    save(linked, 0, 0)
    save(high, 95, 4)
    save(low, 5.5, 5)
    (low / ".claude.json").chmod(0o644)  # written by the provider in a private folder
    assert f.call("profiles") == (
        "claude-default\tclaude-default\tclaude\t-\t-\t-\t0\n"
        "claude-2\tclaude-2\tclaude\t95%\t4%\t-\t0\n"
        "claude-10\tclaude-10\tclaude\t5%\t5%\t2h\t1\n"
    )
    save(high, 0, 0, "previous")
    future = "2000-01-01T00:00:00Z"
    save(low, None, 95)
    rows = f.call("profiles").splitlines()
    assert rows[1].endswith("\t-\t-\t-\t0") and rows[2].endswith("\t-\t0%\t-\t1")
    (low / ".claude.json").write_text("{")
    assert f.call("profiles").splitlines()[0].endswith("\t1")


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        launches(Fixture(base / "standard", True))
        launches(Fixture(base / "private", False))
        provider(Fixture(base / "provider", True))
        unicode_settings(Fixture(base / "unicode", True))
        linked_paths(Fixture(base / "linked", True))
        profiles(Fixture(base / "profiles", True))
        setup_records(Fixture(base / "records", True))
        accounts(Fixture(base / "accounts", True))
        kept = runpy.run_path(str(Path(__file__).parent / "support/kept.py"))
        kept["check"](Fixture(base / "kept", True))
        handoffs(Fixture(base / "handoffs", True))
