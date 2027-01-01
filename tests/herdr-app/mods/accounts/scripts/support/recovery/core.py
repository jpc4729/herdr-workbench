"""Take the terminals away from Herdr Core, and see which sessions come back. Run it with python3 -I on a Mac with hc.

It uses a Core of its own in a scratch folder, with fake accounts and tools, and ends only that one.
"""

import json
import os
import runpy
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[6]
LABEL = "workbench.session"
# How Herdr Desktop starts a program in a terminal. Its shell stays after the program.
DESKTOP = ["/bin/zsh", "-lic", '"$@"; exec "$0" -li', "/bin/zsh"]
# What each tool gets before the ID of a session that it resumes.
RESUME = {"claude": "--resume", "codex": "resume", "agy": "--conversation", "grok": "--resume"}
REFUSED = "The session that ran here did not come back. "
RAPID = 10  # The Core does not start a program again that it lost within this time.


def wait_for(condition, seconds=30):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        found = condition()
        if found:
            return found
        time.sleep(0.05)
    raise AssertionError("This did not happen in time")


class Trial:
    """A scratch Core, and two accounts of each tool. Each test uses only the first of them."""

    def __init__(self, root):
        self.root, self.tools = root, root / "tools"
        for folder in (self.tools, root / "runs", root / "c"):
            folder.mkdir()
        (self.tools / "hc").symlink_to(shutil.which("hc"))
        # wt runs a session as a child in its own group, so Herdr names wt and not the tool.
        (self.tools / "wt").write_text('#!/bin/sh\n"$@"\n')
        for tool in RESUME:
            shutil.copy(HERE / "tool.py", self.tools / tool)
        for name in (*RESUME, "wt"):
            (self.tools / name).chmod(0o700)
        hc = runpy.run_path(str(REPO / "tests/skills/workbench/hc.py"))
        self.ended, self.core = hc["ended"], hc["Core"](root / "c")
        # The path of the holder has the PID of this test. macOS allows 103 bytes.
        assert len(os.fsencode(root / "c/run/herdr-core" / f"{self.core.session}.holder.00000000.sock")) <= 103
        self.path = f"{self.tools}:/usr/bin:/bin:/usr/sbin:/sbin"
        self.core.env.update(PATH=self.path, SHELL="/bin/zsh", TMPDIR=str(root))

    def prepare(self):
        """Write only after the proof that this Core is not that of the user."""
        self.version = self.core.prove_separate()["version"]
        home = runpy.run_path(str(REPO / "tests/herdr-app/mods/accounts/scripts/support/home.py"))
        self.fixture = home["Fixture"](self.root / "c", True)
        shutil.copyfile(home["SCRIPT"].with_name("search.py"), self.fixture.script.with_name("search.py"))
        self.project = self.fixture.project.rename(self.fixture.home / "example '$(touch BAD); &")
        for name in ("claude-trial", "codex-trial", "codex-gone", "agy-2", "grok-2"):
            self.fixture.add(name)
        for tool in RESUME:
            self.fixture.add(f"{tool}-default")
        # No tool of the user may run. And a terminal can wait before its first command, as with a slow .zshrc.
        (self.fixture.home / ".zshrc").write_text(
            f"path=({self.path.replace(':', ' ')})\nwhile [[ -e ~/hold-$HC_TERMINAL_ID ]]; do sleep 0.05; done\n")

    def session(self, *args):
        return ["/usr/bin/python3", "-ISB", str(self.fixture.script), *args]

    def waiting(self, *args):
        return ["/bin/zsh", "-dfim", str(self.fixture.script.with_name("foreground.zsh")), "/usr/bin/python3", *args]

    def search(self, request):
        done = subprocess.run(["/usr/bin/python3", "-ISB", str(self.fixture.script.with_name("search.py")), json.dumps(request)],
                              env={"PATH": self.path, "HOME": str(self.fixture.home)}, capture_output=True, check=True)
        return json.loads(done.stdout)

    def look(self):
        """What Spaces does: ask which session each terminal has now, and write the labels that changed."""
        rows = [self.core.json("get", row["address"], "--json") for row in self.core.json("ls", "--json")["terminals"]]
        labels = {row["address"]: row["labels"][LABEL] for row in rows if LABEL in row["labels"]}
        live = [{"terminal": row["address"], "pid": row["foreground"]["pid"], "label": labels[row["address"]]}
                for row in rows if row["address"] in labels]
        for pane in self.search({"op": "identify", "live": live})["live"]:
            if pane["label"] != labels[pane["terminal"]]:
                self.core.json("label", pane["terminal"], f"{LABEL}={pane['label']}", "--json")

    def kill(self, *names):
        """End the Core, or the holder of its terminals, at once. Only a process in the scratch folder gets the signal."""
        state = json.loads((self.core.files / "terminals.json").read_text())
        found = {"core": [self.core.json("server", "status", "--json")["pid"]], "holder": [*state["holder_pids"].values()]}
        pids = [pid for name in names for pid in found[name]]
        for pid in pids:
            seen = subprocess.run(["/usr/sbin/lsof", "-a", "-p", str(pid), "-d", "cwd", "-Fn"], capture_output=True, text=True, check=True)
            assert Path(seen.stdout.splitlines()[-1][1:]).resolve().is_relative_to(self.root), f"{pid} is not of this trial"
        for pid in pids:
            os.kill(pid, signal.SIGKILL)
        assert pids and all(map(self.ended, pids))

    def start_core(self):
        self.core.json("server", "status", "--json")

    def close(self):
        """Nothing of the scratch folder may run after the Core."""
        failure = self.core.stop()
        if self.core.left or failure:
            raise RuntimeError(f"Cannot confirm the end of the scratch Core at {self.root}: {failure}")
        wait_for(lambda: str(self.root) not in subprocess.run(["/bin/ps", "-axo", "command="], capture_output=True, text=True, check=True).stdout)
        shutil.rmtree(self.root)


