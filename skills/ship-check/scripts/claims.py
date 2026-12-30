"""Save what this session claims, each claim with its evidence, for the Checks panel of Herdr.

python3 -I claims.py save FILE.json   check the claims and save them as one set
python3 -I claims.py list             print the saved sets of this session as JSON, newest first

Run it in the checkout that you changed. A save replaces the earlier set of the same session, repo and branch,
so give all claims again. A subagent saves the set of its main session, so let one agent save.

An invalid file exits 1 and changes nothing. Where Herdr cannot show the claims of this session, nothing is
saved: the output says why, and the exit code is 0.

THE FILE

{"claims": [
  {"text": "The Total column fits at 1024 px", "picture": "/tmp/after.png"},
  {"text": "The tests of the table pass", "command": "npm test -- table"},
  {"text": "Old invoices keep their total"}
]}

claims    1 to 12. `text` has at most 160 characters on one line. The evidence is one picture or one command,
          or nothing if you did not check the claim.
picture   a PNG, JPEG, WebP, GIF, HEIC or TIFF file of at most 50 MB, no link. A path is relative to the JSON
          file. The set keeps a view of at most 1600 px, so show one screen and not a long page. A picture of
          an earlier set can be used again, by the path that `list` gives.
command   the whole text of the command as you ran it in an earlier tool call of this session. The exit code,
          the time and the folder come from the session record, not from you: the newest run in this checkout
          counts, and a run elsewhere is no evidence. So run one plain command, such as `cd app && npm test`.
          After a pipe, `;` or `|| true`, or in a loop, the exit code does not tell if the command passed.
          Start with `set -o pipefail;` for a pipe, and avoid `$(...)`. Then it counts only if the script
          itself prints it on a line of its own, right after the command and as whole output, such as
          `npm test > log 2>&1; echo "exit=$?"; tail log`. Do not rely on `set -e`, because the way that some
          tools run commands turns it off.

THE SAVED SET

<app home>/data/session-visuals/<id>/ has set.json and the pictures. The app home is the herdr-app folder of
this Workbench installation. A set never changes: a new save has a new and higher id. Times are ms since 1970.
A key with no value is null.

schema      1
at          when the set was saved
session     {tool, profile, id}: the command of the tool, its account and the session ID
repo        `git rev-parse --path-format=absolute --git-common-dir`, the same in each worktree
checkout, branch, commit    branch is null with a detached HEAD, all four are null outside Git
visuals     the pictures: `kind` picture, `image` and `thumb`, two file names in the folder, `width` and
            `height` of the image, `source`, the path that the agent gave, and `at`, when that file was last
            written. `when` is always `after`, and Checks needs it. A set of an older version can also
            have pages and diagrams here
claims      {text, visual, command, run}. `visual` is the place of the picture in `visuals`, from 1. `run` is
            null if the record has no finished run of the command, else {step, agent, at, end, folder, here,
            masked, exit} of the newest run in this checkout, or elsewhere if there is none here:
            step, agent     the step ID of the session record, and its subagent or ""
            folder          the real path where the command ran, or null if the record does not tell
            here            true if `folder` is in this checkout, or in this folder outside Git
            masked          true if the exit code can be 0 although the command failed
            exit            the exit code, or null if the run was stopped or `masked`, or if its
                            `folder` is known and not `here`. It proves nothing with no `folder`.
"""

import importlib.util
import json
import os
import re
import shutil
import struct
import sys
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
SHARED = HERE.parents[2] / "bin/workbench-sets.py"
if not SHARED.exists():
    print("Nothing saved: only a Claude Code or Codex session of Herdr Workbench has claims.")  # a copy of the skill for another tool
    sys.exit()
_spec = importlib.util.spec_from_file_location("sets", SHARED)
sets = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sets)
Failure = sets.Failure

KIND = "session-visuals"
# Older versions also saved pages and their drawings.
OWN = re.compile(r"set\.json|[1-6]\.html|\d{1,2}(-thumb|-\d+-(light|dark))?\.png")
FILE_BYTES, PICTURE_BYTES = 256 * 1024, 50 * 1024 * 1024
CLAIMS, CLAIM, PATH, COMMAND = 12, 160, 1000, 20_000
FORMATS = ("png", "jpeg", "webp", "gif", "heic", "tiff")
VIEW, THUMB = 1600, 720  # pixels of the longest side


