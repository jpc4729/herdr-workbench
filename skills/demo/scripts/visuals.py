"""Save pictures, diagrams and claims of this session for the Visuals panel of Herdr.

python3 -I visuals.py save < doc.json   check the document and save it as one set
python3 -I visuals.py list              print the saved sets of this session as JSON, newest first

Run it in the checkout that you changed. Give text only on stdin, never in an argument.
A save replaces the earlier set of the same session, repo and branch, so send all visuals
and claims again. A subagent saves the set of its main session, so let one agent save. A
picture can be one of an earlier set, by its path in the folder that `list` gives.

An invalid document exits 1 and changes nothing. Where Herdr cannot show the set of this session,
nothing is saved: the output says why and the exit code is 0.

THE DOCUMENT

{
  "visuals": [
    {"kind": "picture", "when": "after", "label": "1024 px", "caption": "The Total column fits",
     "picture": "/tmp/after.png", "files": ["src/table.tsx"]},
    {"kind": "flow", "when": "after", "label": "flow", "caption": "A failed webhook is tried again",
     "boxes": [
       {"name": "Send webhook", "state": "changed", "column": 1, "row": 1, "file": "src/send.ts"},
       {"name": "Retry queue", "state": "new", "column": 2, "row": 1, "file": "src/queue.ts"},
       {"name": "Customer API", "state": "unchanged", "column": 2, "row": 2}],
     "arrows": [
       {"from": "Send webhook", "to": "Retry queue", "label": "on error"},
       {"from": "Retry queue", "to": "Customer API"}]},
    {"kind": "table", "when": "after", "label": "tables", "caption": "Each retry has its own row",
     "boxes": [
       {"name": "retries", "state": "new", "column": 1, "row": 1, "file": "db/0042_retries.sql",
        "fields": [{"name": "webhook_id uuid", "state": "new"}]}]}
  ],
  "claims": [
    {"text": "The table fits at 1024 px", "visual": 1},
    {"text": "The tests pass", "command": "npm test"},
    {"text": "Long names still wrap"}
  ]
}

visuals   0 to 6, in the order to show. `when` is after or before. A before and its after have
          the same `label`, and no two visuals have the same `when` and `label`.
picture   a PNG, JPEG, WebP, GIF, HEIC or TIFF file of at most 50 MB, no link. The set keeps a
          view of at most 1600 px and a thumbnail, so show one screen and not a long page.
files     the changed files that the picture shows, 0 to 20. All files are relative to the top
          folder of the checkout, or absolute.
boxes     1 to 12, each with its own name and its own cell: column 1 to 3, row 1 to 4. `state` is
          new, changed or unchanged. Leave out `file` for a part outside the repo. In a table, a
          box can have 1 to 8 `fields`.
arrows    0 to 16, between two different boxes by name, one for each direction. `label` is optional.
claims    0 to 12. The evidence is one picture, by its place in `visuals` from 1, or one command,
          or nothing if you did not check it. A diagram is no evidence. Give the whole text of the command as you ran it in
          an earlier tool call of this session. The exit code, the time and the folder come from the
          session record, not from you: the newest run in this checkout counts, and a run elsewhere
          is no evidence. So run one plain command, such as `cd app && npm test`. After a pipe,
          `;` or `|| true`, or in a loop, the exit code does not tell if the command passed.
          Start with `set -o pipefail;` for a pipe, and avoid `$(...)`.
          Then it counts only if the script itself prints it on a line of its own, right after the
          command and as whole output, such as `npm test > log 2>&1; echo "exit=$?"; tail log`.
          Do not rely on `set -e`, because the way that some tools run commands turns it off.
length    label 24, name 40, label of an arrow 30, caption 120 and text 160 characters, on one line.

THE SAVED SET

<app home>/data/session-visuals/<id>/set.json, with the pictures beside it. The app home is
the herdr-app folder of this Workbench installation. A set appears whole and never changes: a new save has a
new id and removes the old folder. A higher id is newer. Ignore names that start with a dot. Each
save keeps the newest 200 sets, at most 90 days old and 500 MB in all. Times are ms since 1970.
A key with no value is null.

schema      1
at          when the set was saved
session     {tool, profile, id}: the command of the tool, its account and the session ID
repo        `git rev-parse --path-format=absolute --git-common-dir`, the same in each worktree
checkout, branch, commit    branch is null with a detached HEAD, all four are null outside Git
visuals     as in the document, plus `at` and with absolute `files`, which for a diagram are the
            files of its boxes. A picture has, in place of `picture`: `image` and `thumb`, two file
            names in the folder; `width` and `height` of the image; `source`, the path that the
            agent gave. Its `at` is when that file was last written.
claims      {text, visual, command, run}. `run` is null if the record has no finished run of the
            command, else {step, agent, at, end, folder, here, masked, exit} of the newest run in
            this checkout, or of the newest run elsewhere if there is none:
            step, agent     the step ID of the session record, and its subagent or ""
            folder          the real path where the command ran, or null if the record does not tell
            here            true if `folder` is in this checkout, or in this folder outside Git
            masked          true if the exit code can be 0 although the command failed
            exit            the exit code, or null if the run was stopped or `masked`, or if its
                            `folder` is known and not `here`. It proves nothing with no `folder`.
"""

