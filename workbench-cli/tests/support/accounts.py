"""What the tests of the accounts share: an empty home, the launcher, and fake tools that sign in and out.

As a program, it is each fake tool."""

import json
import os
import pty
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent))
from install import CLI, PYTHON  # noqa: E402

THREAD = "01234567-89ab-7def-8123-456789abcdef"
TOOLS = {
    "claude": (["auth", "login"], ["auth", "status", "--json"], "CLAUDE_CONFIG_DIR"),
    "codex": (["login"], ["login", "status"], "CODEX_HOME"),
    "agy": (["login"], ["login", "--status"], "GEMINI_HOME"),
    "grok": (["login"], ["whoami", "--format", "json"], "GROK_HOME"),
}


def provider(root, tool, args):
    # The tool folder is .claude in this folder, unless it is the default one.
    config = os.environ.get(TOOLS[tool][2])
    home = Path(config).parent if config else Path.home()
    with (home / "calls").open("a") as log:
        print(json.dumps([tool, args, os.getcwd(), dict(os.environ)]), file=log)
    if (root / "fail").read_text() == " ".join([tool, *args]):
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
            deadline = time.monotonic() + 30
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
            time.sleep(25)
        override = root / "keyring"
        if override.exists():
            print(override.read_text(), file=sys.stderr)
        elif (home / "signed-in").exists() and (root / "fail").read_text() == "agy check":
            sys.exit(2)  # only the check after the login fails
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
                            "cwd": str(root / "any folder"),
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
        [CLI / "target/release/workbench", *args],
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
            return process.wait(30), shown
        finally:
            process.kill()
            os.close(master)


class World:
    """`fail` names the command of a fake tool that fails. Each tool logs its calls in the folder of its account."""

    def __init__(self, root):
        home = root / "personal"
        base = root / "private workbench"
        tools = root / "bin"
        notes = root / "any folder"
        for folder in (home, tools, notes):
            folder.mkdir()
        (root / "fail").touch()
        for tool in TOOLS:
            exe = tools / tool
            exe.write_text(
                f'#!/bin/sh\nexec {shlex.join([*PYTHON, __file__, str(root)])} "${{0##*/}}" "$@"\n'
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
        self.root, self.home, self.base, self.tools, self.notes, self.env = root, home, base, tools, notes, env

    def run(self, *args, answer="", error=False):
        result = subprocess.run(
            [CLI / "target/release/workbench", *args],
            cwd=self.notes,
            env=self.env,
            input=answer,
            text=True,
            capture_output=True,
            timeout=30,
            check=False,
        )
        assert result.returncode == int(error), result
        return result

    @staticmethod
    def calls(profile):
        return [
            json.loads(line) for line in (profile / "calls").read_text().splitlines()
        ]

    def workspace(self):
        self.env["WORKBENCH_ROOT"] = str(self.base)
        self.run("--init-root")


def test(*parts):
    """Give each part its own world, at the same time, because they mostly wait for programs."""
    def alone(part):
        with tempfile.TemporaryDirectory(dir=CLI / "target") as tmp:
            part(World(Path(tmp).resolve()))

    with ThreadPoolExecutor() as pool:
        list(pool.map(alone, parts))


if __name__ == "__main__":
    provider(Path(sys.argv[1]), sys.argv[2], sys.argv[3:])
