"""Remove an account: what stops it, what stays, and how a removal that stopped at any step goes on."""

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
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

sys.path.append(str(Path(__file__).parent / "support"))
from home import FOLDERS, SESSION
from provider import TOOLS, until
from signins import test

# Runs accounts.py and kills it before its change number N of the disk or start of a program.
KILLED = """
import os, runpy, signal, sys, time
limit, seen = int(sys.argv[1]), 0
def hook(event, args):
    global seen
    writes = event == "open" and args[0] != os.devnull and args[2] & (os.O_WRONLY | os.O_RDWR | os.O_CREAT)
    if writes or event in ("os.remove", "os.rename", "os.mkdir", "os.rmdir", "subprocess.Popen"):
        seen += 1
        if seen == limit:
            os.kill(os.getpid(), signal.SIGKILL)
sys.addaudithook(hook)
time.sleep = lambda _: None
sys.argv = sys.argv[2:]
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def fake(w, name, text):
    (w.tools / name).unlink(missing_ok=True)
    (w.tools / name).write_text(f"#!/bin/sh\n{text}\n")
    (w.tools / name).chmod(0o755)


def system(w):
    """The programs of the system that a removal needs, and a Trash of its own."""
    for tool in ("du", "lsof", "ps"):
        (w.tools / tool).symlink_to(shutil.which(tool))
    w.trash = w.folder / "Trash"
    w.trash.mkdir()
    w.moves = f'exec /bin/mv "$1" "{str(w.trash)}/"'
    fake(w, "trash", w.moves)


def show(w, name):
    return json.loads(w.act("removal", name).stdout)


def refused(w, *args):
    """No account changes, and the refusal is one line."""
    before = tree(w.accounts)
    failed = w.act(*args, fail=True)
    assert tree(w.accounts) == before and not failed.stdout and failed.stderr.count("\n") == 1, (args, failed)
    return failed.stderr


def tree(folder):
    """The calls of the fake tools and the empty tmp folder do not count."""
    return {str(path.relative_to(folder)): (oct(path.lstat().st_mode), path.read_bytes() if path.is_file() else None)
            for path in folder.rglob("*") if path.name not in ("calls", "tmp") and os.access(path, os.R_OK)}


def with_history(w, name):
    home = w.add(name)
    tool = home.name.partition("-")[0]
    file = "projects/-dir/one.jsonl" if tool == "claude" else "sessions/2026/12/31/rollout-a.jsonl"
    (home / FOLDERS[tool] / file).parent.mkdir(parents=True)
    (home / FOLDERS[tool] / file).write_text("{}\n")
    if tool == "claude":
        (home / ".claude/.credentials.json").write_text("{}")
        (home / ".claude/.claude.json").write_text('{"oauthAccount":{"emailAddress":"work@example.org"}}')
    return home, home / FOLDERS[tool] / file


def answers(w):
    """What the window shows before the question, and the answers that are not possible."""
    system(w)
    for args in (("removal",), ("remove", "claude-work"), ("removal", "claude-work", "x"), ("removal", "claude-none"),
                 ("removal", "../private root"), ("removal", "codex"), ("remove", "claude-none", "keep")):
        w.act(*args, fail=True)
    claude, session = with_history(w, "claude-work")
    (session.parent / "one").mkdir()
    (session.parent / "one/agent.jsonl").write_text("{}\n")
    codex, _ = with_history(w, "codex-work")
    (codex / ".codex/archived_sessions").mkdir()
    (codex / ".codex/archived_sessions/rollout-b.jsonl.zst").write_text("{}\n")
    facts = show(w, "claude-work")
    assert re.fullmatch(r"\d+ KB", facts.pop("size")) and facts.pop("seen"), facts
    assert facts == {"status": "ready", "email": "work@example.org", "sessions": 1, "answers": ["keep", "delete"], "users": []}
    assert show(w, "codex-work")["sessions"] == 2
    for answer in ("", "all", "unlink", "Keep"):
        assert "not possible" in refused(w, "remove", "claude-work", answer)
    # A state that nobody can read is no state to guess.
    (claude / ".removing").write_text("")
    for args in (("removal", "claude-work"), ("remove", "claude-work", "keep"), ("remove", "claude-work", "delete")):
        assert "Invalid record" in refused(w, *args)
    (claude / ".removing").unlink()
    # Without a trash command, only the history can stay.
    (w.tools / "trash").unlink()
    assert show(w, "claude-work")["answers"] == ["keep"]
    assert "no trash command" in refused(w, "remove", "claude-work", "delete")


def in_use(w):
    """Whatever has the account open stops the removal, and what cannot be asked does too."""
    system(w)
    claude, session = with_history(w, "claude-work")
    codex, _ = with_history(w, "codex-work")

    @contextmanager
    def held(name, command, **options):
        with subprocess.Popen(command, **options) as user:
            try:
                yield user.pid
                assert "open in" in refused(w, "remove", name, "keep") and "open in" in refused(w, "remove", name, "delete")
            finally:
                user.kill()

    def shows(name, pid):
        until(lambda: [user["pid"] for user in show(w, name)["users"]] == [pid], "the program shows")

    with held("codex-work", ["/bin/sleep", "60"], cwd=codex / ".codex") as pid:
        shows("codex-work", pid)
        assert show(w, "codex-work")["users"] == [{"name": "sleep", "pid": pid}]
        assert f"open in sleep (pid {pid}). Close it" in refused(w, "remove", "codex-work", "keep")
    # macOS ignores capitals in a path, and the list of open files has those of the disk.
    if sys.platform == "darwin":
        program, w.program = w.program, Path(str(w.program).replace("private root", "Private Root"))
        with held("codex-work", ["/bin/sleep", "60"], cwd=codex / ".codex") as pid:
            shows("codex-work", pid)
        w.program = program
    # Claude Code keeps no file open.
    record = claude / ".claude/sessions"
    record.mkdir()
    (record / "99999999.json").write_text("{}")
    with held("claude-work", ["claude", "60"], executable="/bin/sleep", cwd="/") as pid:
        assert show(w, "claude-work")["users"] == []
        (record / f"{pid}.json").write_text("{}")
        assert show(w, "claude-work")["users"] == [{"name": "claude", "pid": pid}]
    # No window has its service for sessions in the background, so the refusal says what ends it.
    with held("claude-work", ["claude daemon", "60"], executable="/bin/sleep", cwd="/") as pid:
        (record / f"{pid}.json").write_text("{}")
        assert show(w, "claude-work")["users"] == [{"name": "claude daemon", "pid": pid}]
        assert "Run claude daemon stop --any in a session of claude-work" in refused(w, "remove", "claude-work", "keep")
    # A tool can run in another program, such as node. Then the record of its start names it, unless another process has that ID now.
    started = w.root / "state/workbench/started"
    started.mkdir(parents=True)
    with held("claude-work", ["/bin/sleep", "60"], cwd="/") as pid:
        for name, users in (("claude-other", []), ("claude-work", [{"name": "claude", "pid": pid}])):
            (started / str(pid)).write_text(f"{name} main\n")
            assert show(w, "claude-work")["users"] == users, name
        os.utime(started / str(pid), (1, 1))
        assert show(w, "claude-work")["users"] == []
        os.utime(started / str(pid))
    # A tool that starts now has nothing open yet. Only its environment names the account.
    source = w.folder / "wait.c"
    source.write_text("#include <unistd.h>\nint main(void) { return sleep(60); }\n")
    for home, variable in ((claude, "CLAUDE_CONFIG_DIR"), (codex, "CODEX_HOME")):
        tool = home.name.partition("-")[0]
        program = w.folder / tool
        # The system hides the environment of its own programs, so a copy of one does not do.
        subprocess.run(["cc", "-o", program, source], check=True)
        for other in (w.home, w.accounts / f"{tool}-work-2"):
            with subprocess.Popen([program], env={variable: str(other / f".{tool}"), "X": "1"}, cwd="/") as user:
                assert show(w, home.name)["users"] == []
                user.kill()
        with held(home.name, [program], env={variable: str(home / f".{tool}"), "X": "1"}, cwd="/") as pid:
            shows(home.name, pid)

    # No list, or one without the program that asks, does not say that nobody is there.
    for tool in ("lsof", "ps"):
        for text in ("exit 1", "exit 0", None):
            if text:
                fake(w, tool, text)
            else:
                (w.tools / tool).unlink()
            for answer in ("keep", "delete"):
                assert f"because {tool} is missing or failed" in refused(w, "remove", "claude-work", answer)
        (w.tools / tool).symlink_to(shutil.which(tool))

    # A session that starts between the first check and the logout. This lsof, which runs between the two, starts it.
    lsof = shutil.which("lsof")
    fake(w, "lsof", f'if [ -e "{w.folder}/one" ]; then\n  cd "{claude}"; /bin/sleep 20 > /dev/null & /bin/sleep 0.5\nfi\n'
                    f': > "{w.folder}/one"; exec "{lsof}" "$@"')
    assert "Nothing was removed" in refused(w, "remove", "claude-work", "delete")
    assert session.exists() and w.commands("claude-work") == []


def late(w):
    """What changes after the logout stops the last step, which would take the folder away."""
    system(w)
    claude, session = with_history(w, "claude-work")
    seen, program, lsof = w.folder / "seen", w.folder / "program", shutil.which("lsof")
    # The third question who has the account open is that of the last step.
    for change, words in ((f'cd "{claude}"; /bin/sleep 20 > /dev/null & echo $! > "{program}"; /bin/sleep 0.5; cd /', "is open in sleep"),
                          (f'/bin/ln -s / "{claude}/.claude/link"', "Unsafe link")):
        seen.write_text("")
        fake(w, "lsof", f'echo >> "{seen}"; if [ "$(/usr/bin/wc -l < "{seen}")" -eq 3 ]; then {change}; fi; exec "{lsof}" "$@"')
        failed = w.act("remove", "claude-work", "delete", fail=True).stderr
        assert words in failed and "Finish the removal" in failed, failed
        assert session.exists() and not list(w.trash.iterdir())
        if program.exists():
            os.kill(int(program.read_text()), signal.SIGKILL)
            program.unlink()
    fake(w, "lsof", f'exec "{lsof}" "$@"')
    (claude / ".claude/link").unlink()
    w.act("remove", "claude-work", "delete")
    assert not claude.exists()
    # The folder of another account takes the place of this one before the logout.
    (claude, _), (other, _) = (with_history(w, f"claude-{name}") for name in ("work", "other"))
    fake(w, "lsof", f'[ -L "{claude}/.claude" ] || {{ /bin/mv "{claude}/.claude" "{claude}/own"; /bin/ln -s "{other}/.claude" "{claude}/.claude"; }}; exec "{lsof}" "$@"')
    before = w.commands("claude-other")
    w.act("remove", "claude-work", "delete", fail=True)
    assert w.commands("claude-other") == before and (other / ".claude/.credentials.json").exists()
    (claude / ".claude").unlink()
    (claude / "own").rename(claude / ".claude")
    fake(w, "lsof", f'exec "{lsof}" "$@"')
    # Another window gave the name to another login while the question was open.
    seen = show(w, "claude-other")["seen"]
    assert "another account" in w.act("remove", "claude-other", "delete", f"{seen}x", fail=True).stderr and other.exists()
    # Or to a new account of the same login.
    shutil.copytree(other, w.accounts / "copy", symlinks=True)
    other.rename(w.folder / "before")
    (w.accounts / "copy").rename(other)
    assert "another account" in w.act("remove", "claude-other", "delete", seen, fail=True).stderr and other.exists()
    w.act("remove", "claude-other", "delete", show(w, "claude-other")["seen"])
    assert not other.exists()


def links(w):
    """What is not the account's own folder never goes away."""
    system(w)
    claude, _ = with_history(w, "claude-work")
    target = claude.rename(w.home / "elsewhere")
    claude.symlink_to(target)
    for answer in ("keep", "delete"):
        refused(w, "remove", "claude-work", answer)
    claude.unlink()
    target.rename(claude)
    config = (claude / ".claude").rename(w.home / "config")
    (claude / ".claude").symlink_to(config)
    refused(w, "remove", "claude-work", "delete")
    (claude / ".claude").unlink()
    config.rename(claude / ".claude")
    # A link deeper in the folder goes to the Trash as a link, and a handoff that is a link stays.
    own = w.home / "own"
    own.mkdir()
    (own / "account").write_text("claude-work\n")
    (claude / ".claude/projects/link").symlink_to(own)
    handoffs = w.root / "state/workbench/handoffs"
    handoffs.mkdir(parents=True)
    (handoffs / SESSION).symlink_to(own)
    warned = w.act("remove", "claude-work", "delete").stderr
    assert "Could not delete all handoffs" in warned and (own / "account").exists() and (handoffs / SESSION).is_symlink()
    assert (w.trash / "claude-work/.claude/projects/link").is_symlink() and not claude.exists()
    # Nothing goes through a link above the handoffs, and a file that Workbench did not write there stays.
    (handoffs / SESSION).unlink()
    copy = handoffs / SESSION
    copy.mkdir()
    (copy / "account").write_text("codex-work\n")
    (copy / "notes.md").touch()
    for number, at in enumerate((handoffs, w.home / "handoffs")):
        if number:
            handoffs.rename(at).joinpath(SESSION, "notes.md").unlink()
            (at / SESSION / "handoff.md").touch()
            handoffs.symlink_to(at)
            shutil.rmtree(w.trash / "codex-work")
        before = sorted((at / SESSION).iterdir())
        with_history(w, "codex-work")
        warned = w.act("remove", "codex-work", "delete").stderr
        assert ("must be your own directory" if number else "Could not delete all handoffs") in warned, warned
        assert sorted((at / SESSION).iterdir()) == before