def last_run(live, owner, command, folder):
    """The newest finished run of a command, in this checkout if it has one, or None."""
    # The command is private, so it goes to stdin.
    request = {"op": "work", "live": live, "command": command, "folder": folder}
    reply = sets.parsed(sets.program(sets.READER, text=json.dumps(request)))
    if reply.get("status") != "ok" or not sets.owns(owner, reply.get("session")) or not reply.get("step"):
        return None
    step, here = reply["step"], reply["here"]
    # A panel must not take the exit code of another checkout for one of this checkout.
    hidden = step["masked"] or step["folder"] and not here
    return {"step": step["id"], "agent": step["agent"], "at": step["at"], "end": step["end"],
            "folder": step["folder"], "here": here, "masked": step["masked"],
            "exit": None if hidden else step["exit"]}


# The file. A message never has text of it, which can be private.


def document(source):
    try:
        with source.open("rb") as file:
            data = file.read(FILE_BYTES + 1)
    except OSError as error:
        raise Failure(f"Cannot read the file: {error.strerror}.") from None
    if len(data) > FILE_BYTES:
        raise Failure(f"The file has more than {FILE_BYTES // 1024} KB.")
    try:
        return json.loads(data)
    except json.JSONDecodeError as error:
        raise Failure(f"The file is not valid JSON: {error.msg} at line {error.lineno}, column {error.colno}.") from None
    except (ValueError, RecursionError):
        raise Failure("The file is not valid JSON.") from None


def keys(value, where, required, optional=()):
    if not isinstance(value, dict):
        raise Failure(f"{where} must be an object.")
    if missing := [name for name in required if name not in value]:
        raise Failure(f"{where} needs {', '.join(missing)}.")
    if not set(value) <= {*required, *optional}:
        raise Failure(f"{where} can have only {', '.join((*required, *optional))}.")


def text(value, where, limit, lines=False):
    value = value.strip() if isinstance(value, str) else ""
    if not 0 < len(value) <= limit:
        raise Failure(f"{where} must be text of 1 to {limit} characters.")
    # Cs is half a character, which UTF-8 cannot save.
    if any(unicodedata.category(c) in ("Cc", "Cs", "Zl", "Zp") and not (lines and c in "\n\t") for c in value):
        raise Failure(f"{where} has a line break or a control character.")
    return value


def check(value, folder):
    """The claims of the file, and a visual for each picture with the claim that a message names."""
    keys(value, "The file", ("claims",))
    given = value["claims"]
    if not isinstance(given, list) or not 1 <= len(given) <= CLAIMS:
        raise Failure(f"claims must be a list of 1 to {CLAIMS}.")
    visuals, claims = [], []
    for n, entry in enumerate(given, 1):
        where = f"Claim {n}"
        keys(entry, where, ("text",), ("picture", "command"))
        said, picture, command = text(entry["text"], f"{where}: text", CLAIM), entry.get("picture"), entry.get("command")
        if picture is not None and command is not None:
            raise Failure(f"{where} can have a picture or a command, not both.")
        if picture is not None:
            source = os.path.abspath(folder / os.path.expanduser(text(picture, f"{where}: picture", PATH)))
            visuals.append((where, {"kind": "picture", "when": "after", "source": source}))
        claims.append({"text": said, "visual": None if picture is None else len(visuals),
                       "command": None if command is None else text(command, f"{where}: command", COMMAND, lines=True), "run": None})
    return visuals, claims


# The pictures


