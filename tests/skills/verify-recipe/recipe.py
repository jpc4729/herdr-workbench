"""Run recipe.py of the verify-recipe skill in a scratch Workbench installation and repo."""

import stat
import subprocess as sp
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "support"))
from skill import SkillCase

NONE = "This repo has no verify recipe.\n"


class Recipe(SkillCase):
    entry = "verify-recipe/scripts/recipe.py"
    checkout = "my répo (1)"

    def files(self):
        return list((self.app / "data/verify-recipes").iterdir())

    def test_all_worktrees_share_a_private_file_outside_the_repo(self):
        self.assertEqual(self.output("show"), NONE)
        self.output("save", text="1. Start it.\n")
        self.git("worktree", "add", "-q", "-b", "two", str(self.home / "two"))
        (self.repo / "src").mkdir()
        for folder in (self.repo, self.repo / "src", self.home / "two"):
            self.assertEqual(self.output("show", cwd=folder), "1. Start it.\n")
        self.assertEqual(self.git("status", "--porcelain"), "")
        (file,) = self.files()
        self.assertEqual([stat.S_IMODE(path.stat().st_mode) for path in (file, file.parent)], [0o600, 0o700])
        # tests/herdr-app/mods/sources expects the same name from the panel.
        self.assertTrue(file.name.endswith("%2Fmy%20r%C3%A9po%20(1)%2F.git.md"), file.name)

    def test_only_replace_changes_the_text_of_the_user(self):
        self.output("save", text="mine")
        self.assertIn("has a recipe", self.output("save", text="other", code=1))
        self.assertEqual(self.output("show"), "mine\n")
        shown = sp.run([*self.command, "show"], env=self.env, cwd=self.repo, capture_output=True, text=True, check=True)
        version = shown.stderr.removeprefix("Version: ").strip()
        # The user saves an edit in the panel while the agent works on the shown text.
        (file,) = self.files()
        file.write_text("edited")
        self.assertIn("keep the user's edits", self.output("save", "--replace", version, text="other", code=1))
        self.assertEqual(self.output("show"), "edited\n")
        file.write_text("mine")
        self.output("save", "--replace", text="other", code=1)
        self.output("save", "--replace", version, text="other")
        self.assertEqual(self.output("show"), "other\n")
        # The user emptied it in the panel.
        self.files()[0].write_text(" \n")
        self.assertEqual(self.output("show"), NONE)
        self.output("save", text="new")
        self.assertEqual(len(self.files()), 1, "no work file stays")

    def test_errors_save_nothing(self):
        self.output("save", text=" \n", code=1)
        self.output("save", text="x" * (64 * 1024 + 1), code=1)
        self.output("save", text="x", cwd=self.home, code=1)
        self.output("delete", code=1)
        self.assertFalse((self.app / "data").exists())
        self.app.rmdir()
        self.assertEqual(self.output("show"), NONE)
        self.assertIn("no folder here", self.output("save", text="x", code=1))

    def test_a_link_cannot_redirect_a_recipe(self):
        self.output("save", text="mine")
        (file,) = self.files()
        outside = self.home / "outside"
        outside.mkdir()
        for path in (file, file.parent, self.app / "data", self.app):
            with self.subTest(path.name):
                real = outside / path.name
                path.rename(real)
                path.symlink_to(real, target_is_directory=real.is_dir())
                for args, text in ((["show"], ""), (["save"], "other"), (["save", "--replace", "0" * 12], "other")):
                    self.assertIn("must not be a link", self.output(*args, text=text, code=1))
                path.unlink()
                real.rename(path)
                self.assertEqual(self.output("show"), "mine\n")
        # A link to a file that is not there yet is no way to make one.
        file.unlink()
        file.symlink_to(outside / "new.md")
        self.assertIn("must not be a link", self.output("save", text="other", code=1))
        self.assertEqual(list(outside.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