def stops(w):
    """A removal that is killed before any step goes on with its answer, and keeps the history until the last step."""
    system(w)
    # Only the files of the removal itself, because a list of all takes most of the time of this test.
    fake(w, "lsof", f'exec "{shutil.which("lsof")}" -nPw -p $PPID -Ffn')
    handoffs = w.root / "state/workbench/handoffs"

    def killed(job):
        name, answer, step = job
        home, session = with_history(w, name)
        copy = handoffs / str(uuid4())
        copy.mkdir(parents=True)
        for file in ("account", "handoff.md", "transcript.md"):
            (copy / file).write_text(f"claude-other\n{name}")
        command = [sys.executable, "-ISB", "-c", KILLED, str(step), str(w.program), "remove", name, answer]
        done = subprocess.run(command, cwd=w.project, env=w.env, capture_output=True, text=True, timeout=60, check=False)
        assert done.returncode in (0, -signal.SIGKILL), (job, done)
        if done.returncode:
            here = session if home.exists() else w.trash / session.relative_to(w.accounts)
            assert here.exists(), (job, "the history is there")
            if home.exists():
                status = show(w, name)["status"]
                # Before the marker, nothing changed. After it, only this removal can go on.
                if status == "ready":
                    assert w.ready(name) and "logout" not in str(w.commands(name)), job
                elif status == "removing":
                    assert not w.ready(name) and show(w, name)["answers"] == [answer]
                    other = {"keep": "delete", "delete": "keep"}[answer]
                    assert f"with the answer {answer}" in w.act("remove", name, other, fail=True).stderr
                    assert "Finish the removal" in w.act("sign-in", name, fail=True).stderr
                else:
                    assert (status, answer) == ("removed", "keep"), job
                w.act("remove", name, answer)
        if answer == "keep":
            facts = show(w, name)
            assert session.exists() and facts["status"] == "removed" and facts["answers"] == ["delete"] and copy.exists(), job
            assert facts["email"] == ("work@example.org" if name.startswith("claude") else "")
            assert not (home / ".ready").exists() and not (home / ".removing").exists()
        else:
            assert not home.exists() and (w.trash / session.relative_to(w.accounts)).exists(), job
            # An empty folder can stay.
            assert not list(copy.glob("*")), job
        assert not [path for path in (home, w.trash / name) for path in path.glob("*/.credentials.json")], job
        return done.returncode

    with ThreadPoolExecutor(6) as pool:
        for tool, answer in (("claude", "keep"), ("codex", "delete")):
            codes = list(pool.map(killed, [(f"{tool}-{answer}-{step}", answer, step) for step in range(1, 31)]))
            assert codes[-1] == 0 and codes.count(-signal.SIGKILL) >= 10, codes