import fcntl
import hashlib
import json
import os
import re
import shutil
import stat
import struct
import subprocess as sp
import sys
import tempfile
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from pathlib import Path

SCHEMA = 1
DOCUMENT_BYTES = 256 * 1024
VISUALS, FILES, BOXES, FIELDS, ARROWS, CLAIMS = 6, 20, 12, 8, 16, 12
COLUMNS, ROWS = 3, 4
LABEL, NAME, ARROW_LABEL, CAPTION, CLAIM, PATH, COMMAND = 24, 40, 30, 120, 160, 1000, 20_000
STATES = ("new", "changed", "unchanged")
PICTURE_BYTES = 50 * 1024 * 1024
FORMATS = ("png", "jpeg", "webp", "gif", "heic", "tiff")
VIEW, THUMB = 1600, 720  # pixels of the longest side. The panel's preview is 368 points wide.

KEEP = 200
KEEP_MS = 90 * 24 * 60 * 60 * 1000
KEEP_BYTES = 500 * 1000 * 1000
LEFT_SECONDS = 60 * 60  # A save takes seconds, so an older work folder is from one that was killed.
ID = re.compile(r"\d{13}-[0-9a-f]{16}")
WORK = ".work-"
OWN = re.compile(r"set\.json|[1-6](-thumb)?\.png")

ROOT = Path(__file__).resolve().parents[3]
READER = ROOT / "bin/workbench-search"
TOOLS = ("claude", "codex")


class Failure(Exception):
    """What is wrong with the document or the save. It never has text of the document."""


class NoSession(Exception):
    """Why no panel could show a set of this process."""


def now():
    return time.time_ns() // 1_000_000


def program(*args, text="", seconds=20):
    """The output of a command, or "" if it fails."""
    env = {"PATH": os.pathsep.join(part for part in os.get_exec_path() if os.path.isabs(part)) or os.defpath,
           "HOME": os.environ["HOME"], "XDG_STATE_HOME": str(ROOT / "state"), "XDG_CONFIG_HOME": str(ROOT / "config")}
    if args[0] == "git":
        env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull, GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="")
    if args[0] == "hc" and re.fullmatch(r"[A-Za-z0-9_-]+", os.environ.get("HC_SESSION", "")):
        env["HC_SESSION"] = os.environ["HC_SESSION"]
    try:
        done = sp.run([str(arg) for arg in args], env=env, input=text, stdout=sp.PIPE, stderr=sp.DEVNULL,
                      encoding="utf-8", timeout=seconds, check=False)
    except (OSError, ValueError, sp.SubprocessError):
        return ""
    return "" if done.returncode else done.stdout


def parsed(output):
    """The JSON object of an output, or {}."""
    try:
        value = json.loads(output)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


# The session


