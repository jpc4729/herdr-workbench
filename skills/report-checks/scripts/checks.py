"""Save the report of this session for the Checks panel of Herdr: a rate, what is missing and what was checked.

python3 -ISB checks.py save FILE.json   check the proofs and save the report
python3 -ISB checks.py show             print the saved report of this session as a file for `save`

A session has one report. A save replaces it, so start from `show`, and let only the main session save. Run it in
the checkout that you changed. An invalid file exits 1 and changes nothing. Where Herdr cannot show the report of
this session, nothing is saved: the output says why, and the exit code is 0.

THE FILE

{"rate": 8,
 "verdict": "Ready for managers and admins. Try Safari before the release.",
 "missing": [
  {"text": "The download in Safari", "why": "This computer cannot run it, and Safari names files in its own way."}],
 "groups": [
  {"name": "Orders export", "checks": [
    {"text": "The CSV has the orders that the filters show", "picture": "/tmp/after.png"},
    {"text": "An export of 12,000 orders is complete", "command": "npm run check:export -- --orders 12000"},
    {"text": "A viewer has no button", "note": "Signed in as a viewer and opened Orders: no button, and the address answers 403."}]},
  {"name": "Project", "checks": [
    {"text": "All tests pass", "command": "npm test"},
    {"text": "Review of the permissions: nothing open", "review": "Review the export endpoint"}]}]}

rate      1 to 10, a whole number. At most 9 if something is missing, 7 if only notes or commands “elsewhere”
          prove the checks, 6 if something that is missing blocks the release, 4 if a check failed, and 3 with
          no check. “Elsewhere” is outside this checkout, or in a folder that the record does not tell.
verdict   one or two short sentences, at most 200 characters.
missing   up to 12. `text` says what nobody checked, in at most 120 characters, and `why` what that can cost or
          why it was not possible, in at most 240. "blocks": true if it must happen before the release.
groups    up to 8, with 40 checks in all. `name` has at most 40 characters, `text` at most 120.

Each check has one proof, or only a note. A note of at most 400 characters can also stand beside a proof.

picture   a PNG, JPEG, WebP, GIF, HEIC or TIFF file of at most 50 MB, no link. A path is relative to the JSON
          file. The report keeps a view of at most 1600 px, so show one screen and not a long page.
command   the whole text of the command as you ran it in an earlier tool call of this session. The exit code,
          the time and the folder come from the session record, not from you: the newest run counts, and one in
          this checkout comes first. The exit code must show each failure, or the save refuses it. So one tool
          call has one command. `&&` is fine, such as `cd app && npm test`, but no `;`, no `||`, no `&`, no
          `$(...)` and no loop. That is also so in quotes, which most programs can give to a shell, but not for
          `grep`, `rg`, `echo`, `python3 -c` and the like. Start with `set -o pipefail;` for a pipe. Start a
          server for it in a tool call of its own. End with the check itself: with `grep`, `rg`, `find`, `diff`
          or `test`, the record often does not tell if they found something.
          Exit code 0 is a pass, and each other one a failure. If the right result is an error, such as a refused
          user, or a search that finds nothing, put it in a script that exits 0 only for that result, or use a note.
review    the description of a `reviewer` in this session. For a Workbench reviewer use
          {"name": "look", "run": "/path/to/run"} with the run folder of herd.py. Save before you clean that
          folder. The proof is the report file of the newest round. In both cases the last line must be
          `VERDICT: ready | reason` or `VERDICT: not ready | reason`.
failed    "failed": true with a picture or a note that shows a problem. For a command and a review, the proof
          says it. The `text` of a failed check says what is wrong. Do not repeat it in `missing`.

THE SAVED SET

<root>/herdr-app/data/checks/<id>/ has set.json and the pictures. <root> is the data folder of Workbench,
~/.local/share/herdr-workbench. A set never changes: a new save has a new and higher id. Times are ms since 1970. A key
with no value is null.

schema, at, session {tool, profile, id}, repo, checkout, branch, commit    the last four are null outside Git
rate, verdict, missing [{text, why, blocks}], groups [{name, checks}]      as in the file
checks      {text, note, failed, picture, command, review}, at most one of the last three
picture     {image, width, height, at, source}: a file in the folder, when it was made and its first path
command     {text, step, agent, at, end, folder, here, exit}: the step ID of the session record, its subagent or
            "", the folder or null if the record does not tell, and if that is in the checkout of the set
review      {name, start, at, ready, reason, report}: `at` is when the reviewer ended. A Workbench review also has `run`.
"""