def stopped(w):
    """A signal before the logout takes the marker back. After that, the removal goes on without its window."""
    system(w)
    claude, session = with_history(w, "claude-work")
    # The first check, just after the marker, waits for this file.
    go = w.folder / "go"
    fake(w, "lsof", f'while [ ! -e "{go}" ]; do /bin/sleep 0.05; done; exec "{shutil.which("lsof")}" "$@"')
    for number in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM):
        with subprocess.Popen(w.command("remove", "claude-work", "delete"), env=w.env, stdout=subprocess.DEVNULL,
                              stderr=subprocess.PIPE, text=True) as removal:
            until((claude / ".removing").exists, "the removal starts")
            assert stat.S_IMODE((claude / ".removing").stat().st_mode) == 0o600
            assert not w.ready("claude-work")
            assert "removing this account first" in w.act("sign-in", "claude-work", fail=True).stderr
            assert "removing this account first" in w.act("remove", "claude-work", "keep", fail=True).stderr
            removal.send_signal(number)
            go.touch()
            assert "Nothing was removed" in removal.communicate(timeout=30)[1]
        assert removal.returncode == 1 and not (claude / ".removing").exists() and w.ready("claude-work")
        go.unlink()
    assert ["auth", "logout"] not in w.commands("claude-work")

    # The logout is done when the window goes.
    go.touch()
    fake(w, "trash", f'kill -HUP $PPID; {w.moves}')
    w.act("remove", "claude-work", "delete")
    assert not claude.exists() and (w.trash / session.relative_to(w.accounts)).exists()
    fake(w, "trash", w.moves)

    # Accounts, opened again during a removal, waits for its end. The removal goes on when nobody reads its warnings.
    claude, session = with_history(w, "claude-next")
    (claude / ".cache/workbench/claude-next").mkdir(parents=True)
    go.unlink()
    # One that never ran is no wait, and neither is one that stopped.
    w.act("wait", "claude-next")
    refused(w, "wait", "../claude-next")
    reader, writer = os.pipe()
    os.close(reader)
    with subprocess.Popen(w.command("remove", "claude-next", "keep"), env=w.env, stdin=subprocess.DEVNULL, stdout=writer,
                          stderr=writer) as removal:
        os.close(writer)
        until((claude / ".removing").exists, "the removal starts")
        with subprocess.Popen(w.command("wait", "claude-next"), env=w.env) as waiter:
            lock = w.root / "state/workbench/removals/claude-next.lock"
            until(lambda: subprocess.run(["lsof", "-a", "-p", str(waiter.pid), lock], capture_output=True, check=False).returncode == 0,
                  "Accounts opens the lock")
            assert removal.poll() is None and waiter.poll() is None
            go.touch()
            assert removal.wait(30) == 0 and waiter.wait(30) == 0
    assert (claude / ".removed").exists() and not (claude / ".removing").exists() and session.exists()


