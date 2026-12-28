"""Run recipe.py of the verify-recipe skill in a scratch Workbench installation and repo."""

import os
import shutil
import stat
import subprocess as sp
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "skills/my-skills/verify-recipe/scripts/recipe.py"
NONE = "This repo has no verify recipe.\n"


class Recipe(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.app = self.home / "herdr-app"
        self.script = self.home / "skills/verify-recipe/scripts/recipe.py"
        self.script.parent.mkdir(parents=True)
        shutil.copy(SCRIPT, self.script)
        self.repo = self.home / "my répo (1)"
        self.app.mkdir()
        self.repo.mkdir()
        # A managed provider has a private HOME. The script finds its installation without the environment.
        account = self.home / "accounts/claude-work"
        account.mkdir(parents=True)
        self.env = {"HOME": str(account), "PATH": os.environ["PATH"], "HERDR_APP_HOME": str(self.home / "wrong"), "GIT_CONFIG_NOSYSTEM": "1"}
        self.git("init", "-q", "-b", "main")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one")

    def git(self, *args):
        return sp.check_output(["git", "-C", self.repo, *args], env=self.env, text=True).strip()

    def run_(self, *args, text="", cwd=None, code=0):
        done = sp.run([sys.executable, "-I", str(self.script), *args], input=text, env=self.env, cwd=cwd or self.repo,
                      capture_output=True, text=True, timeout=30, check=False)
        self.assertNotIn("Traceback", done.stderr)
        self.assertEqual(done.returncode, code, done.stderr)
        return done.stdout if code == 0 else done.stderr

    def files(self):
        return list((self.app / "data/verify-recipes").iterdir())

    def test_all_worktrees_share_a_private_file_outside_the_repo(self):
        self.assertEqual(self.run_("show"), NONE)
        self.run_("save", text="1. Start it.\n")
        self.git("worktree", "add", "-q", "-b", "two", str(self.home / "two"))
        (self.repo / "src").mkdir()
        for folder in (self.repo, self.repo / "src", self.home / "two"):
            self.assertEqual(self.run_("show", cwd=folder), "1. Start it.\n")
        self.assertEqual(self.git("status", "--porcelain"), "")
        (file,) = self.files()
        self.assertEqual([stat.S_IMODE(path.stat().st_mode) for path in (file, file.parent)], [0o600, 0o700])
        # herdr-app-repo-checks.mjs expects the same name from the panel.
        self.assertTrue(file.name.endswith("%2Fmy%20r%C3%A9po%20(1)%2F.git.md"), file.name)

    def test_only_replace_changes_the_text_of_the_user(self):
        self.run_("save", text="mine")
        self.assertIn("has a recipe", self.run_("save", text="other", code=1))
        self.assertEqual(self.run_("show"), "mine\n")
        shown = sp.run([sys.executable, "-I", str(self.script), "show"], env=self.env, cwd=self.repo, capture_output=True, text=True, check=True)
        version = shown.stderr.removeprefix("Version: ").strip()
        # The user saves an edit in the panel while the agent works on the shown text.
        (file,) = self.files()
        file.write_text("edited")
        self.assertIn("keep the user's edits", self.run_("save", "--replace", version, text="other", code=1))
        self.assertEqual(self.run_("show"), "edited\n")
        file.write_text("mine")
        self.run_("save", "--replace", text="other", code=1)
        self.run_("save", "--replace", version, text="other")
        self.assertEqual(self.run_("show"), "other\n")
        # The user emptied it in the panel.
        self.files()[0].write_text(" \n")
        self.assertEqual(self.run_("show"), NONE)
        self.run_("save", text="new")
        self.assertEqual(len(self.files()), 1, "no work file stays")

    def test_errors_save_nothing(self):
        self.run_("save", text=" \n", code=1)
        self.run_("save", text="x" * (64 * 1024 + 1), code=1)
        self.run_("save", text="x", cwd=self.home, code=1)
        self.run_("delete", code=1)
        self.assertFalse((self.app / "data").exists())
        self.app.rmdir()
        self.assertEqual(self.run_("show"), NONE)
        self.assertIn("no folder here", self.run_("save", text="x", code=1))

    def test_a_link_cannot_redirect_a_recipe(self):
        self.run_("save", text="mine")
        (file,) = self.files()
        outside = self.home / "outside"
        outside.mkdir()
        for path in (file, file.parent, self.app / "data", self.app):
            with self.subTest(path.name):
                real = outside / path.name
                path.rename(real)
                path.symlink_to(real, target_is_directory=real.is_dir())
                for args, text in ((["show"], ""), (["save"], "other"), (["save", "--replace", "0" * 12], "other")):
                    self.assertIn("must not be a link", self.run_(*args, text=text, code=1))
                path.unlink()
                real.rename(path)
                self.assertEqual(self.run_("show"), "mine\n")
        # A link to a file that is not there yet is no way to make one.
        file.unlink()
        file.symlink_to(outside / "new.md")
        self.assertIn("must not be a link", self.run_("save", text="other", code=1))
        self.assertEqual(list(outside.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
