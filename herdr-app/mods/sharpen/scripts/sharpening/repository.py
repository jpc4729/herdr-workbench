"""What a new session would first see of a repo: its instructions and file names. Only files that Git tracks."""

import subprocess
from collections import Counter
from pathlib import Path

from .accounts import environment
from .failure import Failure
from .turns import gutter, masked

FILES = ("AGENTS.md", "CLAUDE.md", "README.md")
MOST = 20_000  # characters of each of these files, and of the list of files


def read_repo(repo):
    root = Path(repo["root"]).resolve()
    try:
        if git(root, "rev-parse", "--path-format=absolute", "--git-common-dir").rstrip("\n") != repo["path"]:
            raise Failure("This folder has another repo now.")
        files = [name for name in git(root, "ls-files", "-z", "--deduplicate").split("\0") if name]
        branch = git(root, "branch", "--show-current").strip()
        texts = {}
        for name in FILES:
            path = (root / name).resolve()
            # A link can point at a private file outside the repo.
            if name in files and path.is_relative_to(root) and str(path.relative_to(root)) in files and path.is_file():
                text = path.read_text(encoding="utf-8", errors="replace").strip()
                if text and text not in texts.values():
                    texts[name] = text
    except (OSError, subprocess.SubprocessError):
        raise Failure("Sharpen could not read the repo.") from None
    # Mask first: a key that the cut splits has no shape that the mask knows.
    shown = {name: cut(masked(text)) for name, text in texts.items()}
    shown["Files"] = file_names([masked(name) for name in files])
    head = f"Name: {repo['name']}" + (f"\nBranch: {branch}" if branch else "")
    return "\n\n".join([head, *(f"{name}:\n{gutter(text)}" for name, text in shown.items())])


def git(root, *args):
    command = ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-C", str(root), *args]
    done = subprocess.run(command, env=environment(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=120, check=True)
    return done.stdout.decode(errors="replace")


def cut(text):
    return text if len(text) <= MOST else f"{text[:MOST]}\n[the rest is cut]"


def file_names(files):
    """The files, with the deepest folders as one line each if the list is too long."""
    text = "\n".join(files)
    parts = [name.split("/") for name in files]
    for depth in range(max(map(len, parts), default=0) - 1, 0, -1):
        if len(text) <= MOST:
            break
        rows = Counter("/".join(part) if len(part) <= depth else "/".join(part[:depth]) + "/" for part in parts)
        text = "\n".join(f"{name} ({count} files)" if name.endswith("/") else name for name, count in rows.items())
    return text[:MOST]