def logout(w):
    """The login goes for sure, or the removal does not go on."""
    system(w)
    claude, session = with_history(w, "claude-work")
    (w.folder / "fail").write_text("claude auth logout")
    failed = w.act("remove", "claude-work", "keep", fail=True).stderr
    assert "login of claude-work is still there" in failed and "Finish the removal" in failed
    assert (claude / ".ready").exists() and (claude / ".removing").read_text() == "keep\nwork@example.org\n"
    # A tool that does not say who is signed in proves nothing.
    (w.folder / "fail").write_text("claude auth status --json")
    assert "still there" in w.act("remove", "claude-work", "keep", fail=True).stderr
    (w.folder / "fail").write_text("")
    # Nor does its word, while the file with the login is there.
    codex, _ = with_history(w, "codex-work")
    (w.folder / "fail").write_text("codex logout")
    (codex / "logged-out").touch()
    assert "still there" in w.act("remove", "codex-work", "keep", fail=True).stderr and (codex / ".codex/auth.json").exists()
    (w.folder / "fail").write_text("")
    # Nor does a Keychain that is locked.
    fake(w, "security", "exit 36")
    assert "still there" in w.act("remove", "claude-work", "keep", fail=True).stderr

    # The parts of a large login in the Keychain go, and those of another account stay.
    items = w.folder / "items"
    fake(w, "security", f"""case $1 in
find-generic-password) /usr/bin/grep -qxF -- "$3" "{items}" || exit 44;;
delete-generic-password) /usr/bin/grep -vxF -- "$3" "{items}" > "{items}.new"; /bin/mv "{items}.new" "{items}";;
esac""")
    key = hashlib.sha256(os.fsencode(claude / ".claude")).hexdigest()[:8]
    main = f"Claude Code-credentials-{key}"
    items.write_text(f"{main}\n{main}-overflow-a\nClaude Code-credentials-other\n")
    # The main one is there, so the logout failed and its parts stay.
    assert "still there" in w.act("remove", "claude-work", "keep", fail=True).stderr and f"{main}-overflow-a" in items.read_text()
    items.write_text(f"{main}-overflow-a\nClaude Code-credentials-other\n")
    (claude / ".claude/.claude.json").write_text("{}")
    usage = claude / ".cache/workbench/claude-work"
    usage.parent.mkdir(parents=True)
    usage.touch()
    w.act("remove", "claude-work", "keep")
    assert items.read_text() == "Claude Code-credentials-other\n" and not usage.exists() and session.exists()
    facts = show(w, "claude-work")
    assert [facts["status"], facts["email"], facts["answers"]] == ["removed", "work@example.org", ["delete"]]
    before = w.commands("claude-work")
    w.act("remove", "claude-work", "keep")
    assert w.commands("claude-work") == before, "it is removed already"

    # A sign-in brings it back. One that stopped at its very end left a login, which a removal takes away.
    w.act("sign-in", "claude-work")
    assert w.ready("claude-work") and session.exists()
    (claude / ".removed").touch()
    assert show(w, "claude-work")["answers"] == ["keep", "delete"]
    w.act("remove", "claude-work", "keep")
    assert w.commands("claude-work").count(["auth", "logout"]) == before.count(["auth", "logout"]) + 1
    assert not (claude / ".ready").exists() and show(w, "claude-work")["status"] == "removed"

    # A Trash that does nothing leaves a removal that can go on.
    fake(w, "trash", "exit 0")
    assert "Could not move" in w.act("remove", "claude-work", "delete", fail=True).stderr and session.exists()
    assert show(w, "claude-work")["status"] == "removing"
    fake(w, "trash", w.moves)
    w.act("remove", "claude-work", "delete")
    assert not claude.exists() and (w.trash / session.relative_to(w.accounts)).exists()

    # The login of a first sign-in that did not finish goes away too.
    (w.folder / "fail").write_text("claude auth status --json")
    w.act("connect", "claude", fail=True)
    (w.folder / "fail").write_text("")
    w.act("remove", "claude-default", "keep")
    assert ["auth", "logout"] in w.commands("claude-default")