class Terminal:
    """A terminal with a session of this account, and what the fake tool tells of itself."""

    def __init__(self, trial, account, command, folder=None, options=("--no-parent", "--keep")):
        self.trial, self.account = trial, account
        self.address = trial.core.json("run", "--bg", "--json", *options, "--cwd", str(folder or trial.project), "--", *command)["address"]
        wait_for(self.told)

    def told(self):
        log = self.trial.root / "runs" / self.address
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def starts(self):
        """The last that each process told."""
        return list({row["pid"]: row for row in self.told()}.values())

    def say(self, line):
        before = len(self.told())
        self.trial.core.run("send", self.address, line).check_returncode()
        wait_for(lambda: len(self.told()) > before)
        return self

    def row(self):
        return self.trial.core.json("get", self.address, "--json")

    def label(self):
        return self.row()["labels"].get(LABEL)

    def has_shell(self):
        row = self.row()
        return row["pid"] and (row.get("foreground") or {}).get("pid") == row["pid"]

    def screen(self):
        """Without spaces, because the terminal breaks its lines anywhere."""
        return "".join(self.trial.core.run("read", self.address, "--lines", "200").stdout.split())

    def shows(self, text):
        return "".join(text.split()) in self.screen()


def check_back(name, terminal, count):
    """The same session runs again in its account and folder, and is ready for the next loss."""
    wait_for(lambda: len(terminal.starts()) >= count)
    first, tool = terminal.starts()[0], terminal.account.partition("-")[0]
    before, now = terminal.starts()[-2:]
    assert before["session"] and now["args"][-2:] == [RESUME[tool], before["session"]] and now["session"] == before["session"], (name, now)
    assert Path(now["config"]).parent == terminal.trial.fixture.accounts / terminal.account, (name, now)
    assert now["cwd"] == first["cwd"] and not now["token"] and not now["foreground"], (name, now)
    assert terminal.label() == f"{terminal.account}:{now['session']}:{now['pid']}", (name, terminal.label())


