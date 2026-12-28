"""Run plan.py of the plan-work skill in a scratch Workbench installation and repo."""

import fcntl
import os
import shutil
import stat
import subprocess as sp
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "skills/my-skills/plan-work/scripts/plan.py"
NONE = "No open plan in this repo.\n"
BODY = """## Request
Fix `a`; keep "b".

- [ ] P1: Thin path

## Done when
- a works

## Rules
Keep b.

## Questions
Comma or tab?

## Parts
P2 is the risk.
- [ ] P1: Thin path
  Files: src/a.ts, tests/
  After: none
  Check: `npm test`
- [ ] P2: Left
  Files: src/l/*.ts
  After: P1
  Check: left
- [ ] P3: Right
  Files: src/r.ts
  After: P1
  Check: right
- [ ] P4: Also left
  Files: src/l/x.ts
  After: P1
  Check: also left
"""


def body(*parts):
    return "## Request\nx\n\n## Done when\n- x\n\n## Parts\n" + "\n".join(parts)


class Plans(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.script = self.home / "skills/plan-work/scripts/plan.py"
        self.script.parent.mkdir(parents=True)
        shutil.copy(SCRIPT, self.script)
        self.app = self.home / "herdr-app"
        self.app.mkdir()
        self.repo = self.home / "checkout"
        self.repo.mkdir()
        # A managed provider has a private HOME. All accounts share the plans of the installation.
        self.accounts = [self.home / "accounts" / name for name in ("claude-work", "codex-default")]
        for account in self.accounts:
            account.mkdir(parents=True)
        self.env = {"HOME": str(self.accounts[0]), "PATH": os.environ["PATH"], "GIT_CONFIG_NOSYSTEM": "1"}
        self.git("init", "-q", "-b", "main")
        self.git("remote", "add", "origin", "git@github.com:me/app.git")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one")
        self.plans = self.home / "state/plans/me/app"

    def git(self, *args):
        return sp.check_output(["git", "-C", self.repo, *args], env=self.env, text=True).strip()

    def run_(self, *args, text="", cwd=None, code=0):
        done = sp.run([sys.executable, "-I", str(self.script), *args], input=text, env=self.env, cwd=cwd or self.repo,
                      capture_output=True, text=True, timeout=30, check=False, umask=0)
        self.assertNotIn("Traceback", done.stderr)
        self.assertEqual(done.returncode, code, done.stdout + done.stderr)
        return done.stdout if code == 0 else done.stderr

    def test_a_new_session_can_go_on_from_the_file_alone(self):
        self.assertEqual(self.run_("show"), NONE)
        self.assertIn("THE BODY", self.run_("new", "--help"))
        self.assertIn("Next: P1.", self.run_("new", "fix-a", text=BODY))
        self.assertIn("waits for P1", self.run_("done", "fix-a", "P2", text="x", code=1))
        out = self.run_("done", "fix-a", "P1", text="Fixed `a`.\nAfter: P9\nCheck: 3 passed")
        # P2 and P4 are in the same folder.
        self.assertIn("Next: P2, P3, P4. P2, P3 share no file", out)
        self.run_("note", "fix-a", text="Took `x`.\n## Parts\n- [ ] P9: not a part")
        shown = self.run_("show")
        for text in ('Fix `a`; keep "b".', "Keep b.", "Comma or tab?", "P2 is the risk.", "- P1 (done): Thin path\n  Result: Fixed `a`.", "- P2 (ready)", "Took `x`.", "Next: P2, P3, P4."):
            self.assertIn(text, shown)
        self.assertNotIn("FIX THE PLAN", shown)
        self.assertNotIn("P9 (", shown)
        # The same line in the user's request stays as it was.
        (file,) = self.plans.glob("*.md")
        self.assertEqual(file.read_text().count("- [ ] P1: Thin path"), 1)
        self.assertEqual(file.read_text().count("- [x] P1: Thin path"), 1)
        self.assertEqual([stat.S_IMODE(path.stat().st_mode) for path in (file, self.plans / ".lock")], [0o600] * 2)
        self.assertEqual([stat.S_IMODE(path.stat().st_mode) for path in (self.plans, *list(self.plans.parents)[:3])], [0o700] * 4)
        self.assertEqual(self.git("status", "--porcelain"), "")
        (self.repo / "new.ts").touch()
        self.assertIn("1 changed files: new.ts.", self.run_("show"))

    def test_a_brief_holds_what_one_owner_needs(self):
        self.run_("new", "fix-a", text=BODY)
        self.assertIn("not ready", self.run_("brief", "fix-a", "P2", code=1))
        self.run_("done", "fix-a", "P1", text="Fixed a.")
        out = self.run_("brief", "fix-a", "P2")
        for text in ("P2: Left", "Check: left", "Keep b.", "Result: Fixed a.", "Do not edit the plan", "Commit nothing"):
            self.assertIn(text, out)
        self.assertNotIn("P3: Right", out)
        self.run_("note", "fix-a", text="Floats lost data.")
        self.assertIn("Floats lost data.", self.run_("brief", "fix-a", "P2"))
        # An approval is for the main session.
        file = self.plans / "fix-a.md"
        file.write_text(file.read_text().replace("## Questions", "## Approvals\nPush to production.\n\n## Questions"))
        self.assertNotIn("production", self.run_("brief", "fix-a", "P2"))
        self.assertIn("production", self.run_("show"))

    def test_a_broken_plan_stops_the_next_step(self):
        one = ["- [ ] P1: a", "  Check: a"]
        for lines, error in (
            ([*one, "- [ ] P2a: b", "  Check: b"], "not a part"),
            ([*one, "- [ ] P2 - b", "  Check: b"], "not a part"),
            ([*one, "- P2: b"], "not a part"),
            ([*one, "### P2: b"], "not a part"),
            ([*one, "  - [ ] P2: b"], "not a part"),
            ([*one, "1. [ ] P2: b"], "not a part"),
            ([*one, "", "## Log", "", "- [ ] P2: b", "  Check: b"], "not under `## Parts`"),
            ([*one, "- [ ] P2: b", "  After: all", "  Check: b"], "`After` holds only"),
            ([*one, "- [ ] P2: b", "  After: P1-P3", "  Check: b"], "`After` holds only"),
            ([*one, "  Files: src/a.ts (new)"], "`Files` is one line"),
            ([*one, "  Files: src/a.ts and src/b.ts"], "`Files` is one line"),
            ([*one, "  Files: /x/src/a.ts"], "`Files` is one line"),
            ([*one, "  Files: src/a.ts,", "    src/b.ts"], "`Files` is one line"),
            ([*one, "", "## Done when", "x"], "`## Done when` is there twice"),
        ):
            self.assertIn(error, self.run_("new", "bad", text=body(*lines), code=1))
        self.run_("new", "free", text=body(*one, "  - [ ] a step of the owner", "P2 comes later."))
        self.run_("done", "free", "P1", text="Did it:\n- [x] P7: quoted")
        self.run_("note", "free", text="First.")
        file = self.plans / "free.md"
        file.write_text(file.read_text().replace("## Log", "## Log ") + "\n## Approvals\nNone.\n")
        self.run_("note", "free", text="Second.")
        self.assertRegex(file.read_text(), r"First\.\n- .* Second\.\n\n## Approvals\nNone\.\n$")
        self.run_("close", "free")
        self.run_("new", "order", text=body(*one, "", "## Rules", "Late rule."))
        self.assertIn("Late rule.", self.run_("brief", "order", "P1"))
        self.run_("close", "order", text="x")
        self.assertIn("P2 (waits for P1)", self.run_("new", "tight", text=body(*one, "- [ ] P2: b", "  After:P1", "  Check: b")) + self.run_("show"))
        file = self.plans / "tight.md"
        file.write_text(file.read_text().replace("P2: b", "P2a: b"))
        for args in (("brief", "tight", "P1"), ("done", "tight", "P1"), ("close", "tight")):
            self.assertIn("not a part", self.run_(*args, text="ok", code=1))
        self.assertIn("starts with", self.run_("new", "head", text="Status: draft\n\n" + BODY, code=1))

    def test_show_warns_when_the_place_or_the_plan_is_wrong(self):
        self.run_("new", "fix-a", text=BODY)
        self.git("switch", "-q", "-c", "other")
        self.assertIn("started on the branch main, and this checkout is on other", self.run_("show"))
        self.git("switch", "-q", "main")
        two = self.home / "two"
        self.git("worktree", "add", "-q", "-b", "two", str(two))
        self.assertIn("- fix-a: 0 of 4", self.run_("show", cwd=two))
        self.assertIn("WARNING: this plan is for the checkout", self.run_("show", "fix-a", cwd=two))
        self.assertIn("run `move fix-a`", self.run_("brief", "fix-a", "P1", cwd=two, code=1))
        self.run_("move", "fix-a", cwd=two)
        self.assertIn(f"Checkout: {two}, branch two", self.run_("brief", "fix-a", "P1", cwd=two))
        self.run_("move", "fix-a")
        file = self.plans / "fix-a.md"
        file.write_text(file.read_text().replace("After: none", "After: P2"))
        shown = self.run_("show")
        self.assertIn("FIX THE PLAN: These parts wait for each other: P1, P2, P3, P4.", shown)
        self.assertIn("Next: fix the plan file first.", shown)

    def test_two_open_plans_need_a_choice_and_old_plans_stay_out(self):
        self.plans.mkdir(parents=True)
        (self.plans / "old.md").write_text("# Plan: old\n\nStatus: open\n\n## T1 Something\n")
        self.assertEqual(self.run_("show"), NONE)
        before = (self.plans / "old.md").read_text()
        for name in ("show", "note", "close", "move"):
            self.assertIn("older format", self.run_(name, "old", text="x", code=1))
        self.assertEqual((self.plans / "old.md").read_text(), before)
        self.run_("new", "one", text=BODY)
        self.run_("new", "two", text=BODY)
        out = self.run_("show")
        self.assertIn("If none is, leave them", out)
        self.assertNotIn("old", out)
        self.assertIn("P1, P2, P3, P4 did not finish", self.run_("close", "one", code=1))
        self.run_("close", "one", text="The user dropped it.")
        self.assertIn("# Plan two", self.run_("show"))
        self.assertIn("The user dropped it.", self.run_("show", "one"))
        for args in (("brief", "one", "P1"), ("done", "one", "P1"), ("close", "one")):
            self.assertIn("one is closed", self.run_(*args, text="x", code=1))

    def test_an_epic_goes_milestone_by_milestone(self):
        self.run_("new", "epic", text=body("- [ ] M1: First", "  Check: a", "- [ ] M2: Second", "  After: M1", "  Check: b") + "\n")
        self.assertIn("a part of the epic", self.run_("new", "m1", "--parent", "epic:M9", text=BODY, code=1))
        self.run_("new", "m1", "--parent", "epic:M1", text=body("- [ ] P1: Only", "  Check: c"))
        shown = self.run_("show")
        for text in ("# Plan m1", "# Epic epic", "- M2 (waits for M1): Second", "# This plan is for M1"):
            self.assertIn(text, shown)
        self.assertIn("M1 has the open plan m1", self.run_("new", "m1b", "--parent", "epic:M1", text=BODY, code=1))
        self.assertIn("waits for M1", self.run_("new", "m2", "--parent", "epic:M2", text=BODY, code=1))
        self.assertIn("M1 has its own open plan: `show m1`", self.run_("show", "epic"))
        self.assertIn("m1 is an open plan", self.run_("close", "epic", text="x", code=1))
        self.assertIn("then `close m1`", self.run_("done", "m1", "P1", text="ok"))
        self.assertIn("`done epic M1`", self.run_("close", "m1"))
        self.assertIn("the plan m1 of M1 is closed", self.run_("show"))
        self.assertIn("Next: M2.", self.run_("done", "epic", "M1", text="API caps at 100"))
        self.assertIn("# Plan epic", self.run_("show"))
        self.run_("note", "epic", text="Cents only.")
        self.run_("new", "m2", "--parent", "epic:M2", text=body("- [ ] P1: Only", "  Check: c"))
        for out in (self.run_("show"), self.run_("brief", "m2", "P1")):
            self.assertIn("API caps at 100", out)
            self.assertIn("Cents only.", out)

    def test_a_part_can_wait_for_the_user(self):
        self.run_("new", "ask", text=body("- [ ] P1: a", "  Files: app/[id]/a.ts", "  Check: a", "- [ ] P2: b", "  Files: app/api/b.ts", "  Check: b",
                                          "- [ ] P3: c", "  After: P1, user", "  Check: c"))
        out = self.run_("show")
        for text in ("Next: P1, P2. P1, P2 share no file", "Ask the user what P3 waits for", "P3 (waits for P1, the user)"):
            self.assertIn(text, out)
        self.run_("done", "ask", "P1", text="ok")
        self.assertIn("nothing can start without the user", self.run_("done", "ask", "P2", text="ok"))
        self.assertIn("waits for the user", self.run_("brief", "ask", "P3", code=1))
        file = self.plans / "ask.md"
        file.write_text(file.read_text().replace("P1, user", "P1"))
        self.assertIn("Next: P3.", self.run_("show"))

    def test_a_plan_stays_when_its_folder_gets_git_and_a_remote(self):
        folder = self.home / "shop"
        folder.mkdir()
        self.run_("new", "shop", text=BODY, cwd=folder)
        self.assertNotIn("WARNING", self.run_("show", cwd=folder))
        self.git("init", "-q", "-b", "main", str(folder))
        self.git("-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one")
        two = self.home / "wt"
        self.git("-C", str(folder), "worktree", "add", "-q", "-b", "two", str(two))
        self.assertIn("- shop: 0 of 4", self.run_("list", cwd=two))
        self.git("-C", str(folder), "remote", "add", "origin", "git@github.com:me/shop.git")
        shown = self.run_("show", cwd=folder)
        self.assertIn("# Plan shop", shown)
        self.assertNotIn("WARNING", shown)
        self.assertIn("- shop: 0 of 4", self.run_("list", cwd=two))
        self.assertIn("exists", self.run_("new", "shop", text=BODY, cwd=folder, code=1))
        self.assertIn("Next: P2", self.run_("done", "shop", "P1", text="ok", cwd=folder))
        self.git("-C", str(folder), "remote", "set-url", "origin", "git@github.com:org/shop.git")
        self.assertIn("# Plan shop", self.run_("show", cwd=folder))
        # Both remotes give the same file, so its own folder has the lock.
        (lock,) = {path for path in self.plans.parents[1].glob("*/*/.lock") if (path.parent / "shop.md").exists()}
        with lock.open("w") as file:
            fcntl.flock(file, fcntl.LOCK_EX)
            run = sp.Popen([sys.executable, "-I", str(self.script), "note", "shop"], stdin=sp.PIPE, stdout=sp.DEVNULL, env=self.env, cwd=folder, text=True)
            run.stdin.write("late")
            run.stdin.close()
            with self.assertRaises(sp.TimeoutExpired):
                run.wait(timeout=1)
        self.assertEqual(run.wait(timeout=30), 0)
        # Git lists a submodule by its Git folder.
        self.git("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", str(folder), "sub")
        sub = self.repo / "sub"
        self.run_("new", "part", text=BODY, cwd=sub)
        self.git("-C", str(sub), "remote", "set-url", "origin", "git@github.com:me/sub.git")
        self.assertIn("# Plan part", self.run_("show", cwd=sub))
        # Another project with the same folder name does not see it.
        other = self.home / "x/shop"
        other.mkdir(parents=True)
        self.git("init", "-q", str(other))
        self.git("-C", str(other), "remote", "add", "origin", "git@github.com:you/shop.git")
        self.assertEqual(self.run_("show", cwd=other), NONE)

    def test_another_repo_at_the_same_path_does_not_get_the_plan(self):
        self.run_("new", "fix-a", text=BODY)
        self.git("remote", "set-url", "origin", "git@github.com:org/app.git")
        self.assertIn("# Plan fix-a", self.run_("show"))
        self.repo.rename(self.home / "away")
        self.repo.mkdir()
        self.git("init", "-q", "-b", "main")
        self.git("remote", "add", "origin", "git@github.com:org/other.git")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "another")
        self.assertEqual(self.run_("show"), NONE)
        self.run_("done", "fix-a", "P1", text="x", code=1)

    def test_git_never_looks_for_the_commits_of_other_repos(self):
        self.run_("new", "fix-a", text=BODY)
        other = self.plans.parents[1] / "you/other"
        other.mkdir(parents=True)
        text = (self.plans / "fix-a.md").read_text().replace(self.git("rev-parse", "HEAD"), "a" * 40)
        (other / "far.md").write_text(text.replace(f"Checkout: {self.repo}", "Checkout: /elsewhere"))
        (other / "near.md").write_text(text)
        tools, calls = self.home / "tools", self.home / "calls"
        tools.mkdir()
        (tools / "git").write_text(f'#!/bin/sh\necho "$GIT_NO_LAZY_FETCH $*" >> "{calls}"\nexec "{shutil.which("git")}" "$@"\n')
        (tools / "git").chmod(0o700)
        self.env["PATH"] = f"{tools}:{self.env['PATH']}"
        self.assertNotIn("near", self.run_("list"))
        lines = calls.read_text().splitlines()
        self.assertTrue(all(line.startswith("1 ") for line in lines), lines)
        # Only the plan of this path needs a look at its commit.
        self.assertEqual(sum("a" * 40 in line for line in lines), 1)

    def test_errors_save_nothing(self):
        for text, error in (
            ("", "on stdin"),
            ("## Request\nx\n", "`## Parts` is missing"),
            (body("- P1: no box"), "has the form"),
            (body("- [ ] P1: a"), "no `Check:`"),
            (body("- [ ] P1: a", "  Check: a", "  After: P7"), "does not exist"),
            (body("- [ ] P1: a", "  Check: a", "- [ ] P1: b", "  Check: b"), "twice"),
        ):
            self.assertIn(error, self.run_("new", "bad", text=text, code=1))
        for name in ("../x", "A b", ""):
            self.run_("new", name, text=BODY, code=1)
        self.run_("show", "missing", code=1)
        self.run_("delete", "x", code=1)
        self.assertEqual(list(self.plans.glob("*.md")), [])
        self.run_("new", "good", text=BODY)
        before = (self.plans / "good.md").read_text()
        self.assertIn("exists", self.run_("new", "good", text=BODY, code=1))
        self.run_("done", "good", "P1", text=" \n", code=1)
        self.run_("done", "good", "P8", text="x", code=1)
        self.assertEqual((self.plans / "good.md").read_text(), before)

    def test_an_open_stdin_does_not_hang_and_text_stays_utf_8(self):
        self.run_("new", "fix-a", text=BODY)
        run = sp.Popen([sys.executable, "-I", str(self.script), "close", "fix-a"], stdin=sp.PIPE, stdout=sp.DEVNULL, stderr=sp.PIPE, env=self.env, cwd=self.repo)
        self.addCleanup(run.stderr.close)
        self.addCleanup(run.stdin.close)
        self.assertEqual(run.wait(timeout=25), 1)
        self.env["LC_ALL"] = "en_US.ISO8859-1"
        self.run_("note", "fix-a", text="Café")
        self.assertIn("Café", (self.plans / "fix-a.md").read_text(encoding="utf-8"))

    def test_sessions_at_the_same_time_lose_no_note(self):
        self.run_("new", "fix-a", text=BODY)
        runs = [sp.Popen([sys.executable, "-I", str(self.script), "note", "fix-a"], stdin=sp.PIPE, stdout=sp.DEVNULL,
                         env=self.env, cwd=self.repo, text=True) for _ in range(12)]
        for number, run in enumerate(runs):
            run.stdin.write(f"note {number}.")
            run.stdin.close()
        for run in runs:
            self.assertEqual(run.wait(timeout=30), 0)
        text = (self.plans / "fix-a.md").read_text()
        for number in range(12):
            self.assertEqual(text.count(f" note {number}."), 1)

    def test_a_folder_outside_git_keeps_its_plans_too(self):
        folder = self.home / "notes"
        folder.mkdir()
        self.run_("new", "trip", text=BODY, cwd=folder)
        self.assertIn("# Plan trip", self.run_("show", cwd=folder))
        self.assertEqual(self.run_("show"), NONE)

    def test_repos_without_a_remote_share_plans_only_with_their_worktrees(self):
        for name in ("alpha", "beta"):
            repo = self.home / name / "main"
            repo.mkdir(parents=True)
            sp.check_call(["git", "init", "-q", "-b", "main", str(repo)], env=self.env)
            sp.check_call(["git", "-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "one"], env=self.env)
        alpha, beta = self.home / "alpha/main", self.home / "beta/main"
        tree = self.home / "alpha/feature"
        sp.check_call(["git", "-C", str(alpha), "worktree", "add", "-q", "-b", "feature", str(tree)], env=self.env)
        self.run_("new", "one", text=BODY, cwd=alpha)
        self.assertIn("- one: 0 of 4", self.run_("list", cwd=tree))
        self.assertEqual(self.run_("show", cwd=beta), NONE)
        self.run_("new", "one", text=BODY, cwd=beta)

    def test_accounts_share_the_plans_and_leave_their_homes_alone(self):
        self.run_("new", "fix-a", text=BODY)
        self.env["HOME"] = str(self.accounts[1])
        self.assertIn("# Plan fix-a", self.run_("show"))
        self.assertEqual([list(account.iterdir()) for account in self.accounts], [[], []])

    def test_a_link_or_a_missing_installation_saves_nothing(self):
        outside = self.home / "outside"
        outside.mkdir()
        for link in (self.home / "state", self.home / "state/plans", self.plans.parent, self.plans):
            link.parent.mkdir(parents=True, exist_ok=True)
            link.symlink_to(outside)
            for args in (("new", "fix-a"), ("show",)):
                self.assertIn("must not be a link", self.run_(*args, text=BODY, code=1))
            link.unlink()
        self.assertEqual(list(outside.iterdir()), [])
        self.plans.mkdir(parents=True)
        (outside / "plan.md").write_text("private")
        (self.plans / ".lock").symlink_to(outside / "plan.md")
        self.assertIn("lock file", self.run_("new", "fix-b", text=BODY, code=1))
        self.assertEqual((outside / "plan.md").read_text(), "private")
        (self.plans / ".lock").unlink()
        (self.plans / "fix-a.md").symlink_to(outside / "plan.md")
        self.assertEqual(self.run_("show"), NONE)
        self.assertIn("must not be a link", self.run_("show", "fix-a", code=1))
        self.assertIn("must not be a link", self.run_("note", "fix-a", text="x", code=1))
        self.assertIn("exists", self.run_("new", "fix-a", text=BODY, code=1))
        self.assertEqual((outside / "plan.md").read_text(), "private")
        # A plan of this checkout under another remote counts, but never through a link.
        real = self.plans.parents[1] / "you/old"
        real.mkdir(parents=True)
        (real / "far.md").write_text(f"# Plan: far\n\nStatus: open\nCheckout: {self.repo}\nBranch: main\n\n{BODY}")
        self.assertIn("# Plan far", self.run_("show"))
        moved = outside / "far.md"
        (real / "far.md").rename(moved)
        for link, target in ((real / "far.md", moved), (real, outside), (real.parent, self.home)):
            if link != real / "far.md":
                link.rmdir()
            link.symlink_to(target)
            self.assertEqual(self.run_("show"), NONE)
            link.unlink()
        shutil.rmtree(self.plans.parents[1])
        self.app.rmdir()
        self.assertIn("Workbench installation", self.run_("new", "fix-a", text=BODY, code=1))
        self.assertFalse(self.plans.exists())


if __name__ == "__main__":
    unittest.main()
