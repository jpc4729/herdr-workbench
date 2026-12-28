#!/usr/bin/env -S python3 -I
"""Check that herdr_run.py stops only the processes of its own run. It starts no app and no core."""

import importlib.util
import os
import subprocess as sp
import sys
import tempfile
import threading
import unittest
from argparse import ArgumentTypeError
from pathlib import Path
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[2] / "skills/run-herdr-app/scripts/herdr_run.py"
spec = importlib.util.spec_from_file_location("herdr_run", SCRIPT)
herdr_run = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(herdr_run)

WAIT = "import time; print('ready', flush=True); time.sleep(60)"
# macOS hides the variables of its own programs, such as this child.
PARENT = "import subprocess; subprocess.run(['/bin/sh', '-c', 'echo ready; sleep 60; :'])"


class Runs(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.runs = Path(folder.name).resolve()
        self.run_folder = self.runs / "run-one"
        self.run_folder.mkdir()
        (self.run_folder / ".preview").touch()
        self.mark = f"XDG_STATE_HOME={self.run_folder}/state"
        for name, value in (("RUNS", self.runs), ("call", mock.Mock())):
            patch = mock.patch.object(herdr_run, name, value)
            patch.start()
            self.addCleanup(patch.stop)

    def process(self, code, *args, **variables):
        process = sp.Popen([sys.executable, "-c", code, *args], env={**os.environ, **variables}, stdout=sp.PIPE, text=True)
        self.addCleanup(process.communicate)
        self.addCleanup(process.kill)
        self.assertEqual(process.stdout.readline(), "ready\n")
        return process

    def test_builds_from_this_checkout(self):
        self.assertEqual(herdr_run.REPO, SCRIPT.parents[3])
        self.assertTrue((herdr_run.SOURCE / "package.sh").is_file())

    def test_separate_environment(self):
        with mock.patch.dict(os.environ, {"HC_TERMINAL_ID": "t1", "WORKBENCH_ROOT": "/another"}):
            env = herdr_run.environment(self.run_folder)
        self.assertNotIn("HC_TERMINAL_ID", env)
        self.assertEqual(Path(env["HERDR_APP_HOME"]).parent, Path(env["WORKBENCH_ROOT"]))
        for key in ("HOME", "TMPDIR", "WORKBENCH_ROOT", "HERDR_APP_HOME", "XDG_CONFIG_HOME", "XDG_STATE_HOME"):
            self.assertTrue(Path(env[key]).is_relative_to(self.run_folder))

    @unittest.skipUnless(sys.platform == "darwin", "process ownership uses macOS sysctl")
    def test_stops_only_its_own_processes(self):
        own = self.process(PARENT, XDG_STATE_HOME=f"{self.run_folder}/state")
        named = self.process(WAIT, self.mark)
        quoted = self.process(WAIT, PROMPT=f"stop {self.mark}")
        other = self.process(WAIT, XDG_STATE_HOME=f"{self.runs}/one-more/state")
        found = herdr_run.owned(self.run_folder)
        self.assertIn(own.pid, found)
        self.assertGreater(len(found), 1, "the child without variables counts too")
        self.assertFalse({named.pid, quoted.pid, other.pid} & set(found))
        # Only this test is the parent of the process: reap it, or `ps` still lists it.
        threading.Thread(target=own.wait, daemon=True).start()
        herdr_run.stop(self.run_folder)
        own.wait(5)
        self.assertEqual([p.poll() for p in (named, quoted, other)], [None] * 3)
        self.assertFalse(self.run_folder.exists())

    def test_refuses_other_folders(self):
        self.assertEqual(herdr_run.run_folder(str(self.run_folder)), self.run_folder)
        unmarked = self.runs / "run-unmarked"
        unmarked.mkdir()
        alias = self.runs / "run-alias"
        alias.symlink_to(self.run_folder)
        for folder in (unmarked, alias, self.runs, self.run_folder / "home", self.runs / "gone", Path.home()):
            with self.assertRaises(ArgumentTypeError):
                herdr_run.run_folder(str(folder))


if __name__ == "__main__":
    unittest.main()