import json
import os
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path += [str(SCRIPTS), str(SCRIPTS.parents[2] / "scripts")]
try:
    from workbench_skills.paths import scripts

    sys.path.append(str(scripts("artifacts")))
    from saved_sets import common, saver, store
    from saved_sets.common import Failure
except ImportError:
    # a copy of the skill for another tool, or the source
    print("Nothing saved: this copy of the skill is not in an installed Herdr Workbench, so it has no Checks panel.")
    sys.exit()

from checking.changes import changed, doubts
from checking.form import OWN, PROOFS, as_file, document, rate_limit, report
from checking.pictures import convert
from checking.proofs import prove

KIND = "checks"


def summary(content, checks):
    failed, missing = sum(check["failed"] for check in checks), len(content["missing"])
    parts = [f"rate {content['rate']}", f"{len(checks) - failed} passed"]
    if failed:
        parts.append(f"{failed} failed")
    if missing:
        parts.append(f"{missing} missing")
    return ", ".join(parts)


def save(source):
    live = saver.terminal()
    owner, where, folder = saver.identify(live), saver.place(), store.root(KIND)
    content, places = report(document(source), source.parent)
    checks = [check for _, check in places]
    prove(live, owner, where["checkout"] or os.getcwd(), places)
    highest, why = rate_limit(content, checks)
    if content["rate"] > highest:
        raise Failure(f"Nothing saved: rate can be at most {highest} {why}.")
    pictures = [(place, check["picture"]) for place, check in places if check["picture"]]
    with store.work_folder(folder) as work:
        stage = Path(work) / "set"
        stage.mkdir()
        if pictures:
            from concurrent.futures import ThreadPoolExecutor

            with ThreadPoolExecutor(6) as pool:
                jobs = [pool.submit(convert, place, picture, n, Path(work), stage)
                        for n, (place, picture) in enumerate(pictures, 1)]
                for job in jobs:
                    job.result()
        target = store.publish(folder, stage, [owner["tool"], owner["profile"], owner["id"]], {"session": owner, **where, **content}, OWN)
    print(f"Saved in {target}: {summary(content, checks)}. The user sees it in the Checks panel.")
    proofs = [proof for check in checks for name in PROOFS if (proof := check[name])]
    since = min((proof.get("start", proof["at"]) for proof in proofs), default=common.now())
    files = changed(live, owner, where["checkout"], since) if proofs else []
    if files:
        names = list(dict.fromkeys(os.path.basename(path) for _, path in files))[:2]
        names = [name if name.isprintable() else json.dumps(name) for name in names]
        count, more = len(files), len(files) - len(names)
        shown = ", ".join(names) + f" and {more} more" if more else " and ".join(names)
        print(f"{count} {'files' if count > 1 else 'file'} changed after these checks: {shown}.")
    for line in doubts(places, files):
        print(line)


def show():
    owner = saver.identify(saver.terminal())
    for path in store.folders(store.root(KIND)):
        try:
            file = path / "set.json"
            if file.is_symlink() or not file.is_file() or file.stat().st_nlink != 1:
                continue
            content = json.loads(file.read_text(encoding="utf-8"))
            if isinstance(content, dict) and saver.owns(owner, content.get("session")):
                return print(json.dumps(as_file(path, content), ensure_ascii=False, indent=1))
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue  # A newer save can remove a set at any time, and a damaged one is no report.
    print("This session has no report yet.")


def main(args):
    os.umask(0o077)
    if args in (["--help"], ["-h"]):
        print(__doc__.strip())
    elif len(args) == 2 and args[0] == "save":
        save(Path(args[1]).absolute())
    elif args == ["show"]:
        show()
    else:
        raise Failure("Use `checks.py save FILE.json` or `checks.py show`. `checks.py --help` describes the file.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except common.NoSession as reason:
        print(f"Nothing saved: {reason}")
    except Failure as failure:
        sys.exit(str(failure))
    except OSError as error:
        sys.exit(f"The report could not be saved or read: {error.strerror}.")