def copy(source, target, where):
    """Copy a picture, so that each later step reads the file that was checked. Returns its time."""
    try:
        file = sets.opened(source, PICTURE_BYTES, "the picture")
    except Failure as failure:
        raise Failure(f"{where}: {failure}") from None
    with file, target.open("xb") as output:
        shutil.copyfileobj(file, output)
        return min(os.fstat(file.fileno()).st_mtime_ns // 1_000_000, sets.now())


def sips(*args):
    return sets.program("/usr/bin/sips", *args)


def shrink(source, target, limit, longest):
    # -Z would also enlarge a small picture.
    size = ("-Z", limit) if longest > limit else ()
    sips("-s", "format", "png", *size, source, "--out", target)


def convert(where, entry, n, work, folder):
    """Put the view and the thumbnail of a picture in the folder, and their facts in its entry."""
    source = work / str(n)
    at = copy(entry["source"], source, where)
    facts = sips("-g", "format", "-g", "pixelWidth", "-g", "pixelHeight", source)
    facts = re.search(r"\n  format: (\w+)\n  pixelWidth: (\d+)\n  pixelHeight: (\d+)\n", facts)
    if not facts or facts[1] not in FORMATS:
        raise Failure(f"{where}: the file is not a picture that macOS can read.")
    image, thumb = folder / f"{n}.png", folder / f"{n}-thumb.png"
    shrink(source, image, VIEW, max(int(facts[2]), int(facts[3])))
    if image.exists():
        with image.open("rb") as file:
            width, height = struct.unpack(">16x2I", file.read(24))
        shrink(image, thumb, THUMB, max(width, height))
    if not thumb.exists():
        raise Failure(f"{where}: macOS could not convert the picture.")
    os.utime(image, ns=(at * 1_000_000, at * 1_000_000))  # A later save can use this file again.
    entry.update(at=at, image=image.name, thumb=thumb.name, width=width, height=height)


def evidence(entry):
    if entry["visual"]:
        return "a picture"
    if not entry["command"]:
        return "no evidence"
    run = entry["run"]
    if not run:
        return "no evidence, because the session reader found no finished run of exactly this command"
    if not run["folder"]:
        return ("no evidence, because the session record does not tell in which folder the command ran: "
                "run it in this checkout as one plain command and save again")
    if not run["here"]:
        return f"no evidence, because the command ran in {run['folder']}: run it in this checkout and save again"
    if run["masked"]:
        return "result hidden, because the exit code can be 0 after a failure: run one plain command and save again"
    return "the run was stopped" if run["exit"] is None else f"exit code {run['exit']}"


def save(source):
    live = sets.terminal()
    owner, where, folder = sets.session(live), sets.place(), sets.root(KIND)
    top = where["checkout"] or os.getcwd()
    visuals, claims = check(document(source), source.parent)
    with sets.work_folder(folder) as work:
        stage = Path(work) / "set"
        stage.mkdir()
        with ThreadPoolExecutor(6) as pool:
            list(pool.map(lambda one: convert(*one[1], one[0], Path(work), stage), enumerate(visuals, 1)))
        runs = {command: last_run(live, owner, command, top)
                for command in dict.fromkeys(entry["command"] for entry in claims) if command}
        for entry in claims:
            entry["run"] = runs.get(entry["command"])
        about = [owner["tool"], owner["profile"], owner["id"], where["repo"], where["branch"]]
        target = sets.publish(folder, stage, about, {"session": owner, **where, "visuals": [entry for _, entry in visuals], "claims": claims}, OWN)
    print(f"Saved {len(claims)} {'claim' if len(claims) == 1 else 'claims'} in {target}. The user sees them in the Checks panel.")
    for n, entry in enumerate(claims, 1):
        print(f"Claim {n}: {evidence(entry)}")


def listed(path, content):
    """A set with its claims as in the file, and the evidence that each one has now."""
    claims = []
    for entry in content["claims"]:
        claim = {"text": entry["text"]}
        if entry["visual"]:
            image = content["visuals"][entry["visual"] - 1].get("image")
            claim["picture"] = str(path / image) if image and OWN.fullmatch(image) else None
        if entry["command"]:
            claim["command"] = entry["command"]
        claims.append({**claim, "evidence": evidence(entry)})
    return {"folder": str(path), **{name: content[name] for name in ("at", "repo", "checkout", "branch", "commit")}, "claims": claims}


def show():
    owner, found = sets.session(sets.terminal()), []
    for path in sets.folders(sets.root(KIND)):
        try:
            file = path / "set.json"
            if file.is_symlink() or not file.is_file() or file.stat().st_nlink != 1:
                continue
            content = json.loads(file.read_text(encoding="utf-8"))
            # The user made the sets `by` the panel of an older version.
            if isinstance(content, dict) and sets.owns(owner, content.get("session")) and not content.get("by"):
                found.append(listed(path, content))
        except (OSError, ValueError, KeyError, IndexError, TypeError, AttributeError):
            continue  # A newer save can remove a set at any time, and a damaged one has no claims.
    print(json.dumps(found, ensure_ascii=False, indent=1))


def main(args):
    os.umask(0o077)
    if args in (["--help"], ["-h"]):
        print(__doc__.strip())
    elif len(args) == 2 and args[0] == "save":
        save(Path(args[1]).absolute())
    elif args == ["list"]:
        show()
    else:
        raise Failure("Use `claims.py save FILE.json` or `claims.py list`. `claims.py --help` describes the file.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except sets.NoSession as reason:
        print(f"Nothing saved: {reason}")
    except Failure as failure:
        sys.exit(str(failure))
    except OSError as error:
        sys.exit(f"The claims could not be saved or read: {error.strerror}.")
