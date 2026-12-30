"""The account of a project: which one the picker takes, and that no other one starts before the user agrees."""

import json
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from install import account  # noqa: E402
from launcher import CODEX_APPROVAL, WORKBENCH, Here, limits, run_picker, test  # noqa: E402

FILE = "project-accounts.json"
QUESTION = b"[y/N]"


def signed_in(config, used, user, team="team-1"):
    """Sign a person of a team in to this account of Claude Code."""
    state = limits(used, time.time())
    state["oauthAccount"] = {"accountUuid": user, "organizationUuid": team, "emailAddress": "same@example.org"}
    (config / ".claude.json").write_text(json.dumps(state))


def git(folder, *args):
    identity = ("-c", "user.name=t", "-c", "user.email=t@example.org")
    subprocess.run(["git", "-C", folder, *identity, *args], check=True, capture_output=True)


def main(w):
    here = Here(w)
    root, low, high = Path(here.env["WORKBENCH_ROOT"]), here.low, here.high
    env, store = here.env, root / FILE
    signed_in(low, 20, "low")
    signed_in(high, 60, "high")
    repo, tree = w.root / "code/api", w.root / "code/api-fix"
    repo.mkdir(parents=True)
    git(repo, "init", "-q", "-b", "main")
    git(repo, "commit", "-q", "--allow-empty", "-m", "start")
    git(repo, "worktree", "add", "-q", tree)
    plain = w.root / "plain folder"
    plain.mkdir()

    def run(*args, cwd=repo, code=0, more=None):
        done = subprocess.run(
            [WORKBENCH, *args], env={**env, **(more or {})}, cwd=cwd, stdin=subprocess.DEVNULL,
            capture_output=True, text=True, timeout=30, check=False,
        )
        assert done.returncode == code, done
        return done

    def listed(cwd=repo, **more):
        return [line.split("\t") for line in run("--list", "project-accounts", cwd=cwd, **more).stdout.splitlines()]

    def picked(cwd=repo):
        """The account that the lists preselect, and the accounts of the project."""
        rows = [line.split("\t") for line in run("--list", "profiles", cwd=cwd).stdout.splitlines()]
        return [row[0] for row in rows if row[6] == "1"], [row[1] for row in listed(cwd) if row[2] == "ready"]

    def starts(config, *args, cwd=repo, key=b"\r", answer=()):
        want = ["claude", str(cwd), str(config)] if config.name == ".claude" else ["codex", str(cwd), str(config), CODEX_APPROVAL]
        w.case(want, ("--here", *args), key, env=env, cwd=cwd, pointer="▸", follow_up=answer)

    def refuses(*args, cwd=repo, key=b"\r", answer=b"\r"):
        run_picker(WORKBENCH, env, ("--here", *args), key=key, expected_exit=1, cwd=cwd, pointer="▸", follow_up=((QUESTION, answer),))
        assert not w.log.exists()

    # Without a setting, all is as before, also where Git fails.
    assert picked() == (["claude-low"], []) and listed() == []
    broken = w.root / "broken"
    broken.mkdir()
    (broken / ".git").write_text("gitdir: /missing/worktree\n")
    assert listed(broken) == [] and not store.exists()

    # The setting counts in each worktree, and in a hook of another repository.
    run("--project-account", "claude-high")
    assert store.stat().st_mode & 0o777 == 0o600
    for folder in (repo, tree):
        assert picked(folder) == (["claude-high"], ["claude-high"])
        assert listed(folder) == [["claude", "claude-high", "ready"]]
    assert listed(more={"GIT_DIR": str(broken), "GIT_WORK_TREE": str(plain)}) == [["claude", "claude-high", "ready"]]
    assert picked(plain) == (["claude-low"], [])
    starts(high)
    starts(high, cwd=tree)
    # It is a default. The user can take another account, with no question.
    starts(low, key=b"\t\r")
    starts(low, "--account", "claude-low")

    # A folder without Git, and accounts of two tools: the one with less usage is first.
    (w.bin / "codex").symlink_to(w.fake)
    codex = account(root, "codex-default")
    run("--project-account", "codex-default", cwd=plain, code=1)
    (codex / "auth.json").write_text('{"tokens": {"account_id": "workspace-1"}}')
    run("--project-account", "codex-default", cwd=plain)
    assert picked(plain) == (["codex-default"], ["codex-default"])
    run("--project-account", "claude-high", cwd=plain)
    assert picked(plain) == (["claude-high"], ["claude-high", "codex-default"])
    run("--project-account", "codex", "--clear", cwd=plain)
    assert listed(plain) == [["claude", "claude-high", "ready"]]

    # The folder above the checkouts of a repository takes their setting.
    above = root / "projects/acme/api"
    git_repo = above / "main"
    git_repo.mkdir(parents=True)
    git(git_repo, "init", "-q", "-b", "main")
    git(git_repo, "commit", "-q", "--allow-empty", "-m", "start")
    git(git_repo, "worktree", "add", "-q", above / "fix-a-b")
    run("--project-account", "claude-high", cwd=git_repo)
    assert listed(above) == listed(above / "fix-a-b") == [["claude", "claude-high", "ready"]]
    run("--project-account", "claude-low", cwd=above)
    assert listed(git_repo) == [["claude", "claude-low", "ready"]]
    clone = above / "clone"
    clone.mkdir()
    git(clone, "init", "-q")
    assert "separate clones" in run("--list", "project-accounts", cwd=above, code=3).stderr
    refuses(cwd=above)

    # With a checkout in that place, a repository inside it is another project.
    alone = root / "projects/acme/alone"
    inside = alone / "vendor"
    inside.mkdir(parents=True)
    for repo in (alone, inside):
        git(repo, "init", "-q")
    run("--project-account", "claude-high", cwd=alone)
    assert listed(alone) == [["claude", "claude-high", "ready"]] and listed(inside) == []

    # Each case where the account of the project cannot start. No other account starts without a yes.
    def blocked(reason):
        rows = listed()
        assert len(rows) == 1 and reason in rows[0][2], rows
        assert picked() == (["claude-low"], [])
        refuses()

    pending = root / "accounts/claude-high/.pending"
    pending.touch(mode=0o600)
    blocked("--relogin")
    refuses(answer=b"n\r")
    refuses(key=b"\t\r")
    starts(low, answer=((QUESTION, b"y\r"),))
    starts(low, "--account", "claude-low")
    pending.unlink()
    signed_in(high, 60, "somebody else")
    blocked("another person or team")
    signed_in(high, 60, "high", "team-2")
    blocked("another person or team")
    (high / ".claude.json").write_text(json.dumps({**limits(60, time.time()), "oauthAccount": None}))
    blocked("who is signed in")
    # The ID of an account that is gone can go to the next login.
    away = w.root / "away"
    shutil.move(root / "accounts/claude-high", away)
    blocked("there is no account")
    signed_in(account(root, "claude-high"), 60, "next login")
    blocked("another person or team")
    # The question also comes for an account of another tool that has the lowest usage.
    signed_in(low, 95, "low")
    cache = root / "accounts/codex-default/.cache"
    run("--account-helper", "codex-default", "refresh")
    assert cache.is_dir() and picked() == (["codex-default"], [])
    refuses()
    starts(codex, answer=((QUESTION, b"y\r"),))
    signed_in(low, 20, "low")
    shutil.rmtree(root / "accounts/claude-high")
    shutil.move(away, root / "accounts/claude-high")
    signed_in(high, 60, "high")
    assert picked() == (["claude-high"], ["claude-high"])

    # A login of Codex outside Workbench counts at once.
    run("--project-account", "codex-default", cwd=tree)
    assert ["codex", "codex-default", "ready"] in listed()
    (codex / "auth.json").write_text('{"tokens": {"account_id": "workspace-2"}}')
    assert any(row[0] == "codex" and "another person or team" in row[2] for row in listed())
    # The account that is ready needs no question, and a third one does.
    starts(high)
    refuses(key=b"\t\t\r" if picked()[0] == ["codex-default"] else b"\t\r")
    run("--project-account", "codex", "--clear")

    # A setting that cannot be read stays as it is, and brings the question for each account.
    good = store.read_bytes()
    for bad in (b"{", b'{"projects": {"/x": {"claude": {"id": "codex-default", "login": "x"}}}}', b'{"projects": {}, "more": 1}'):
        store.write_bytes(bad)
        assert FILE in run("--list", "project-accounts", code=3).stderr
        run("--project-account", "claude-low", code=1)
        assert store.read_bytes() == bad
    refuses()
    starts(low, answer=((QUESTION, b"y\r"),))
    store.unlink()
    (w.root / "other").write_bytes(good)
    store.symlink_to(w.root / "other")
    run("--list", "project-accounts", code=3)
    run("--project-account", "claude-low", code=1)
    store.unlink()
    store.write_bytes(good)
    store.chmod(0o600)
    assert "Git cannot read" in run("--list", "project-accounts", cwd=broken, code=3).stderr
    refuses(cwd=broken)

    # Writers at the same time keep the changes of each other.
    folders = [w.root / f"many/{n}" for n in range(12)]
    for folder in folders:
        folder.mkdir(parents=True)
    with ThreadPoolExecutor() as pool:
        list(pool.map(lambda folder: run("--project-account", "claude-low", cwd=folder), folders))
    assert all(listed(folder) == [["claude", "claude-low", "ready"]] for folder in folders)
    assert listed() == [["claude", "claude-high", "ready"]]
    assert not list(root.glob(".project-accounts.*"))
    run("--project-account", "claude", "--clear")
    assert picked() == (["claude-low"], [])
    for wrong in (("--project-account", "claude-absent"), ("--project-account", "vim", "--clear")):
        run(*wrong, code=1)


if __name__ == "__main__":
    test(main)
