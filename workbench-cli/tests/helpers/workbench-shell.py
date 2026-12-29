"""Start interactive shells with workbench-shell.zsh, in terminals of their own, and see which helper each one runs."""

import os
import select
import shutil
import subprocess as sp
import tempfile
import unittest
from pathlib import Path

CLI = Path(__file__).resolve().parents[2]
ZSHRC = """
unsetopt zle prompt_cr prompt_sp
export ROOT_SHELL=$$
export PATH="$HOME/workbench root/bin:$PATH"
herdr() { return 1 }
source "$HOME/workbench root/bin/workbench-shell.zsh"
PS1='ready> '
"""
# The recovery helper gets the terminal, and its parent is the shell that it restores.
PYTHON = """#!/bin/sh
set -eu
[ -t 0 ] && [ -t 1 ] && [ -t 2 ] && [ "$PPID" = "$ROOT_SHELL" ] || exit 1
[ "$#" -eq 3 ] && [ "$1" = -I ] && [ "$2" = "$HOME/workbench root/bin/workbench-recovery.py" ] || exit 1
echo "$3" >> "$HOME/calls"
if [ "$3" = restore ] && [ -n "${FAIL-}" ]; then
    echo "agent failed" >&2
    exit 42
fi
"""
WORKBENCH = """#!/bin/sh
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
"""


class Shell(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.root = self.home / "workbench root"
        helpers = self.root / "bin"
        helpers.mkdir(parents=True)
        shutil.copyfile(CLI / "helpers/workbench-shell.zsh", helpers / "workbench-shell.zsh")
        (self.home / ".zshrc").write_text(ZSHRC)
        for name, words in (("python3", PYTHON), ("workbench", WORKBENCH)):
            (helpers / name).write_text(words)
            (helpers / name).chmod(0o755)

    def shell(self, *commands, saved=True, native=False, queued=False, **env):
        """The calls of a shell that runs these commands, one at each prompt, and its output."""
        calls = self.home / "calls"
        calls.write_text("")
        record = self.root / "state/workbench/recovery/t1.json"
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
            settings = {"HOME": str(self.home), "PATH": os.environ["PATH"], "HC_SCOPE": "one", "HC_TERMINAL_ID": "t1", **env,
                        "skip_global_compinit": "1"}  # The global zshrc of Ubuntu can ask a question.
            with sp.Popen(args, stdin=tty, stdout=tty, stderr=tty, env=settings, cwd=self.home, start_new_session=True) as shell:
                output = b""
                try:
                    for command in (*commands, "exit 0"):
                        chunk = b""
                        while b"ready> " not in chunk:
                            assert select.select([pane], [], [], 15)[0], (args, output, chunk)
                            chunk += pane.read(4096)
                        output += chunk
                        pane.write(command.encode() + b"\n")
                    assert shell.wait(timeout=15) == 0
                finally:
                    if shell.poll() is None:
                        shell.kill()
        return calls.read_text().splitlines(), output

    def test_first_prompt_restores_the_session(self):
        attempts, output = self.shell("true")
        assert attempts == ["restore", "clear", "clear"], (attempts, output)
        assert self.shell(XDG_STATE_HOME=str(self.home / "custom state"))[0] == ["restore", "clear"]
        assert self.shell(saved=False)[0] == []

    def test_failed_restore_can_run_again(self):
        attempts, output = self.shell("workbench-recover", FAIL="1")
        assert attempts[0:3] == ["restore", "failed", "retry"] and "clear" in attempts[3:], attempts
        assert b"agent failed" in output and b"workbench-recover" in output.split(b"ready> ")[0], output

    def test_other_input_retires_the_record(self):
        assert self.shell(native=True)[0] == ["native", "retire"]
        calls, _ = self.shell(queued=True)
        assert calls[:2] == ["retire", "queued"] and "restore" not in calls

    def test_shell_in_a_shell(self):
        assert self.shell("exec zsh -i")[0] == ["restore", "clear", "retire"]
        assert self.shell("zsh -i", "exit")[0] == ["restore", "clear", "clear"]
        assert self.shell("export HC_SCOPE=two; exec zsh -i")[0].count("restore") == 2

    def test_only_a_terminal_of_herdr_core_restores(self):
        for name in ("SSH_TTY", "SSH_CONNECTION", "SSH_CLIENT", "TMUX", "HERDR_ENV", "HERDR_PANE_ID"):
            assert not self.shell(**{name: "other"})[0], name
        assert not self.shell(HC_SCOPE="")[0]
        assert not self.shell(HC_TERMINAL_ID="")[0]

    def test_workbench_changes_the_folder_of_the_shell(self):
        assert self.shell('workbench; pwd >> "$HOME/calls"', saved=False)[0] == [str(self.root)]
        assert not list(self.root.glob(".workbench-cd.*"))
        calls, _ = self.shell("workbench --desktop", "workbench --login-plist", saved=False, WORKBENCH_CD_FILE="inherited")
        assert calls == ["--desktop", "--login-plist"], calls


if __name__ == "__main__":
    unittest.main()