def usage(w):
    """Insights counts the logs of an account before they go, if the user has it, and its failure stops nothing."""
    system(w)
    asked, saved = w.folder / "asked", w.root / "state/workbench/insights/usage.json"
    program = w.program.parents[2] / "workbench-prompt-insights/scripts/insights.py"
    program.parent.mkdir(parents=True)
    program.write_text(f"import sys\nfrom pathlib import Path\nready = Path({str(w.accounts)!r}).glob('*/.ready')\n"
                       f"Path({str(asked)!r}).write_text(f'{{sys.argv[1]}} {{len(list(ready))}}')\nsys.exit(len(sys.argv[1]) - 7)\n")
    for name in ("codex-one", "codex-two", "codex-three"):
        with_history(w, name)
    w.act("remove", "codex-one", "delete")
    assert not asked.exists(), "without saved totals there is nothing to go on with"
    saved.parent.mkdir(parents=True, mode=0o700)
    saved.write_text("{}")
    w.act("remove", "codex-two", "keep")
    assert asked.read_text() == "refresh 2", "a later removal of the logs cannot count them"
    asked.unlink()
    w.act("remove", "codex-two", "delete")
    assert not asked.exists(), "Insights does not read it any more"
    w.act("remove", "codex-three", "delete")
    assert asked.read_text() == "refresh 1", "the account was still there"
    with_history(w, "codex-four")
    program.write_text("raise SystemExit(1)")
    assert "Insights could not count" in w.act("remove", "codex-four", "delete").stderr
    assert not (w.accounts / "codex-four").exists()