def test(trial):
    def start(account, *more):
        return Terminal(trial, account, [*DESKTOP, *more, *trial.session("start", account)])

    def resume(account, other):
        return Terminal(trial, account, [*DESKTOP, *trial.session("resume", account, other.starts()[0]["session"])])

    core = trial.core
    claude = [*DESKTOP, *trial.waiting("start", "claude-trial")]
    back = {
        "Claude Code": Terminal(trial, "claude-trial", claude),
        "Claude Code after /clear": Terminal(trial, "claude-trial", claude),
        "Codex": start("codex-trial"),
        "Antigravity": start("agy-2"),
        "Grok": start("grok-2"),
        "Claude Code in a new worktree": start("claude-trial", "wt"),
        "Codex in a new worktree": start("codex-trial", "wt"),
        "Codex without a shell": Terminal(trial, "codex-trial", trial.session("start", "codex-trial")),
    }
    for name, terminal in back.items():
        now, = terminal.starts()
        assert terminal.label() == f"{terminal.account}::{now['pid']}" and not now["token"] and not now["foreground"], name
        terminal.say("first message")
    back["Claude Code after /clear"].say("/clear").say("second message")

    gone = trial.fixture.home / "gone"
    gone.mkdir()
    quiet = {"an agent that the user ended": start("codex-trial").say("message")}
    ended = quiet["an agent that the user ended"]
    trial.look()
    core.run("send", ended.address, "/exit").check_returncode()
    wait_for(ended.has_shell)
    back["Codex, resumed in another terminal"] = resume("codex-trial", ended)
    twice = start("grok-2").say("message")
    refused = {
        "no message yet": (start("codex-trial"), "Workbench cannot tell which one it was."),
        "the first of two terminals": (twice, "Another terminal had it too."),
        "the second of two terminals": (resume("grok-2", twice), "Another terminal had it too."),
        "no account": (start("codex-gone").say("message"), "There is no account codex-gone."),
        "no folder": (Terminal(trial, "agy-2", [*DESKTOP, *trial.session("start", "agy-2")], gone).say("message"),
                      f"Its folder {gone} is gone."),
        "a line that the user has begun": (start("claude-trial").say("message"), "You had begun to type."),
    }
    command = [*DESKTOP, *trial.session("start", "codex-trial")]
    quiet["a child of another terminal"] = Terminal(trial, "codex-trial", command, options=("--parent", back["Codex"].address, "--keep"))
    unkept = Terminal(trial, "codex-trial", command, options=("--no-parent",))
    for terminal in (quiet["a child of another terminal"], unkept):
        assert terminal.label() is None and terminal.starts()[0]["token"]
        terminal.say("message")

    # The session is also in the other account, as after “Continue in another account…”.
    config = Path(back["Claude Code"].starts()[0]["config"])
    shutil.copytree(config / "projects", trial.fixture.accounts / "claude-default/.claude/projects")

    # Ctrl+Z gives a shell, and the end of that the same process.
    terminal = back["Claude Code"]
    core.run("keys", terminal.address, "ctrl+z").check_returncode()
    wait_for(lambda: terminal.shows("Exit this shell to continue."))
    core.run("keys", terminal.address, "ctrl+d").check_returncode()
    terminal.say("after Ctrl+Z")

    trial.look()
    for name, terminal in back.items():
        now, = terminal.starts()
        assert terminal.label() == f"{terminal.account}:{now['session']}:{now['pid']}", (name, terminal.label())
    assert ended.label() is None, "Another terminal has its session now"
    stay = [*quiet.values(), *(terminal for terminal, _ in refused.values())]

    # Only the Core is lost. The holder keeps the programs.
    trial.kill("core")
    trial.start_core()
    time.sleep(1)
    assert all(len(terminal.starts()) == 1 for terminal in (*back.values(), *stay))
    for terminal in back.values():
        os.kill(terminal.starts()[0]["pid"], 0)

    # All is lost at once, as without power.
    typed = refused["a line that the user has begun"][0]
    hold = trial.fixture.home / f"hold-{typed.address}"
    hold.touch()
    trial.kill("core", "holder")
    (trial.fixture.accounts / "codex-gone").rename(trial.root / "codex-gone")
    shutil.rmtree(gone)
    trial.start_core()
    wait_for(lambda: core.run("keys", typed.address, *"half").returncode == 0)
    hold.unlink()
    for name, terminal in back.items():
        check_back(name, terminal, 2)
    for name, (terminal, why) in refused.items():
        try:
            wait_for(lambda: terminal.shows(REFUSED + why) and terminal.shows("Resume a session…"))
        except AssertionError:
            raise AssertionError(f"{name}: {terminal.screen()}") from None
    for terminal in stay:
        wait_for(terminal.has_shell)
    assert not any(terminal.shows(REFUSED) for terminal in quiet.values())
    assert typed.screen().endswith("half"), typed.screen()

    # An ordinary restart, without a look of Spaces after the last one.
    time.sleep(RAPID)
    core.json("server", "stop", "--json")
    trial.start_core()
    for name, terminal in back.items():
        check_back(name, terminal, 3)
    time.sleep(1)
    assert all(len(terminal.starts()) == 3 for terminal in back.values())
    # The screen is new, so a refusal would be too.
    assert all(len(terminal.starts()) == 1 and not terminal.shows(REFUSED) for terminal in stay)
    assert unkept.row()["state"] == "finished" and not list(trial.root.rglob("BAD"))
    return len(back), len(stay)


def main():
    os.umask(0o077)
    sys.dont_write_bytecode = True
    made = subprocess.run([REPO / "bin/scratch", "r"], cwd=REPO, env=os.environ | {"TMPDIR": "/tmp"},
                          capture_output=True, text=True, check=True, timeout=10)
    root = Path(made.stdout.strip()).resolve()
    for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, lambda n, _: sys.exit(f"Stopped by signal {n}"))
    trial = Trial(root)
    try:
        trial.prepare()
        back, stay = test(trial)
    finally:
        trial.close()
    print(f"hc {trial.version}: {back} sessions came back once after each of two restarts, and {stay} terminals got only a shell")


if __name__ == "__main__":
    main()
