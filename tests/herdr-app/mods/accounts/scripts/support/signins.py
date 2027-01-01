"""An empty home, accounts.py as scripts/pack-layout puts it there, and the fake tools of provider.py."""

import json
import os
import pty
import shlex
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).parent))
from home import FOLDERS, Fixture
from provider import TOOLS


class World(Fixture):
    """`fail` names the command of a fake tool that fails. Each tool logs its calls in the folder of its account."""

    def __init__(self, folder, standard=False):
        super().__init__(folder, standard)
        self.folder = folder
        self.program = self.script.with_name("accounts.py")
        (folder / "fail").touch()
        for tool in TOOLS:
            command = shlex.join([sys.executable, "-IS", str(Path(__file__).with_name("provider.py")), str(folder)])
            (self.tools / tool).write_text(f'#!/bin/sh\nexec {command} "${{0##*/}}" "$@"\n')
        self.env = {
            "PATH": str(self.tools), "HOME": str(self.home), "TMPDIR": str(folder), "GH_TOKEN": "kept", "SSH_AUTH_SOCK": "agent",
            "XDG_CACHE_HOME": str(self.home / ".cache"), "CLAUDE_CONFIG_DIR": str(self.home / ".claude"),
            **{key: "inherited" for key in ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY",
                                            "GOOGLE_APPLICATION_CREDENTIALS", "CLAUDECODE", "WORKBENCH_HERD_CONFIG")},
        }

    def command(self, *args):
        return [sys.executable, "-ISB", self.program, *args]

    def act(self, *args, answer="", fail=False):
        """Run accounts.py. The start of a refusal and its one line are the same for each action."""
        done = subprocess.run(self.command(*args), cwd=self.project, env=self.env, input=answer, text=True,
                              capture_output=True, timeout=60, check=False)
        assert done.returncode == int(fail), (args, done)
        if fail:
            *_, last = done.stderr.splitlines()
            assert "workbench: " in last and "Traceback" not in done.stderr, done
        return done

    def ready(self, name):
        """If a session of this account can start."""
        with self.run("ready", name) as child:
            _, err = child.communicate(timeout=30)
        assert child.returncode == 0 and not err or child.returncode == 1 and err.startswith("workbench: "), err
        return child.returncode == 0

    def waits(self, *args, answer=""):
        """Run it as the program of a terminal, which closes with it, up to its wait for Enter."""
        master, slave = pty.openpty()
        with subprocess.Popen(self.command(*args), cwd=self.project, env=self.env, stdin=slave,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True) as process:
            try:
                os.close(slave)
                os.write(master, answer.encode())
                shown = ""
                while "Press Enter to close." not in shown:
                    line = process.stdout.readline()
                    assert line, f"the terminal closed after: {shown}"
                    shown += line
                assert process.poll() is None, shown
                os.write(master, b"\n")
                return process.wait(30), shown
            finally:
                process.kill()
                os.close(master)

    def config(self, name):
        return self.accounts / name / FOLDERS[name.partition("-")[0]]

    def calls(self, name):
        log = self.accounts / name / "calls"
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def commands(self, name):
        return [call[1] for call in self.calls(name)]


def test(*parts):
    """Give each part its own world, at the same time, because they mostly wait for programs."""
    os.umask(0o077)

    def alone(part):
        with tempfile.TemporaryDirectory() as tmp:
            # The root has a space and a quote.
            folder = Path(tmp).resolve() / "it's here"
            folder.mkdir()
            part(World(folder))

    with ThreadPoolExecutor() as pool:
        list(pool.map(alone, parts))
