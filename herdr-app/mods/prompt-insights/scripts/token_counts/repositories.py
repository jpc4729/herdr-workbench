"""The project of a folder where a session worked, and the features in its repository. Reads local Git data only."""

import hashlib
import os
import re
import subprocess
from collections import defaultdict
from datetime import datetime
from pathlib import Path

from search_index.files import SEARCH
from workbench.root import ROOT, chosen_folder

from .days import midnight

FIX = re.compile(r"fix(e[sd])?\b", re.IGNORECASE)
FEAT = re.compile(r"feat(ure)?\b", re.IGNORECASE)
FIXED_WITHIN = 48 * 3600


def git(*args):
    """The output, or None. A log can name the folder of a project that is not trusted."""
    env = {"PATH": SEARCH, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
           "GIT_NO_LAZY_FETCH": "1", "GIT_ALLOW_PROTOCOL": ""}
    try:
        done = subprocess.run(
            ["git", "--no-pager", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
             "-c", "log.showSignature=false", *args],
            env=env, cwd=ROOT, stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="replace", timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.stdout if done.returncode == 0 else None


def repo_at(folder):
    """The shared Git folder and the name of the repo of a folder, or None."""
    if not os.path.isabs(folder) or not os.path.isdir(folder):
        return None
    common = git("-C", folder, "rev-parse", "--path-format=absolute", "--git-common-dir")
    if not common:
        return None
    common = os.path.realpath(common.strip())
    top = Path(common).parent if common.endswith(".git") else Path(common)
    # The <owner>/<repo>/main worktree layout.
    return common, "/".join(top.parts[-3:-1]) if top.name == "main" else top.name


class Projects:
    """Names of folders. Each name stays, also when the folder is gone or becomes a repo: under a new
    name, the days that are read again would count twice. The totals keep the names with a code of the
    folder, not its path, because a lost cache must not change them."""

    def __init__(self, places, repos, names):
        self.places, self.repos, self.names = places, repos, names
        self.checked = set()
        # The totals can be new while the cache is not.
        for folder, name in [*((folder, name) for folder, (_, name) in places.items()), *repos.items()]:
            self.keep(folder, name)

    def keep(self, folder, name):
        return self.names.setdefault(hashlib.sha256(folder.encode(errors="surrogateescape")).hexdigest()[:16], name)

    def place(self, folder):
        """The [shared Git folder or None, name] of a folder."""
        known = self.places.get(folder)
        # A folder can become a repo between two refreshes.
        if folder not in self.checked and (not known or not known[0]):
            self.checked.add(folder)
            found = repo_at(folder)
            if found or not known:
                common, name = found or (None, guess(Path(folder)))
                self.places[folder] = known = [common, self.keep(folder, name)]
        return known

    def name(self, folder):
        return self.place(folder)[1] if folder else "unknown"

    def add_repo(self, folder):
        """Its features count from now on."""
        common, name = self.place(folder)
        if common:
            self.repos[common] = self.keep(common, name)


def guess(folder):
    """The name of a folder that is no repo, or that is gone."""
    projects = chosen_folder("projects") or ROOT / "projects"
    if folder.is_relative_to(projects) and len(parts := folder.relative_to(projects).parts) > 1:
        return "/".join(parts[:2])
    # A worktree that an agent made inside its repo.
    parent = None if folder.is_dir() else next(filter(Path.is_dir, folder.parents), None)
    found = repo_at(str(parent)) if parent else None
    return (found[1] if found else folder.name) or "unknown"


def features(repos, start):
    """The feat commits from this day on, by the day they were written, which a rebase does not change, and by project. Then those with a fix."""
    counts = defaultdict(lambda: [0, 0])
    since = int(midnight(start))
    for common, name in repos.items():
        log = git("--git-dir", common, "log", "-z", "--no-ext-diff", "--no-textconv", "--branches", f"--since=@{since}", "--format=%at%x09%s")
        feats, fixes = [], []
        # A rebased branch can hold a second copy of a commit.
        for entry in set((log or "").split("\0")):
            stamp, _, subject = entry.partition("\t")
            if FEAT.match(subject):
                feats.append(int(stamp))
            elif FIX.match(subject):
                fixes.append(int(stamp))
        for made in feats:
            day = datetime.fromtimestamp(made).date().isoformat()
            if day >= start:
                counts[day, name][0] += 1
                counts[day, name][1] += any(0 <= fix - made <= FIXED_WITHIN for fix in fixes)
    return counts