def copies(w):
    """What new sessions got from the account, and its own Codex server."""
    system(w)
    codex, session = with_history(w, "codex-work")
    handoffs = w.root / "state/workbench/handoffs"
    kept = "c" * 8 + SESSION[8:]
    for key, names in ((SESSION, "codex-work"), ("d" * 8 + SESSION[8:], "claude-work\ncodex-work"), (kept, "claude-work"),
                       ("e" * 8 + SESSION[8:], None)):
        (handoffs / key).mkdir(parents=True)
        if names:
            (handoffs / key / "account").write_text(names)
    if sys.platform == "linux":
        # A copy of cat stands in for the server.
        server = codex / ".codex/packages/standalone/codex"
        server.parent.mkdir(parents=True)
        shutil.copy(shutil.which("cat"), server)
        os.mkfifo(w.folder / "app-server")
        with subprocess.Popen([server, "app-server", "listen"], cwd=w.folder) as daemon:
            (codex / "daemon").write_text(str(daemon.pid))
            assert show(w, "codex-work")["users"] == []
            # Reap it, as the system does for a real background server.
            with ThreadPoolExecutor(1) as pool:
                ended = pool.submit(daemon.wait, 20)
                w.act("remove", "codex-work", "delete")
                ended.result()
    else:
        w.act("remove", "codex-work", "delete")
    assert not codex.exists() and sorted(path.name for path in handoffs.iterdir()) == [kept, "e" * 8 + SESSION[8:]]
    assert (w.trash / session.relative_to(w.accounts)).exists() and not (w.trash / "codex-work/.codex/auth.json").exists()
    w.act("removal", "codex-work", fail=True)
    w.act("connect", "codex", "work")