def ancestors():
    parents = dict(line.split() for line in program("ps", "-axo", "pid=,ppid=").splitlines())
    pid, found = str(os.getpid()), set()
    while pid in parents and pid not in found:
        found.add(pid)
        pid = parents[pid]
    return found


def terminal():
    """The agent that this Herdr terminal shows, as the session reader wants it."""
    address = os.environ.get("HC_TERMINAL_ID")
    if not address or not re.fullmatch(r"t[a-z0-9]+", address):
        raise NoSession("this is no Herdr terminal.")
    pane = parsed(program("hc", "get", address, "--json", seconds=5))
    if pane.get("address") != address or pane.get("machine"):
        raise NoSession("Herdr does not know this terminal.")
    shown = pane.get("foreground")
    if not shown:
        raise NoSession("Herdr does not know this terminal.")
    # `claude` names its process after its version.
    names = [Path(name).name for name in (*(shown.get("argv") or [])[:1], shown["name"])]
    tool = next((name for name in names if name in TOOLS), None)
    if not tool:
        raise NoSession("the terminal shows no session that the panel can read.")
    # The daemon of `codex` can keep the address of a terminal that now shows another session.
    if str(shown["pid"]) not in ancestors():
        raise NoSession("the terminal shows another session than this one.")
    return {"tool": tool, "pid": shown["pid"], "cwd": shown["cwd"]}


def session(live):
    request = {"op": "identify", "live": [live]}
    (found,) = parsed(program(READER, json.dumps(request))).get("live") or [{}]
    if not found.get("id") or not found.get("profile"):
        raise NoSession("the session reader of Herdr could not identify this session.")
    return {name: found[name] for name in ("tool", "profile", "id")}


def owns(owner, record):
    return isinstance(record, dict) and all(record.get(name) == value for name, value in owner.items())


def last_run(live, owner, command, folder):
    """The newest finished run of a command, in this checkout if it has one, or None."""
    # The command is private, so it goes to stdin.
    request = {"op": "work", "live": live, "command": command, "folder": folder}
    reply = parsed(program(READER, text=json.dumps(request)))
    if reply.get("status") != "ok" or not owns(owner, reply.get("session")) or not reply.get("step"):
        return None
    step, here = reply["step"], reply["here"]
    # A panel must not take the exit code of another checkout for one of this checkout.
    hidden = step["masked"] or step["folder"] and not here
    return {"step": step["id"], "agent": step["agent"], "at": step["at"], "end": step["end"],
            "folder": step["folder"], "here": here, "masked": step["masked"],
            "exit": None if hidden else step["exit"]}


def git(*args):
    return program("git", *args).strip() or None


def place():
    top, _, common = (git("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir") or "").partition("\n")
    return {"repo": common or None, "checkout": top or None,
            "branch": git("symbolic-ref", "--quiet", "--short", "HEAD"),
            "commit": git("rev-parse", "--quiet", "--verify", "HEAD")}


# The document


def document(data):
    if len(data) > DOCUMENT_BYTES:
        raise Failure(f"The document has more than {DOCUMENT_BYTES // 1024} KB.")
    try:
        return json.loads(data)
    except json.JSONDecodeError as error:
        raise Failure(f"Stdin is not valid JSON: {error.msg} at line {error.lineno}, column {error.colno}.") from None
    except (ValueError, RecursionError):
        raise Failure("Stdin is not valid JSON.") from None


def keys(value, where, required, optional=()):
    if not isinstance(value, dict):
        raise Failure(f"{where} must be an object.")
    if missing := [name for name in required if name not in value]:
        raise Failure(f"{where} needs {', '.join(missing)}.")
    # An unknown key can be private text, so the message gives only the known ones.
    if not set(value) <= {*required, *optional}:
        raise Failure(f"{where} can have only {', '.join((*required, *optional))}.")


def items(value, where, limit, least=0):
    if value is None and not least:
        return []
    if not isinstance(value, list) or not least <= len(value) <= limit:
        raise Failure(f"{where} must be a list of {least} to {limit}.")
    return value


