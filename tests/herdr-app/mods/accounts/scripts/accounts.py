"""Connect accounts and sign in to them again, and refuse what is not safe, with a private home and fake tools."""

import hashlib
import json
import os
import shutil
import signal
import stat
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import FOLDERS, SCRIPT
from provider import TOOLS, until
from signins import test

SIGNED_IN = "Signed in as {} (Google OAuth)."
# Runs accounts.py and kills it at the first change of this name after which the folder is there.
KILLED = """
import os, runpy, signal, sys
step, target = sys.argv[1:3]
change = getattr(os, step)
def stop(*args, **more):
    out = change(*args, **more)
    if os.path.lexists(target):
        os.kill(os.getpid(), signal.SIGKILL)
    return out
setattr(os, step, stop)
import pathlib
if hasattr(pathlib, "_normal_accessor"):
    setattr(pathlib._normal_accessor, step, stop)
sys.argv = sys.argv[3:]
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def first_accounts(w):
    """The root does not exist yet, as with only the mods. A connection makes it, and nothing before that does."""
    (w.root / ".workbench-root").unlink()
    program = w.home / ".config/herdr-app/mods/workbench-accounts/scripts"
    shutil.copytree(w.program.parent, program)
    w.program = program / "accounts.py"
    w.root = w.home / ".local/share/herdr-workbench"
    w.accounts = w.root / "accounts"
    assert w.act("folders").stdout == "[]\n" and not w.root.exists()
    w.act("connect", "claude", "Bad", fail=True)
    assert not w.accounts.exists()
    (w.root / "file").touch()
    (w.root / ".workbench-root").unlink()
    assert "root marker" in w.act("connect", "claude", fail=True).stderr
    shutil.rmtree(w.root)
    # A search finds nothing then, and makes no folder.
    shutil.copy(SCRIPT.with_name("search.py"), program)
    for request, found in (({"op": "refresh"}, '"warnings":[]'), ({"op": "query", "q": "first"}, '"rows":[]')):
        search = [sys.executable, "-ISB", str(program / "search.py"), json.dumps(request)]
        assert found in subprocess.run(search, env=w.env, check=True, capture_output=True, text=True).stdout
    assert not w.root.exists()
    # Nor in a folder that Accounts refuses, which would then refuse it for longer.
    (w.root / "cache").mkdir(mode=0o700, parents=True)
    w.root.chmod(0o700)
    (w.root / "file").touch()
    assert "error" in subprocess.run(search, env=w.env, check=True, capture_output=True, text=True).stdout
    assert not (w.root / "cache/workbench-search").exists()
    shutil.rmtree(w.root)
    # What the other mods make before the first account is no other program's folder, but only that.
    for folder in ("cache/voice", "herdr-app/data/verify-recipes", "state/workbench/sharpen", "state/plans/me"):
        (w.root / folder).mkdir(parents=True)
    for folder in ("", "state"):
        (w.root / folder / ".DS_Store").touch()
    (w.root / "pins").touch()
    (w.root / ".setup.json-part").touch()
    # And what the user puts there first, as the install page says.
    (w.root / "projects/me/app").mkdir(parents=True)
    (w.root / "setup.json").write_text(json.dumps({"projects": str(w.root / "projects")}))
    for path in (w.root, *w.root.glob("**/")):
        path.chmod(0o755)
    before = {path: path.lstat().st_mtime_ns for path in w.root.rglob("*")}
    assert json.loads(w.act("list").stdout) == [] and before == {path: path.lstat().st_mtime_ns for path in w.root.rglob("*")}
    for other in ("notes", "cache/other", "herdr-app/mods", "accounts"):
        (w.root / other).mkdir()
        for args in (("list",), ("connect", "claude")):
            w.act(*args, fail=True)
        (w.root / other).rmdir()
    w.root.chmod(0o777)
    w.act("connect", "claude", fail=True)
    w.root.chmod(0o755)
    (w.root / "cache/python").symlink_to(w.home)
    w.act("connect", "claude", fail=True)
    (w.root / "cache/python").unlink()
    assert not (w.root / ".workbench-root").exists()
    assert w.act("connect", "claude").stdout == "Connected claude-default.\n" and stat.S_IMODE(w.root.stat().st_mode) == 0o700
    assert all(stat.S_IMODE((w.root / name).stat().st_mode) == 0o700 for name in ("cache", "cache/voice", "state/plans"))
    shutil.rmtree(w.root)
    assert w.act("connect", "claude").stdout == "Connected claude-default.\n"
    for path in (w.root, w.accounts, w.accounts / "claude-default"):
        assert stat.S_IMODE(path.stat().st_mode) == 0o700, path
    assert stat.S_IMODE((w.root / ".workbench-root").stat().st_mode) == 0o600
    for home in ("relative", str(w.root), f"{w.root}/x", ""):
        w.env["HOME"] = home
        w.act("connect", "claude", fail=True)
        w.act("folders", fail=True)


def connects(w):
    for args in ((), ("connect",), ("unknown",), ("folders", "x"), ("sign-in",), ("connect", "unknown"), ("connect", "claude", "a", "b"),
                 *(("connect", "claude", name) for name in ("", "-bad", ".name", "../bad", "A", "a b", "a/b", "a\n", "a" * 33, "default")),
                 ("connect", "agy", "work"), ("connect", "grok", "work"), ("sign-in", "claude-default"), ("sign-in", "../x")):
        w.act(*args, fail=True)
    assert "keyring" in w.act("connect", "agy", answer="no\n", fail=True).stderr
    assert not w.accounts.exists()
    for tool, (login, status, variable) in TOOLS.items():
        for suffix in ("default", "1"):
            name = f"{tool}-{suffix}"
            home = w.accounts / name
            assert w.act("connect", tool, answer="yes\n").stdout == f"Connected {name}.\n"
            assert w.commands(name) == ([status, login, status] if tool == "agy" else [login, status])
            assert (home / ".ready").read_text() == (f"{name}@example.org" if tool == "agy" else "")
            for path in home.rglob("*"):
                if path.name not in ("calls", "signed-in"):
                    assert stat.S_IMODE(path.stat().st_mode) == (0o700 if path.is_dir() else 0o600), path
            assert not (home / ".pending").exists() and stat.S_IMODE(home.stat().st_mode) == 0o700
            if tool == "codex":
                assert (home / ".codex/config.toml").read_text() == 'cli_auth_credentials_store = "file"\n'
            for _, _, cwd, env in w.calls(name):
                assert cwd == env["PWD"] == str(home) and env[variable] == str(home / FOLDERS[tool])
                assert env["HOME"] == str(home if tool == "agy" else w.home) and env["GH_TOKEN"] == "kept"
                assert "inherited" not in env.values() and not [key for key in env if key.startswith("WORKBENCH_")]
                if tool == "agy":
                    assert env["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] == "1" and env["TMPDIR"] == str(home / "tmp")
            assert w.ready(name)
    assert not [path.name for path in w.accounts.iterdir() if path.name.startswith(".")]

    # Two at the same time get two accounts.
    with ThreadPoolExecutor(2) as pool:
        list(pool.map(lambda _: w.act("connect", "grok"), range(2)))
    assert w.ready("grok-2") and w.ready("grok-3")

    (w.tools / "grok").rename(w.tools / "hidden")
    assert "Install grok" in w.act("connect", "grok", fail=True).stderr
    assert not list(w.home.glob(".[a-z]*"))
    w.accounts.rename(w.root / "elsewhere")
    w.accounts.symlink_to(w.home)
    w.act("connect", "claude", fail=True)


def stopped(w):
    """A stop just before or after the new folder gets its name leaves no name that nobody can use."""
    w.accounts.mkdir()
    for step in ("mkdir", "rename"):
        done = subprocess.run([sys.executable, "-ISB", "-c", KILLED, step, str(w.accounts / "claude-default"), str(w.program), "connect", "claude"],
                              cwd=w.project, env=w.env, capture_output=True, text=True, timeout=60, check=False)
        assert done.returncode in (0, -signal.SIGKILL), done
        if done.returncode:
            w.act("connect", "claude")
        assert w.ready("claude-default") and [path.name for path in w.accounts.glob("[a-z]*")] == ["claude-default"], step
        shutil.rmtree(w.accounts / "claude-default")
    # An earlier version could leave an empty one.
    (w.accounts / "claude-default").mkdir()
    assert w.act("connect", "claude").stdout == "Connected claude-default.\n"


def names(w):
    """A new name reserves one home. A clash runs no tool."""
    for tool in ("claude", "codex"):
        name = f"{tool}-work_2"
        home = w.accounts / name
        w.act("connect", tool, "work_2")
        before = w.calls(name)
        assert "already exists" in w.act("connect", tool, "work_2", fail=True).stderr
        for marker, words in ((".removed", "was removed"), (".removing", "Finish the removal")):
            (home / marker).touch()
            assert words in w.act("connect", tool, "work_2", fail=True).stderr
            (home / marker).unlink()
        renamed = home.rename(w.accounts / f"{tool}-Work_2")
        w.act("connect", tool, "work_2", fail=True)
        w.act("sign-in", name, fail=True)
        renamed.rename(home)
        assert w.calls(name) == before

        # A login that failed does not leave the one before it usable.
        if tool == "claude":
            usage = home / ".cache/workbench" / name
        else:
            key = hashlib.sha256(os.fsencode(home / ".codex")).hexdigest()[:16]
            usage = home / f".cache/workbench-limits/codex-{key}.attempt"
        usage.parent.mkdir(parents=True)
        usage.touch()
        (home / "logged-out").touch()
        w.act("sign-in", name, fail=True)
        assert usage.exists() and not w.ready(name)
        (home / "logged-out").unlink()
        w.act("sign-in", name)
        assert not usage.exists() and w.ready(name)

    folder = w.accounts / "claude-work_2/.cache/workbench"
    folder.rmdir()
    folder.symlink_to(w.home)
    w.act("sign-in", "claude-work_2", fail=True)


def stops(w):
    """A sign-in that stops at any step goes on with the same account."""
    for tool, (login, status, _) in TOOLS.items():
        name = f"{tool}-default"
        home = w.accounts / name
        for failure in (login, status):
            words = "check" if [tool, failure] == ["agy", status] else " ".join(failure)
            (w.folder / "fail").write_text(f"{tool} {words}")
            failed = w.act("connect", tool, answer="yes\n", fail=True).stderr
            assert f"Sign in to {name} again in Accounts" in failed, (tool, failure, failed)
            assert (home / ".pending").exists() and not (home / ".ready").exists() and not w.ready(name)
        (w.folder / "fail").write_text("")
        shown = w.act("connect", tool, answer="yes\n").stdout
        assert f"The sign-in of {name} did not finish" in shown and shown.endswith(f"Connected {name}.\n")
        assert w.ready(name) and not (home / ".pending").exists() and not (w.accounts / f"{tool}-1").exists()
        # Between the two markers.
        (home / ".pending").touch()
        assert not w.ready(name)
        w.act("sign-in", name, answer="yes\n")
        assert w.ready(name) and not (home / ".pending").exists()
        # An earlier Workbench left no marker.
        (home / ".ready").unlink()
        w.act("sign-in", name, answer="yes\n")
        # After a removal that kept the history. The account stays removed until its login is checked.
        (home / ".removed").write_text("keep\nme@example.org\n")
        (w.folder / "fail").write_text(" ".join([tool, *login]))
        w.act("sign-in", name, answer="yes\n", fail=True)
        assert (home / ".removed").exists() and not (home / ".ready").exists()
        (w.folder / "fail").write_text("")
        w.act("sign-in", name, answer="yes\n")
        assert w.ready(name) and not (home / ".removed").exists()
    home = w.accounts / "codex-default"
    for marker in (".pending", ".ready", ".removing"):
        original = (home / marker).read_bytes() if (home / marker).exists() else None
        (home / marker).write_text("x")
        before = w.calls(home.name)
        w.act("sign-in", home.name, fail=True)
        assert w.calls(home.name) == before
        (home / marker).unlink()
        if original is not None:
            (home / marker).write_bytes(original)
    # A first sign-in that did not finish keeps its ID, unless it has a history that can be of another login.
    (w.folder / "fail").write_text("claude auth login")
    w.act("connect", "claude", fail=True)
    (w.folder / "fail").write_text("")
    transcript = w.config("claude-1") / "projects/-dir/one.jsonl"
    transcript.parent.mkdir(parents=True)
    transcript.touch()
    assert w.act("connect", "claude").stdout == "Connected claude-2.\n"


def killed(w):
    """The terminal closes, or the user presses Ctrl-C, while the tool has its login open."""
    lock = w.accounts / "codex-lock"
    for number, stop in enumerate((signal.SIGHUP, signal.SIGINT, signal.SIGTERM, signal.SIGKILL)):
        args = ("sign-in", lock.name) if number else ("connect", "codex", "lock")
        with subprocess.Popen(w.command(*args), cwd=w.project, env=w.env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            until((lock / "waiting").exists, "the login is open")
            child.send_signal(stop)
            # A killed program leaves its tool, which has the pipes.
            if stop != signal.SIGKILL:
                assert child.communicate(timeout=20) == (b"", b"") and child.returncode == 128 + stop
        assert (lock / ".pending").exists() and not w.ready(lock.name)
        (lock / "waiting").unlink()

    # Only one login at a time. A check of the status is short, so a sign-in waits for that.
    (lock / "continue").unlink(missing_ok=True)
    with ThreadPoolExecutor(1) as pool:
        first = pool.submit(w.act, "sign-in", lock.name)
        until((lock / "waiting").exists, "the login is open")
        before = len(w.calls(lock.name))
        assert "Finish signing in" in w.act("sign-in", lock.name, fail=True).stderr
        assert not w.ready(lock.name) and len(w.calls(lock.name)) == before
        (lock / "continue").touch()
        first.result()
    (lock / "slow").touch()
    before = len(w.calls(lock.name))
    with w.run("status", lock.name) as status:
        until(lambda: len(w.calls(lock.name)) > before, "the status is asked")
        (lock / "slow").unlink()
        w.act("sign-in", lock.name)
        status.communicate(timeout=20)
        assert status.returncode == 0

    # Before the login, a stop leaves nothing.
    profile = w.folder / "profile/accounts/claude"
    profile.mkdir(parents=True)
    (profile / "CLAUDE.md").touch()
    (w.root / "setup.json").write_text(f'{{"profile": "{w.folder}/profile"}}')
    before = sorted(w.accounts.iterdir())
    with subprocess.Popen(w.command("connect", "claude"), cwd=w.project, env=w.env, stdin=subprocess.PIPE,
                          stderr=subprocess.PIPE) as child:
        assert b"Which settings" in child.stderr.readline()
        child.send_signal(signal.SIGINT)
        child.communicate(timeout=20)
        assert child.returncode == 130
    assert sorted(w.accounts.iterdir()) == before


def keyring(w):
    """Antigravity can use the login of the system in spite of a private home."""
    w.act("connect", "agy", answer="yes\n")
    ready = w.accounts / "agy-default/.ready"
    override = w.folder / "keyring"
    override.write_text(SIGNED_IN.format("other@example.org"))
    before = w.commands("agy-default")
    assert "different account" in w.act("sign-in", "agy-default", answer="yes\n", fail=True).stderr
    assert w.commands("agy-default") == [*before, ["login", "--status"]] and not (ready.parent / ".pending").exists()
    w.act("sign-in", "agy-default", answer="no\n", fail=True)
    for words in ("guest@@example.org", "a@example.org", "a@example.org).\nSigned in as b@example.org"):
        override.write_text(SIGNED_IN.format(words))
        failed = w.act("connect", "agy", answer="yes\n", fail=True)
        assert ["login"] not in w.commands("agy-1"), failed
        assert not (w.accounts / "agy-1/.ready").exists() and not list(w.accounts.glob(".empty-*"))
    override.unlink()
    # What a check that was killed left there does not matter.
    (w.accounts / ".empty-agy-1/old").mkdir(parents=True)
    w.act("connect", "agy", answer="yes\n")
    assert (w.accounts / "agy-1/.ready").read_text() == "agy-1@example.org" and w.ready("agy-1")
    assert ready.read_text() == "agy-default@example.org" and not list(w.accounts.glob(".empty-*"))
    # The user can choose another login in the sign-in itself. Then the account stays closed.
    tool = w.tools / "agy"
    own = tool.read_text()
    tool.write_text(own.replace("exec ", "").rstrip("\n") + f"""