def linked(w):
    """A folder of the user stays as it is, with its login. Only the record moves aside, also a second time."""
    system(w)
    own = w.home / ".codex"
    own.mkdir()
    for number in range(2):
        home = w.add("codex-default", linked=own)
        (home / "options.json").write_text('["--search"]')
        (own / "plugins/cache").mkdir(parents=True, exist_ok=True)
        before = tree(own)
        facts = show(w, "codex-default")
        assert [facts["answers"], facts["users"], facts["size"]] == [["unlink"], [], ""]
        for answer in ("keep", "delete"):
            assert "your own folder" in refused(w, "remove", "codex-default", answer)
        w.act("remove", "codex-default", "unlink")
        aside = w.root / "state/workbench/removals" / ("codex-default.1" if number else "codex-default")
        assert tree(own) == before and not home.exists() and (aside / "options.json").exists()
    assert not list(w.trash.iterdir()) and not (own.parent / "calls").exists() or "logout" not in (own.parent / "calls").read_text()


def never_signed_in(w):
    """Workbench logs Antigravity and Grok out of nothing, so it removes only an account that has nothing to lose."""
    system(w)
    module = w.module("removal")
    for tool, login in (("agy", "antigravity-cli/antigravity-oauth-token"), ("grok", "auth.json")):
        name, answer = f"{tool}-default", "yes\n"
        home, config = w.accounts / name, w.config(name)
        (w.folder / "fail").write_text(f"{tool} login")
        w.act("connect", tool, answer=answer, fail=True)
        # What the tools write at any start is no reason to keep the folder.
        (config / "logs/sessions").mkdir(parents=True)
        (config / "logs/unified.jsonl").touch()
        assert [show(w, name)[key] for key in ("status", "answers")] == ["pending", ["delete"]]
        assert "not possible" in refused(w, "remove", name, "keep")

        # A login can be there when only the check after it failed, and Workbench does not end it.
        for place in (login, *(f"{place}/one/file" if "." not in place else place for place in module.SESSIONS[tool])):
            path = config / place
            path.parent.mkdir(parents=True, exist_ok=True)
            path.touch()
            for args in (("removal", name), ("remove", name, "delete")):
                message = refused(w, *args)
                assert str(path) in message and str(home) in message, message
            path.unlink()
            path.symlink_to("nowhere")
            if path.parent != config:
                refused(w, "remove", name, "delete")
            path.unlink()
        # A folder that cannot be read can have a session.
        closed = path.parent
        closed.chmod(0)
        try:
            assert f"Cannot read {closed}" in refused(w, "remove", name, "delete")
        finally:
            closed.chmod(0o700)
        # A sign-in can end after the first check. This lsof, which runs between the two, ends it.
        fake(w, "lsof", f': > "{config / login}"\nexec "{shutil.which("lsof")}" "$@"')
        late = w.act("remove", name, "delete", fail=True).stderr
        assert "Nothing was removed" in late and str(config / login) in late and not (home / ".removing").exists(), late
        (config / login).unlink()
        fake(w, "lsof", f'exec "{shutil.which("lsof")}" "$@"')

        # A removal that stopped goes on, and no sign-in starts before that.
        fake(w, "trash", "exit 0")
        assert "Could not move" in w.act("remove", name, "delete", fail=True).stderr
        assert [show(w, name)[key] for key in ("status", "answers")] == ["removing", ["delete"]]
        assert "Finish the removal" in w.act("sign-in", name, answer=answer, fail=True).stderr
        fake(w, "trash", w.moves)
        w.act("remove", name, "delete")
        assert not home.exists() and "logout" not in (w.trash / name / "calls").read_text()

        # A finished account stays, also when a later sign-in fails.
        (w.folder / "fail").write_text("")
        w.act("connect", tool, answer=answer)
        for command in (None, TOOLS[tool][0]):
            if command:
                (w.folder / "fail").write_text(" ".join([tool, *command]))
                w.act("sign-in", name, answer=answer, fail=True)
            for args in (("removal", name), ("remove", name, "delete")):
                assert "can remove only" in refused(w, *args)


if __name__ == "__main__":
    test(answers, in_use, late, links, stops, stopped, logout, usage, copies, linked, never_signed_in)