def text(value, where, limit, lines=False):
    value = value.strip() if isinstance(value, str) else ""
    if not 0 < len(value) <= limit:
        raise Failure(f"{where} must be text of 1 to {limit} characters.")
    # Cs is half a character, which UTF-8 cannot save.
    if any(unicodedata.category(c) in ("Cc", "Cs", "Zl", "Zp") and not (lines and c in "\n\t") for c in value):
        raise Failure(f"{where} has a line break or a control character.")
    return value


def one_of(value, where, choices):
    if value not in choices:
        raise Failure(f"{where} must be {', '.join(choices[:-1])} or {choices[-1]}.")
    return value


def number(value, where, limit):
    if type(value) is not int or not 1 <= value <= limit:
        raise Failure(f"{where} must be a number from 1 to {limit}.")
    return value


def file_path(value, where, top):
    # The session record has real paths, so the panel can compare them.
    return os.path.realpath(os.path.join(top, text(value, where, PATH)))


def field(value, where):
    keys(value, where, ("name", "state"))
    return {"name": text(value["name"], f"{where}: name", NAME), "state": one_of(value["state"], f"{where}: state", STATES)}


def box(value, where, kind, top):
    keys(value, where, ("name", "state", "column", "row"), ("file", "fields") if kind == "table" else ("file",))
    checked = {**field({"name": value["name"], "state": value["state"]}, where),
               "column": number(value["column"], f"{where}: column", COLUMNS),
               "row": number(value["row"], f"{where}: row", ROWS),
               "file": None if value.get("file") is None else file_path(value["file"], f"{where}: file", top)}
    if kind == "table":
        fields = items(value.get("fields"), f"{where}: fields", FIELDS)
        checked["fields"] = [field(entry, f"{where}, field {n}") for n, entry in enumerate(fields, 1)]
    return checked


def arrow(value, where, names):
    keys(value, where, ("from", "to"), ("label",))
    for end in ("from", "to"):
        if value[end] not in names:
            raise Failure(f"{where}: `{end}` is not the name of a box.")
    if value["from"] == value["to"]:
        raise Failure(f"{where} must go to another box.")
    label = value.get("label")
    return {"from": value["from"], "to": value["to"],
            "label": None if label is None else text(label, f"{where}: label", ARROW_LABEL)}


def unique(values, where, what):
    if len(set(values)) < len(values):
        raise Failure(f"{where}: two {what}.")


def diagram(value, where, top):
    boxes = [box(entry, f"{where}, box {n}", value["kind"], top)
             for n, entry in enumerate(items(value["boxes"], f"{where}: boxes", BOXES, 1), 1)]
    names = [entry["name"] for entry in boxes]
    unique(names, where, "boxes have the same name")
    unique([(entry["column"], entry["row"]) for entry in boxes], where, "boxes are in the same cell")
    arrows = [arrow(entry, f"{where}, arrow {n}", names)
              for n, entry in enumerate(items(value.get("arrows"), f"{where}: arrows", ARROWS), 1)]
    unique([(entry["from"], entry["to"]) for entry in arrows], where, "arrows have the same start and end")
    files = dict.fromkeys(entry["file"] for entry in boxes if entry["file"])
    return {"at": now(), "files": list(files), "boxes": boxes, "arrows": arrows}


def picture(value, where, top):
    files = items(value.get("files"), f"{where}: files", FILES)
    source = os.path.abspath(os.path.expanduser(text(value["picture"], f"{where}: picture", PATH)))
    return {"files": [file_path(entry, f"{where}, file {n}", top) for n, entry in enumerate(files, 1)], "source": source}


def visual(value, where, top):
    kind = one_of(value.get("kind") if isinstance(value, dict) else None, f"{where}: kind", ("picture", "flow", "table"))
    details, optional = ("picture", "files") if kind == "picture" else ("boxes", "arrows")
    keys(value, where, ("kind", "when", "label", "caption", details), (optional,))
    return {"kind": kind, "when": one_of(value["when"], f"{where}: when", ("after", "before")),
            "label": text(value["label"], f"{where}: label", LABEL),
            "caption": text(value["caption"], f"{where}: caption", CAPTION),
            **(picture if kind == "picture" else diagram)(value, where, top)}


