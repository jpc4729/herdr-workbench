"""What the tests of the launcher share: a workspace, the real fzf in a terminal, and fake agents.

As a program, it is each fake agent: it checks how the launcher starts it and logs that."""

import errno
import fcntl
import json
import os
import pty
import re
import select
import shlex
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent))
from install import CLI, PYTHON, account  # noqa: E402

HELPERS = CLI / "helpers"
PARTS = ("accounts", "data", "discovery", "keys", "render", "sessions", "usage")
WORKBENCH = CLI.parent / "bin/workbench"
RENDERER = CLI / "target/release/workbench-render"
THREAD = "01234567-89ab-7def-8123-456789abcdef"
CONVERSATION = "12345678-89ab-4def-8123-456789abcdef"
CODEX_APPROVAL = "--ask-for-approval=on-request"
VARIABLES = {
    "claude": "CLAUDE_CONFIG_DIR",
    "codex": "CODEX_HOME",
    "agy": "GEMINI_HOME",
    "grok": "GROK_HOME",
}


def limits(used, saved):
    """A logged-in .claude.json with limits at used percent, saved at the time saved."""
    resets = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 3600))
    window = {"utilization": used, "resets_at": resets}
    return {
        "oauthAccount": {"accountUuid": "account"},
        "cachedUsageUtilization": {
            "utilization": {"five_hour": window, "seven_day": window},
            "fetchedAtMs": int(saved * 1000),
        },
    }


def transcript(path, cwd, prompt):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {"cwd": str(cwd), "lastPrompt": prompt},
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )


def fake(tool, args):
    if tool in VARIABLES:
        home = Path(os.environ[VARIABLES[tool]]).parent
        assert home.parent.name == "accounts" and home.name.startswith(tool + "-")
        assert (Path.home() == home) == (tool == "agy")
    if tool == "hc" and args == ["ls", "--json"]:
        print(os.environ["WORKBENCH_TEST_TERMINALS"])
        return
    if tool == "herdr-app":
        assert os.environ["HERDR_APP_HOME"] == os.environ["WORKBENCH_TEST_APP_HOME"]
    if tool == "herdr-app" and args == ["ls"]:
        print(os.environ["WORKBENCH_TEST_WINDOW"])
        return
    if tool == "herdr":
        if args == ["agent", "list"]:
            print(os.environ["WORKBENCH_TEST_AGENTS"])
            return
        if args[:2] == ["agent", "read"]:
            return
        assert args[:2] == ["agent", "focus"], args
    if tool == "claude" and args[:2] == ["-p", "/usage"]:
        # The limits refresh of workbench: save new limits, as claude does.
        state = Path(os.environ["CLAUDE_CONFIG_DIR"]) / ".claude.json"
        state.write_text(json.dumps(limits(90, time.time())))
        return
    if tool == "codex" and args == ["app-server"]:
        second = Path(os.environ["CODEX_HOME"]).parent.name == "codex-1"
        for line in sys.stdin:
            request = json.loads(line)
            if request["method"] == "initialize":
                result = {}
            elif request["method"] == "account/rateLimits/read":
                window = {
                    "windowDurationMins": 300,
                    "usedPercent": 81 if second else 42,
                }
                result = {"rateLimits": {"primary": window}}
            elif request["method"] == "account/read":
                result = {"account": {"email": "codex@example.com", "planType": "pro"}}
            elif request["method"] == "thread/list":
                result = {
                    "data": [
                        {
                            "id": THREAD,
                            "cwd": os.environ["WORKBENCH_TEST_CWD"],
                            "updatedAt": int(time.time()),
                            "name": "Team thread" if second else "Known Codex thread",
                        }
                    ]
                }
            else:
                assert request["method"] == "initialized", request
                continue
            print(json.dumps({"id": request["id"], "result": result}), flush=True)
        return
    if tool == "agy" and args[:2] == ["conversations", "list"]:
        assert args[2:] == ["--limit", "0", "--sort", "age"]
        print("ID SIZE MODIFIED STATUS TITLE")
        print(CONVERSATION, "1.2 MB 2026-12-01 07:00 idle Known agy session")
        return
    if tool == "agy" and args == ["usage", "--json"]:
        bucket = {"id": "gemini-5h", "window": "5h", "remaining_fraction": 0.7}
        data = {"groups": [{"buckets": [bucket]}]}
        command = {"name": "usage", "data": data}
        print(json.dumps({"status": "SUCCESS", "command": command}))
        return
    if tool == "agy" and args == ["login", "--status"]:
        print("Signed in as agy@example.com (Google OAuth).")
        return
    if tool == "shell" and args:
        os.execvp("zsh", ["zsh", "-f", *args])
    assert tool in (*VARIABLES, "shell", "herdr", "herdr-app"), tool
    profile = os.environ[VARIABLES[tool]] if tool in VARIABLES else None
    with open(os.environ["WORKBENCH_TEST_LOG"], "a", encoding="utf-8") as log:
        print(json.dumps([tool, os.getcwd(), profile, *args]), file=log)


