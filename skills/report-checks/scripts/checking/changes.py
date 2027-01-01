"""What changed after the checks."""

import json
import os
from pathlib import Path

from saved_sets import common
from saved_sets.common import Failure

from .form import PROOFS
from .record import answer


def changed(live, owner, checkout, since):
    """Find edits and changes in Git, also after a commit. A failed scan is not an empty one."""
    if not checkout:
        return []

    def git(*args):
        return common.program("git", "--no-optional-locks", "-C", checkout, "-c", "core.fsmonitor=false", *args, failure=None)

    listed = git("status", "--branch", "--porcelain", "-z", "--no-renames", "--untracked-files=all")
    # Git times have whole seconds. Include a commit in the same second as the proof.
    base = git("rev-list", "-1", f"--min-age={since // 1000 - 1}", "HEAD")
    failed = base is None  # An empty answer says that all commits are newer.
    base = (base or git("hash-object", "-t", "tree", "/dev/null") or "").strip()
    committed = git("diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", base, "HEAD")
    if failed or listed is None or committed is None:
        print("Cannot read the changes in Git. Check for changes after the oldest proof.")
    paths = {entry[3:] for entry in (listed or "").split("\0")[1:] if entry}  # The first line has the branch.
    paths.update(filter(None, (committed or "").split("\0")))
    found = {}
    for path in paths:
        file = Path(checkout) / path
        # For a deletion, the time of the nearest folder that still exists.
        while file != Path(checkout) and not os.path.lexists(file):
            file = file.parent
        try:
            found[path] = file.lstat().st_mtime_ns // 1_000_000
        except OSError:
            continue
    try:
        edited = answer(live, owner, since=since)["files"]
    except Failure:
        print("Cannot read the edits of this session. Check for changes after the oldest proof.")
        edited = []
    for file in edited:
        if file["checkout"] == checkout:
            path = os.path.relpath(file["path"], checkout)
            found[path] = max(found.get(path, 0), file["last"])
    return sorted(((at, path) for path, at in found.items() if at > since), reverse=True)


def doubts(places, files):
    """A line for each command that ran elsewhere, and for each proof from before the last change of a file."""
    for where, check in places:
        proof = next(filter(None, (check[name] for name in PROOFS)), None)
        if not proof:
            continue
        if check["command"] and not proof["here"]:
            if proof["folder"]:
                why = f"the command ran in {json.dumps(proof['folder'], ensure_ascii=False)}, which is not in this checkout. If it must prove this checkout, run it here"
            else:
                why = "the record does not tell that this command worked only in this checkout, because it has a path outside of it, works in several folders, or has its folder in a variable, or the folder is gone. If it must prove this checkout, keep its files here, use one folder for each command and write that folder as plain text"
            yield f"{where}: {why}, and save again. The panel shows it as “elsewhere”."
        # A reviewer may not have seen a change from during the review.
        since = proof.get("start", proof["at"])
        later = [path for at, path in files if at > since]
        if later:
            count = f"{len(later)} files" if len(later) > 1 else "1 file"
            yield f"{where}: {count} changed after it, such as {json.dumps(later[0], ensure_ascii=False)}. If that can change the result, check it again and save again."
