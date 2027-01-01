"""Start and resume sessions with a fake Claude."""

import fcntl
import json
import os
import runpy
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

sys.path.append(str(Path(__file__).parent / "support"))
from home import FAKE, SESSION, Fixture


def rebuild(f, account):
    """A builder has the lock: between its folders, and while a file is half written. A start waits for its end."""
    for name in ("", "claude.json"):
        wait_for_builder(f, account, f.root / "setup" / name)


def wait_for_builder(f, account, changed):
    old = f.root / "old"
    with (f.root / ".setup-lock").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        changed.rename(old)
        if old.is_file():
            changed.write_text("{")
        # session.py holds the account lock while it waits.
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
            time.sleep(0.2)  # One that does not wait has read it by now.
            old.replace(changed)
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

    # A start leaves new, unknown and malformed records untouched.
    invalid = copy("4" + SESSION[1:])
    (invalid / ".expiring-0").write_text("invalid")
    os.utime(invalid, (old, old))
    (fresh / f".expiring-{int(time.time())}").touch()

    # A lost process never runs a finally block. Each unlink changes the folder's age.
    stop = """import os, sys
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
sys.path.append(os.path.dirname(sys.argv[1]))
from workbench.handoff import sweep_handoffs as sweep
if sys.argv[2] == "marker":
    os.open = created
os.unlink = interrupt
sweep()
"""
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
                f.call("start", account.name)
                assert (expired / "handoff.md").exists()
            finally:
                os.close(fd)
        f.call("start", account.name)
        assert not expired.exists(), last
        assert (fresh / "handoff.md").exists() and (other / "keep").exists() and (invalid / "handoff.md").exists()

    # Interrupt a large sweep. Account removal must still find the copies,
    # and the next sweep must still recognize this as a handoff.
    expired = copy(SESSION)
    (expired / "transcript.md").touch()
    for i in range(1, 2049):
        (expired / f"session-{i}.md").touch()
    os.utime(expired, (old, old))
    sweep = f.module("handoff").sweep_handoffs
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
    editor = f.editor()
    # An update that was killed can have moved the Sources mod away.
    left = f.app / ".pack-abcd1234/.workbench-pack"
    left.parent.mkdir()
    left.touch()
    assert "An update of Workbench did not finish" in f.call("start", account.name, fail=True)
    shutil.rmtree(left.parent)
    setup = f.sources()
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
    spaced, sources = " " in str(root), f.app / "mods/workbench-sources"
    assert env["PATH"] == f"{f'{editor.parent}:' if spaced else ''}{sources}/bin:{f.env['PATH']}" and env["TEST_RULE"] == env["TEST_SETUP"] == "on"
    assert env["VISUAL"] == (editor.name if spaced else str(editor))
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
    f.call("start", account.name, fail=True)
    # Without the mod that builds the setup, a session has none, also if an old one is there.
    setup.mkdir()
    (setup / "claude.json").write_text("secret")
    (f.app / "mods/workbench-sources/scripts/sources.py").unlink()
    assert "TEST_SETUP" not in f.call("start", account.name)[1]


def provider(f):
    account = f.add("claude-test")
    f.env["HC_TERMINAL_SOCKET"] = "terminal"
    local = f.app / "mods/workbench-sources/bin/claude"
    local.parent.mkdir(parents=True)
    local.write_text(FAKE.replace('exec "$PYTHON"', 'export LOCAL=1\nexec "$PYTHON"'))
    local.chmod(0o700)
    # A standalone account without setup uses the inherited PATH.
    _, env = f.call("start", account.name)
    assert "LOCAL" not in env and env["PATH"] == f.env["PATH"]
    # With setup, check that PATH first, then prepend Workbench's bin for exec.
    setup = f.sources()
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
    setup = f.sources()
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
    path = f.sources() / "claude.json"
    rules = {"args": [], "env": {}, "text": ""}
    settings = {"allow": False, "nested": [None, 0, 0.75, "🎨"]}
    config = {"args": [], "rules": rules, "needs": [], "settings": settings}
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
    for change in ({"rules": {**rules, "text": False}}, {"rules": {**rules, "skills": False}}, {"options": [False]},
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
    for bad in ("../claude-default", "claude-Bad", "agy-work", "grok-0", "codex-" + "a" * 33):
        f.call("start", bad, fail=True)
    f.call("start", "claude-2", "--fork-session", fail=True)
    for bad in (SESSION + " ", "--bad", SESSION.replace("-", ""), SESSION.replace("0", "x")):
        f.call("resume", "claude-2", bad, fail=True)
    home = f.accounts / "claude-2"
    fd = os.open(home, os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        f.call("start", home.name, fail=True)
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
    (f.root / ".workbench-root").touch(0o600)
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


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp).resolve()
        launches(Fixture(base / "standard", True))
        launches(Fixture(base / "private", False))
        provider(Fixture(base / "provider", True))
        unicode_settings(Fixture(base / "unicode", True))
        linked_paths(Fixture(base / "linked", True))
        setup_records(Fixture(base / "records", True))
        accounts(Fixture(base / "accounts", True))
        kept = runpy.run_path(str(Path(__file__).parent / "support/kept.py"))
        kept["check"](Fixture(base / "kept", True))
        handoffs(Fixture(base / "handoffs", True))