def claim(value, where, visuals):
    keys(value, where, ("text",), ("visual", "command"))
    shown, command = value.get("visual"), value.get("command")
    if shown is not None and command is not None:
        raise Failure(f"{where} can have a visual or a command, not both.")
    pictures = [n for n, entry in enumerate(visuals, 1) if entry["kind"] == "picture"]
    if shown is not None and (type(shown) is not int or shown not in pictures):
        raise Failure(f"{where}: visual must be the place of a picture in `visuals`, from 1. A diagram is no evidence.")
    return {"text": text(value["text"], f"{where}: text", CLAIM), "visual": shown,
            "command": None if command is None else text(command, f"{where}: command", COMMAND, lines=True), "run": None}


def check(value, top):
    keys(value, "The document", (), ("visuals", "claims"))
    visuals = [visual(entry, f"Visual {n}", top) for n, entry in enumerate(items(value.get("visuals"), "visuals", VISUALS), 1)]
    unique([(entry["when"], entry["label"]) for entry in visuals], "visuals", "have the same `when` and `label`")
    claims = [claim(entry, f"Claim {n}", visuals) for n, entry in enumerate(items(value.get("claims"), "claims", CLAIMS), 1)]
    if not visuals and not claims:
        raise Failure("The document has no visual and no claim.")
    return visuals, claims


# The pictures


