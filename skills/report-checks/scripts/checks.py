"""Save the report of this session for the Checks panel of Herdr: a rate, what is missing and what was checked.

python3 -I checks.py save FILE.json   prove the report with the session record and save it
python3 -I checks.py show             print the saved report of this session as a file for `save`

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
          this checkout comes first. So run one plain command, such as `cd app && npm test`. After a pipe, `;`
          or `|| true`, or in a loop, the exit code does not tell if each command passed, and the save refuses it.
          Start with `set -o pipefail;` for a pipe, and avoid `$(...)`. Then it counts only if the script itself
          prints it on a line of its own, right after the command and as whole output, such as
          `npm test > log 2>&1; echo "exit=$?"; tail log`. Do not rely on `set -e`, because the way that some
          tools run commands turns it off.
          Start a server for it in a tool call of its own.
          Exit code 0 is a pass, and each other one a failure. If the right result is an error, such as a refused
          user, or a search that finds nothing, put it in a script that exits 0 only for that result, or use a note.
review    the name of an agent of the type `reviewer`: the description that you gave it, or its name in a Workbench
          run. Its verdict and its report come from the session record, so its newest run must have finished with a
          line `VERDICT: ready | reason` or `VERDICT: not ready | reason`.
failed    "failed": true with a picture or a note that shows a problem. For a command and a review, the session
          record says it. The `text` of a failed check says what is wrong. Do not repeat it in `missing`.

THE SAVED SET

<app home>/data/checks/<id>/ has set.json and the pictures. The app home is the herdr-app folder of this
Workbench installation. A set never changes: a new save has a new and higher id. Times are ms since 1970. A key
with no value is null.

schema, at, session {tool, profile, id}, repo, checkout, branch, commit    the last four are null outside Git
rate, verdict, missing [{text, why, blocks}], groups [{name, checks}]      as in the file
checks      {text, note, failed, picture, command, review}, at most one of the last three
picture     {image, width, height, at, source}: a file in the folder, when it was made and its first path
command     {text, step, agent, at, end, folder, here, exit}: the step ID of the session record, its subagent or
            "", the folder or null if the record does not tell, and if that is in the checkout of the set
review      {name, start, at, ready, reason, report}: `at` is when the reviewer ended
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
    # a copy of the skill for another tool, or the source
    print("Nothing saved: this copy of the skill is not in an installed Herdr Workbench, so it has no Checks panel.")
    sys.exit()
_spec = importlib.util.spec_from_file_location("sets", SHARED)
sets = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sets)
Failure = sets.Failure

KIND = "checks"
OWN = re.compile(r"set\.json|\d{1,2}\.png")
FILE_BYTES, PICTURE_BYTES = 256 * 1024, 50 * 1024 * 1024
GROUPS, CHECKS, MISSING = 8, 40, 12
NAME, TEXT, VERDICT, WHY, NOTE, PATH, AGENT, COMMAND = 40, 120, 200, 240, 400, 1000, 200, 20_000
PROOFS = ("picture", "command", "review")
FORMATS = ("png", "jpeg", "webp", "gif", "heic", "tiff")
VIEW = 1600  # pixels of the longest side
VERDICTS = re.compile(r"(?:^|\n)VERDICT: (ready|not ready) \| (.+)$")
OR_NOTE = "Or give a note in place of it."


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


def flag(value, where):
    if not isinstance(value, bool):
        raise Failure(f"{where} must be true or false.")
    return value


def listed(value, where, least, most):
    if not isinstance(value, list) or not least <= len(value) <= most:
        raise Failure(f"{where} must be a list of {least} to {most}.")
    return value


def one_check(value, where, folder):
    keys(value, where, ("text",), (*PROOFS, "note", "failed"))
    given = [name for name in PROOFS if name in value]
    if len(given) > 1:
        raise Failure(f"{where} can have only one of {', '.join(PROOFS)}.")
    if not given and "note" not in value:
        raise Failure(f"{where} needs a proof or a note. What nobody checked goes in `missing`.")
    if "failed" in value and given and given[0] != "picture":
        raise Failure(f"{where}: `failed` is only for a picture or a note. The session record says it for a {given[0]}.")
    check = {"text": text(value["text"], f"{where}: text", TEXT),
             "note": text(value["note"], f"{where}: note", NOTE) if "note" in value else None,
             "failed": flag(value.get("failed", False), f"{where}: failed"), **dict.fromkeys(PROOFS)}
    if "picture" in value:
        check["picture"] = {"source": os.path.abspath(folder / os.path.expanduser(text(value["picture"], f"{where}: picture", PATH)))}
    if "command" in value:
        check["command"] = {"text": text(value["command"], f"{where}: command", COMMAND, lines=True)}
    if "review" in value:
        check["review"] = {"name": text(value["review"], f"{where}: review", AGENT)}
    return check


def report(value, folder):
    """The checked file, and each of its checks with the place that a message names."""
    keys(value, "The file", ("rate", "verdict", "groups"), ("missing",))
    rate = value["rate"]
    if isinstance(rate, bool) or not isinstance(rate, int) or not 1 <= rate <= 10:
        raise Failure("rate must be a whole number from 1 to 10.")
    missing, groups, places = [], [], []
    for n, entry in enumerate(listed(value.get("missing", []), "missing", 0, MISSING), 1):
        where = f"Missing {n}"
        keys(entry, where, ("text", "why"), ("blocks",))
        missing.append({"text": text(entry["text"], f"{where}: text", TEXT), "why": text(entry["why"], f"{where}: why", WHY),
                        "blocks": flag(entry.get("blocks", False), f"{where}: blocks")})
    for n, entry in enumerate(listed(value["groups"], "groups", 0, GROUPS), 1):
        group = f"Group {n}"
        keys(entry, group, ("name", "checks"))
        checks = []
        for m, item in enumerate(listed(entry["checks"], f"{group}: checks", 1, CHECKS), 1):
            where = f"{group}, check {m}"
            check = one_check(item, where, folder)
            places.append((where, check))
            checks.append(check)
        groups.append({"name": text(entry["name"], f"{group}: name", NAME), "checks": checks})
    if len(places) > CHECKS:
        raise Failure(f"The groups can have {CHECKS} checks in all.")
    if not places and not missing:
        raise Failure("The file needs a check, or something that is missing.")
    return {"rate": rate, "verdict": text(value["verdict"], "verdict", VERDICT), "missing": missing, "groups": groups}, places


def rate_limit(content, checks):
    """The highest rate that the report allows, and why."""
    if not checks:
        return 3, "with no check"
    if any(check["failed"] for check in checks):
        return 4, "with a failed check"
    if any(entry["blocks"] for entry in content["missing"]):
        return 6, "if something that is missing blocks the release"
    if not any(c["picture"] or c["review"] or c["command"] and c["command"]["here"] for c in checks):
        return 7, "if only notes and commands that ran elsewhere, or in a folder that the record does not tell, prove the checks"
    return (9, "if something is missing") if content["missing"] else (10, "")


# The proofs. What the session record says counts, not the file.


def answer(live, owner, **asked):
    # A command is private, so the request goes to stdin.
    reply = sets.parsed(sets.program(sets.READER, text=json.dumps({"op": "work", "live": live, **asked})))
    if reply.get("status") != "ok" or not sets.owns(owner, reply.get("session")):
        raise Failure("The session record cannot be read now, so the report has no proof. Save again in a moment.")
    return reply


def run_of(reply):
    """The newest finished run of a command, and what is wrong with it."""
    step = reply.get("step")
    if not step:
        return None, "the session record has no finished run of exactly this command. Run it first, in a tool call of its own."
    if step["masked"]:
        return None, "the exit code of this run can be 0 after a failure. Run it as one plain command, with no pipe and no other command."
    if step["exit"] is None:
        return None, "this run was stopped, so it has no result. Run it again."
    # The shell found no program, so nothing was checked.
    if step["exit"] in (126, 127):
        return None, "the shell could not start this command. Correct it and run it again."
    if reply["later"]:
        return None, "a newer run of this command has no result, because it still runs or was stopped. Run it again."
    if reply["mixed"]:
        return None, "this command passed in one folder of the checkout and failed in another one, so its text does not tell which result you mean. Run it again with the folder in it, such as `cd /repo/api && npm test`."
    return {"step": step["id"], **{name: step[name] for name in ("agent", "at", "end", "folder", "exit")}, "here": bool(reply["here"])}, ""


def verdict_of(reply, name):
    """The verdict of the newest run of the reviewer with this name, and what is wrong with it."""
    named = [agent for agent in reply["agents"] if agent["name"].strip() == name]
    runs = [(run["start"], place, run) for place, agent in enumerate(named) for run in agent["runs"]]
    if not runs:
        old = " Or it is one of the oldest, which the record cannot show together with the others." if reply["cut"]["agents"] else ""
        return None, f"no agent of this session has this name. Give the description that you started it with.{old}"
    start, place, run = max(runs, key=lambda one: one[:2])
    if any(other != place and (one["end"] or start + 1) > start for _, other, one in runs):
        return None, "two agents with this name worked at the same time, or one never ended, so the name does not tell which one you mean. A new reviewer needs a name of its own."
    if run["state"] != "done":
        return None, "this reviewer has not finished." if run["state"] == "running" else "the last run of this reviewer was stopped."
    said = (run.get("report") or "").strip()
    if found := VERDICTS.search(said):
        return {"start": start, "at": run["end"] or start, "ready": found[1] == "ready", "reason": found[2], "report": said[:found.start()].strip()}, ""
    if named[place]["type"].split("-")[-1] != "reviewer":
        return None, "this agent is no `reviewer`, and the record has the verdict of only that type."
    return None, "the last report of this agent does not end with a line `VERDICT: ready | reason` or `VERDICT: not ready | reason`."


def prove(live, owner, folder, places):
    commands = {check["command"]["text"]: None for _, check in places if check["command"]}
    for command in commands:
        commands[command] = run_of(answer(live, owner, command=command, folder=folder))
    session = answer(live, owner) if any(check["review"] for _, check in places) else {}
    problems = []
    for where, check in places:
        kind = next((name for name in ("command", "review") if check[name]), None)
        if not kind:
            continue
        found, problem = commands[check["command"]["text"]] if kind == "command" else verdict_of(session, check["review"]["name"])
        if problem:
            problems.append(f"{where}: {problem} {OR_NOTE}")
            continue
        check[kind].update(found)
        check["failed"] = found["exit"] != 0 if kind == "command" else not found["ready"]
    if problems:
        raise Failure("\n".join(["Nothing saved, because the session record does not prove this:", *problems]))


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


def convert(where, picture, n, work, folder):
    """Put the view of a picture in the folder, and its facts in the report."""
    source = work / str(n)
    at = copy(picture["source"], source, where)
    facts = sips("-g", "format", "-g", "pixelWidth", "-g", "pixelHeight", source)
    facts = re.search(r"\n  format: (\w+)\n  pixelWidth: (\d+)\n  pixelHeight: (\d+)\n", facts)
    if not facts or facts[1] not in FORMATS:
        raise Failure(f"{where}: the file is not a picture that macOS can read.")
    image = folder / f"{n}.png"
    # -Z would also enlarge a small picture.
    size = ("-Z", VIEW) if max(int(facts[2]), int(facts[3])) > VIEW else ()
    sips("-s", "format", "png", *size, source, "--out", image)
    if not image.exists():
        raise Failure(f"{where}: macOS could not convert the picture.")
    with image.open("rb") as file:
        width, height = struct.unpack(">16x2I", file.read(24))
    os.utime(image, ns=(at * 1_000_000, at * 1_000_000))  # A later save can use this file again.
    picture.update(image=image.name, width=width, height=height, at=at)


# The answer to the agent


def changed(live, owner, checkout):
    """The files of the checkout that are not committed or that the session edited, each with the time of its last change."""
    if not checkout:
        return []
    listed = sets.program("git", "-C", checkout, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=all")
    found = {}
    for entry in filter(None, listed.split("\0")):
        try:
            found[entry[3:]] = os.lstat(os.path.join(checkout, entry[3:])).st_mtime_ns // 1_000_000
        except OSError:
            continue  # a deleted file
    try:
        edited = answer(live, owner)["files"]
    except Failure:
        edited = []  # The report is already saved.
    for file in edited:
        if file["checkout"] == checkout:
            path = os.path.relpath(file["path"], checkout)
            found[path] = max(found.get(path, 0), file["last"])
    return sorted(((at, path) for path, at in found.items()), reverse=True)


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


def summary(content, checks):
    failed, missing = sum(check["failed"] for check in checks), len(content["missing"])
    parts = [f"rate {content['rate']}", f"{len(checks) - failed} passed"]
    if failed:
        parts.append(f"{failed} failed")
    if missing:
        parts.append(f"{missing} missing")
    return ", ".join(parts)


def save(source):
    live = sets.terminal()
    owner, where, folder = sets.session(live), sets.place(), sets.root(KIND)
    content, places = report(document(source), source.parent)
    checks = [check for _, check in places]
    prove(live, owner, where["checkout"] or os.getcwd(), places)
    highest, why = rate_limit(content, checks)
    if content["rate"] > highest:
        raise Failure(f"Nothing saved: rate can be at most {highest} {why}.")
    pictures = [(place, check["picture"]) for place, check in places if check["picture"]]
    with sets.work_folder(folder) as work:
        stage = Path(work) / "set"
        stage.mkdir()
        if pictures:
            with ThreadPoolExecutor(6) as pool:
                jobs = [pool.submit(convert, place, picture, n, Path(work), stage)
                        for n, (place, picture) in enumerate(pictures, 1)]
                for job in jobs:
                    job.result()
        target = sets.publish(folder, stage, [owner["tool"], owner["profile"], owner["id"]], {"session": owner, **where, **content}, OWN)
    print(f"Saved in {target}: {summary(content, checks)}. The user sees it in the Checks panel.")
    for line in doubts(places, changed(live, owner, where["checkout"])):
        print(line)


def as_file(path, content):
    """A set as a file for `save`. Its pictures are those of the set."""
    groups = []
    for group in content["groups"]:
        checks = []
        for check in group["checks"]:
            picture, command, review = (check[name] for name in PROOFS)
            shown = {"text": check["text"]}
            if picture and OWN.fullmatch(picture["image"]):
                shown["picture"] = str(path / picture["image"])
            if command:
                shown["command"] = command["text"]
            if review:
                shown["review"] = review["name"]
            if check["note"]:
                shown["note"] = check["note"]
            if check["failed"] and not command and not review:
                shown["failed"] = True
            checks.append(shown)
        groups.append({"name": group["name"], "checks": checks})
    return {"rate": content["rate"], "verdict": content["verdict"], "missing": content["missing"], "groups": groups}


def show():
    owner = sets.session(sets.terminal())
    for path in sets.folders(sets.root(KIND)):
        try:
            file = path / "set.json"
            if file.is_symlink() or not file.is_file() or file.stat().st_nlink != 1:
                continue
            content = json.loads(file.read_text(encoding="utf-8"))
            if isinstance(content, dict) and sets.owns(owner, content.get("session")):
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
    except sets.NoSession as reason:
        print(f"Nothing saved: {reason}")
    except Failure as failure:
        sys.exit(str(failure))
    except OSError as error:
        sys.exit(f"The report could not be saved or read: {error.strerror}.")