def run_picker(
    command,
    env,
    args=(),
    key=b"",
    ready=lambda output: True,
    expected_exit=0,
    cwd=None,
    pointer="▌",
    follow_up=(),
):
    """Send key when fzf is ready, then each follow-up key after its preview appears."""
    pid, tty = pty.fork()
    if not pid:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 150, 0, 0))
        if cwd:
            os.chdir(cwd)
        os.execve(command, ["workbench", *args], env)

    output = b""
    deadline = time.monotonic() + 45
    try:
        while time.monotonic() < deadline:
            if key and pointer.encode() in output and ready(output):
                os.write(tty, key)
                key = b""
            elif not key and follow_up and follow_up[0][0] in output:
                assert not Path(env["WORKBENCH_TEST_LOG"]).exists(), (
                    "workbench launched before Enter"
                )
                os.write(tty, follow_up[0][1])
                follow_up = follow_up[1:]
                output = b""
            if not select.select([tty], [], [], 0.05)[0]:
                continue
            try:
                data = os.read(tty, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break
            if not data:
                break
            output += data
        else:
            os.killpg(pid, signal.SIGKILL)
            raise AssertionError((args, output[-600:].decode(errors="replace")))
    finally:
        os.close(tty)
        _, status = os.waitpid(pid, 0)
    assert (
        not key and not follow_up and os.waitstatus_to_exitcode(status) == expected_exit
    ), (
        args,
        status,
        output[-600:].decode(errors="replace"),
    )


def installed(root):
    """A copy of the launcher with its parts, but without the renderer, which only the two pickers need."""
    copy = root / "scripts/installed"
    copy.mkdir()
    for name in (*(f"workbench-{part}.zsh" for part in PARTS), "workbench-codex.py", "workbench-agy.py", "workbench-limits.py"):
        shutil.copy(HELPERS / name, copy / name)
    shutil.copy(RENDERER.with_name("workbench"), copy / "workbench")
    return copy / "workbench", copy / "workbench-render"


def rows(env, owners="claude-work"):
    """Read the picker rows using only the accounts selected by its launcher."""
    run = subprocess.run(
        [
            "zsh",
            "-f",
            "-c",
            'source "$1"; _workbench_projects; _workbench_rows "$src" flat "" "$dirs[@]"',
            "zsh",
            HELPERS / "workbench-data.zsh",
        ],
        env={
            **env,
            "WORKBENCH_BIN": str(WORKBENCH),
            "WORKBENCH_ACCOUNTS": owners,
            "WORKBENCH_CONFIGS": str(account(Path(env["WORKBENCH_ROOT"]), owners)),
        },
        capture_output=True,
        text=True,
        check=True,
    )
    assert not run.stderr, run.stderr
    return [row.split("\t") for row in run.stdout.split("\0") if row]


class World:
    """A workspace with one Claude account and one checkout. `log` has the start of each fake agent."""

    def __init__(self, root):
        os.umask(0o077)
        bin_dir = root / "scripts/bin"
        home = root / "downloads/home"
        # This root is too long for the socket of fzf, so its limits do not refresh. A shorter root does.
        private = root / "downloads" / ("workbench " + "x" * 60)
        checkout = private / "projects/acme/widgets/main"
        nested = checkout / "a folder"
        profile = account(private, "claude-work")
        project = profile / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(checkout))
        tmp = root / "logs" / ("tmp-" + "x" * 104)
        for path in (bin_dir, nested, tmp, home / ".claude"):
            path.mkdir(parents=True, exist_ok=True)
        transcript(project / "claude-id.jsonl", checkout, "Known Claude transcript")
        (profile / ".claude.json").write_text(json.dumps(limits(15, time.time())))
        for tool in (
            "awk",
            "bash",
            "cat",
            "chmod",
            "cmp",
            "cp",
            "dirname",
            "env",
            "fzf",
            "git",
            "head",
            "jq",
            "mkdir",
            "mktemp",
            "mv",
            "rg",
            "rm",
            "stty",
            "tail",
            "touch",
            "zsh",
        ):
            command = shutil.which(tool)
            assert command, f"{tool} is needed for this test"
            (bin_dir / tool).symlink_to(command)
        (bin_dir / "python3").symlink_to(sys.executable)
        log = root / "logs/dispatch"
        # The launcher clears the caller's environment for each provider.
        fake_tool = bin_dir / "claude"
        fake_tool.write_text(
            "#!/bin/sh\n"
            f"export WORKBENCH_TEST_LOG={shlex.quote(str(log))}\n"
            f"export WORKBENCH_TEST_CWD={shlex.quote(str(nested))}\n"
            f'exec {shlex.join([*PYTHON, __file__])} "${{0##*/}}" "$@"\n'
        )
        fake_tool.chmod(0o755)
        (bin_dir / "shell").symlink_to(fake_tool)
        env = {
            "PATH": str(bin_dir),
            "HOME": str(home),
            "TMPDIR": str(tmp),
            "TERM": "xterm-256color",
            "SHELL": str(bin_dir / "shell"),
            "WORKBENCH_ROOT": str(private),
            "WORKBENCH_LAYOUT": "flat",
            "HERDR_APP_HOME": str(home / "unrelated"),
            "WORKBENCH_TEST_APP_HOME": str(private / "herdr-app"),
            "FZF_DEFAULT_OPTS": "--expect=alt-enter",
            "CLAUDE_CONFIG_DIR": "inherited",
            "CODEX_HOME": str(home / ".codex"),
            "WORKBENCH_TEST_LOG": str(log),
        }
        self.root, self.bin, self.home, self.private, self.checkout, self.nested = root, bin_dir, home, private, checkout, nested
        self.profile, self.project, self.fake, self.log, self.env = profile, project, fake_tool, log, env

    def case(
        self,
        want,
        args=(),
        key=b"",
        command=WORKBENCH,
        env=None,
        ready=lambda output: True,
        cwd=None,
        pointer="▌",
        follow_up=(),
    ):
        env = env or self.env

        def loaded(output):
            return not any(Path(env["WORKBENCH_ROOT"]).glob("tmp/*/loading")) and ready(
                output
            )

        run_picker(
            command,
            env,
            args,
            key,
            loaded,
            cwd=cwd,
            pointer=pointer,
            follow_up=follow_up,
        )
        got = (
            [json.loads(line) for line in self.log.read_text().splitlines()]
            if self.log.exists()
            else []
        )
        assert got == [want], got
        self.log.unlink()

    def direct(self, *args, env=None, cwd=None, error=None, command=WORKBENCH):
        run = subprocess.run(
            [command, *args],
            env=env or self.env,
            cwd=cwd or self.home,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        assert run.returncode == (1 if error else 0), run
        assert run.stderr == (f"workbench: {error}\n" if error else ""), run
        return [row.split("\t") for row in run.stdout.splitlines()]


class Here:
    """Two Claude accounts, the one with less usage first, and a session of the other one in a folder of notes."""

    def __init__(self, world):
        root = world.root / "here"
        self.notes = world.root / "downloads/my notes"
        self.notes.mkdir(parents=True)
        self.low, self.high = account(root, "claude-low"), account(root, "claude-high")
        for config, used in ((self.high, 60), (self.low, 20)):
            (config / ".claude.json").write_text(json.dumps(limits(used, time.time())))
        self.saved = self.high / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(self.notes)) / "here-id.jsonl"
        transcript(self.saved, self.notes, "Tidy the notes")
        self.env = {**world.env, "WORKBENCH_ROOT": str(root)}


def test(main):
    with tempfile.TemporaryDirectory(dir=os.environ.get("TEST_TMPDIR")) as scratch:
        main(World(Path(scratch).resolve()))


if __name__ == "__main__":
    fake(sys.argv[1], sys.argv[2:])