def copy(source, target, where):
    """Copy a picture, so that each later step reads the file that was checked. Returns its time."""
    try:
        with open(source, "rb", opener=lambda path, flags: os.open(path, flags | os.O_NOFOLLOW | os.O_NONBLOCK)) as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > PICTURE_BYTES:
                raise Failure(f"{where}: the picture must be a file of at most {PICTURE_BYTES // 1024 ** 2} MB.")
            with target.open("xb") as output:
                shutil.copyfileobj(file, output)
    except OSError as error:
        why = "it is a link" if os.path.islink(source) else error.strerror
        raise Failure(f"{where}: cannot copy the picture: {why}.") from None
    return min(info.st_mtime_ns // 1_000_000, now())


def sips(*args):
    return program("/usr/bin/sips", *args)


def shrink(source, target, limit, longest):
    # -Z would also enlarge a small picture.
    size = ("-Z", limit) if longest > limit else ()
    sips("-s", "format", "png", *size, source, "--out", target)


def convert(entry, n, work, folder):
    """Put the view and the thumbnail of a picture in the folder, and their facts in its entry."""
    where, source = f"Visual {n}", work / str(n)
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


# The folder of the sets


def root():
    home = ROOT / "herdr-app"
    if home.is_symlink():
        raise Failure("The Herdr app folder must not be a link.")
    if not home.is_dir():
        raise NoSession("the Herdr app has no folder here.")
    folder = home / "data/session-visuals"
    for path in (folder.parent, folder):
        path.mkdir(mode=0o700, exist_ok=True)
        if path.is_symlink():
            raise Failure("data/session-visuals in the Herdr app home must not be a link.")
    folder.chmod(0o700)
    return folder


def work_folder(folder):
    """A folder that vanishes at the end, on the same disk so that a rename moves a whole set."""
    return tempfile.TemporaryDirectory(prefix=WORK, dir=folder)


def folders(folder):
    """The folders of the sets, newest first."""
    with os.scandir(folder) as entries:
        names = [entry.name for entry in entries if ID.fullmatch(entry.name) and entry.is_dir(follow_symlinks=False)]
    return [folder / name for name in sorted(names, reverse=True)]


def size(path):
    """The bytes of a set, or None if the folder has something that this helper did not write."""
    total = 0
    with os.scandir(path) as entries:
        for entry in entries:
            if not OWN.fullmatch(entry.name) or not entry.is_file(follow_symlinks=False):
                return None
            total += entry.stat(follow_symlinks=False).st_size
    return total


def sweep(folder):
    """Remove the sets that a newer one replaced or that are over a limit. Needs the lock."""
    seen, total, oldest = set(), 0, now() - KEEP_MS
    with work_folder(folder) as work:
        for path in folders(folder):
            at, key = path.name.split("-")
            used = size(path)
            if used is None:
                continue
            if key in seen or len(seen) == KEEP or int(at) < oldest or total + used > KEEP_BYTES:
                path.rename(Path(work) / path.name)
                continue
            seen.add(key)
            total += used
    for path in folder.glob(f"{WORK}*"):
        with suppress(FileNotFoundError):  # Another save can end now.
            if time.time() - path.lstat().st_mtime > LEFT_SECONDS:
                shutil.rmtree(path, ignore_errors=True)  # It refuses a link.


def publish(folder, stage, content):
    """Add a complete set, then remove the one that it replaces."""
    session_key = content["session"]
    owner = [session_key["tool"], session_key["profile"], session_key["id"], content["repo"], content["branch"]]
    key = hashlib.sha256(json.dumps(owner).encode()).hexdigest()[:16]
    lock = os.open(folder / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # The save that ends last is the newest, also in the same ms or after a change of the clock.
        last = max((int(path.name[:13]) for path in folders(folder) if path.name.endswith(key)), default=0)
        at = max(now(), last + 1)
        with (stage / "set.json").open("x", encoding="utf-8") as file:
            json.dump({"schema": SCHEMA, "at": at, **content}, file, ensure_ascii=False, indent=1)
            file.flush()
            os.fsync(file.fileno())
        target = folder / f"{at}-{key}"
        stage.rename(target)
        sweep(folder)
    finally:
        os.close(lock)
    return target


def counted(entries, one):
    return f"{len(entries)} {one if len(entries) == 1 else one + 's'}"


def evidence(entry):
    if entry["visual"]:
        return f"visual {entry['visual']}"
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


def save(data):
    live = terminal()
    owner, where, folder = session(live), place(), root()
    top = where["checkout"] or os.getcwd()
    visuals, claims = check(document(data), top)
    with work_folder(folder) as work:
        stage = Path(work) / "set"
        stage.mkdir()
        with ThreadPoolExecutor(VISUALS) as pool:
            list(pool.map(lambda pair: pair[1]["kind"] == "picture" and convert(pair[1], pair[0], Path(work), stage),
                          enumerate(visuals, 1)))
        runs = {command: last_run(live, owner, command, top)
                for command in dict.fromkeys(entry["command"] for entry in claims) if command}
        for entry in claims:
            entry["run"] = runs.get(entry["command"])
        target = publish(folder, stage, {"session": owner, **where, "visuals": visuals, "claims": claims})
    print(f"Saved {counted(visuals, 'visual')} and {counted(claims, 'claim')} in {target}")
    for n, entry in enumerate(claims, 1):
        print(f"Claim {n}: {evidence(entry)}")


def show():
    owner, sets = session(terminal()), []
    for path in folders(root()):
        try:
            file = path / "set.json"
            if file.is_symlink() or not file.is_file() or file.stat().st_nlink != 1:
                continue
            content = json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue  # A newer save can remove a set at any time.
        if isinstance(content, dict) and owns(owner, content.get("session")):
            sets.append({"folder": str(path), **content})
    print(json.dumps(sets, ensure_ascii=False, indent=1))


def main(args):
    os.umask(0o077)
    if args in (["--help"], ["-h"]):
        print(__doc__.strip())
    elif args == ["save"]:
        save(sys.stdin.buffer.read(DOCUMENT_BYTES + 1))
    elif args == ["list"]:
        show()
    else:
        raise Failure("Use `visuals.py save < doc.json` or `visuals.py list`. `visuals.py --help` describes the document.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except NoSession as reason:
        print(f"Nothing saved or listed: {reason}")
    except Failure as failure:
        sys.exit(str(failure))
    except OSError as error:
        sys.exit(f"The visuals could not be saved or read: {error.strerror}.")