code=$?
[ "$*" != login ] || echo '{SIGNED_IN.format("other@example.org")}' > "{override}"
exit $code
""")
    assert "different account" in w.act("sign-in", "agy-1", answer="yes\n", fail=True).stderr
    assert not w.ready("agy-1") and (w.accounts / "agy-1/.ready").read_text() == "agy-1@example.org"


def places(w):
    """No account is below a link, where its folder could move, or in the folder of a tool, which another account can use."""
    program = w.program
    (w.folder / "link").symlink_to(w.root.parent)
    w.program = w.folder / "link" / program.relative_to(w.root.parent)
    assert "Invalid link" in w.act("connect", "claude", fail=True).stderr
    w.program = program
    w.env["CODEX_HOME"] = str(w.folder)
    assert "outside provider homes" in w.act("connect", "claude", fail=True).stderr
    del w.env["CODEX_HOME"]
    inside = w.folder / ".claude-work"
    w.root.rename(inside)
    w.program = inside / program.relative_to(w.root)
    assert "outside provider homes" in w.act("connect", "claude", fail=True).stderr
    assert not (inside / "accounts").exists()


def unsafe(w):
    """What makes a home unsafe also stops a sign-in, before the tool runs."""
    w.act("connect", "codex")
    home = w.accounts / "codex-default"
    config, auth = home / ".codex/config.toml", home / ".codex/auth.json"
    before = w.calls(home.name)

    def refused(change, undo):
        change()
        w.act("sign-in", home.name, fail=True)
        undo()

    refused(lambda: auth.chmod(0o644), lambda: auth.chmod(0o600))
    refused(lambda: home.chmod(0o755), lambda: home.chmod(0o700))
    refused(lambda: (home / "link").symlink_to(w.home), (home / "link").unlink)
    refused(lambda: os.link(config, home / "second"), (home / "second").unlink)
    text = config.read_text()
    refused(lambda: config.write_text('cli_auth_credentials_store = "keyring"\n[other]\n' + text), lambda: config.write_text(text))
    assert w.calls(home.name) == before
    # A login that is gone can come back.
    auth.unlink()
    assert not w.ready(home.name)
    w.act("sign-in", home.name)
    assert w.ready(home.name)
    # A tool that keeps its login somewhere else is not connected.
    (w.tools / "grok").write_text("#!/bin/sh\n")
    assert "did not keep its login" in w.act("connect", "grok", fail=True).stderr


if __name__ == "__main__":
    test(first_accounts, stopped, connects, names, stops, killed, keyring, places, unsafe)
