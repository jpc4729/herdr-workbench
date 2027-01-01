"""This checkout, its repo and the folder of its plans."""

import functools
import hashlib
import os
import re
import subprocess as sp
import sys
from pathlib import Path

from workbench_skills.paths import ROOT

PLANS = ROOT / "state/plans"


@functools.cache
def git(*args):
    path = os.pathsep.join(part for part in os.get_exec_path() if os.path.isabs(part))
    env = {"PATH": path or os.defpath, "HOME": os.environ["HOME"], "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
    # A partial clone must not ask its remote for a commit that it does not have. Only `status` can need an object.
    if args[0] != "status":
        env["GIT_NO_LAZY_FETCH"] = "1"
    done = sp.run(["git", *args], env=env, stdout=sp.PIPE, stderr=sp.DEVNULL, encoding="utf-8", errors="replace", check=False)
    return done.stdout.strip() if done.returncode == 0 else ""


def checkout():
    return git("rev-parse", "--show-toplevel") or os.getcwd()


def checkouts():
    """This checkout and the other worktrees of its repo. The main one comes first."""
    lines = git("worktree", "list", "--porcelain").splitlines()
    return [line.removeprefix("worktree ") for line in lines if line.startswith("worktree ")] or [checkout()]


def local_folder():
    """The folder of a repo with no remote, with a name that only its worktrees share."""
    common = Path(git("rev-parse", "--path-format=absolute", "--git-common-dir") or os.getcwd())
    name = (common.parent if common.name == ".git" else common).name.removeprefix(".") or "root"
    return PLANS / "local" / f"{name}-{hashlib.sha256(os.fsencode(common)).hexdigest()[:8]}"


def folder():
    """<owner>/<repo> of `origin`, else the local folder."""
    url = git("config", "--get", "remote.origin.url").rstrip("/").removesuffix(".git")
    names = re.split(r"[/:]", url)[-2:]
    local = len(names) < 2 or any(name in ("", ".", "..") for name in names)
    path = local_folder() if local else PLANS / names[0] / names[1]
    if any(part.is_symlink() for part in (ROOT / "state", PLANS, path.parent, path)):
        sys.exit("The folder of the plans must not be a link.")
    return path
