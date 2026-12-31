"""What the skills that save for the window share: which session saves, and the folders of its sets.

artifact.py of the artifact skill and checks.py of the report-checks skill load this file. A set is one folder,
<app home>/data/<kind>/<time>-<key>/. It appears whole. The key says what it is about, so a new save with
the same key replaces the older set. Ignore names that start with a dot.
"""

import fcntl
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess as sp
import tempfile
import time
from contextlib import ExitStack, contextmanager, suppress
from pathlib import Path

KEEP = 200
KEEP_MS = 90 * 24 * 60 * 60 * 1000
KEEP_BYTES = 500 * 1000 * 1000
LEFT_SECONDS = 60 * 60  # A save takes seconds, so an older work folder is from one that was killed.
ID = re.compile(r"\d{13}-[0-9a-f]{16}")
WORK = ".work-"

ROOT = Path(__file__).resolve().parents[1]
READER = ROOT / "bin/workbench-search"
TOOLS = ("claude", "codex")


class Failure(Exception):
    """What is wrong with the request or the save. It never has private text."""


class NoSession(Exception):
    """Why the window could not show a set of this process."""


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


def opened(path, most, what):
    """A file of at most `most` bytes that the agent named, for reading. A link could show a file that nobody meant."""
    def opener(name, flags):
        return os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK)

    with ExitStack() as pending:
        try:
            file = pending.enter_context(open(path, "rb", opener=opener))
        except OSError as error:
            raise Failure(f"cannot read {what}: {'it is a link' if os.path.islink(path) else error.strerror}.") from None
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size > most:
            limit = f"{most // 1024 ** 2} MB" if most >= 1024 ** 2 else f"{most // 1024} KB"
            raise Failure(f"{what} must be a file of at most {limit}.")
        pending.pop_all()  # The caller owns the checked file.
        return file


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
        raise NoSession("the terminal shows no session that the window can read.")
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


def git(*args):
    return program("git", *args).strip() or None


def place():
    top, _, common = (git("rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir") or "").partition("\n")
    return {"repo": common or None, "checkout": top or None,
            "branch": git("symbolic-ref", "--quiet", "--short", "HEAD"),
            "commit": git("rev-parse", "--quiet", "--verify", "HEAD")}


# The folder of the sets


def root(kind):
    home = ROOT / "herdr-app"
    if home.is_symlink():
        raise Failure("The Herdr app folder must not be a link.")
    if not home.is_dir():
        raise NoSession("the Herdr app has no folder here.")
    folder = home / "data" / kind
    for path in (folder.parent, folder):
        path.mkdir(mode=0o700, exist_ok=True)
        if path.is_symlink():
            raise Failure(f"data/{kind} in the Herdr app home must not be a link.")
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


def size(path, own):
    """The bytes of a set, or None if the folder has something that no helper wrote."""
    total = 0
    with os.scandir(path) as entries:
        for entry in entries:
            # Finder can leave a .DS_Store in each folder that it shows.
            if not (own.fullmatch(entry.name) or entry.name == ".DS_Store") or not entry.is_file(follow_symlinks=False):
                return None
            total += entry.stat(follow_symlinks=False).st_size
    return total


def sweep(folder, own, again):
    """Remove the sets that a newer one replaced or that are over a limit. Needs the lock."""
    kept, seen, oldest = {}, set(), now() - KEEP_MS
    with work_folder(folder) as work:
        def remove(path):
            path.rename(Path(work) / path.name)

        for path in folders(folder):
            at, key = path.name.split("-")
            with suppress(OSError):  # A locked set stays, and the limits still work for the others.
                used = size(path, own)
                if used is None:
                    continue
                if key in seen or len(seen) == KEEP or int(at) < oldest:
                    remove(path)
                    continue
                seen.add(key)
                kept[path] = used
        # What the window can make again goes first, from the oldest set on.
        for path in reversed(kept):
            if again and sum(kept.values()) > KEEP_BYTES:
                with suppress(OSError):
                    files = list(path.iterdir())
                    # First, because a drawing that stays, such as a locked one, is no reason to remove its document.
                    kept[path] = sum(file.stat().st_size for file in files if not again.fullmatch(file.name))
                    for file in files:
                        if again.fullmatch(file.name):
                            file.unlink(missing_ok=True)
        total = 0
        for path, used in kept.items():
            if total + used > KEEP_BYTES:
                with suppress(OSError):
                    remove(path)
            else:
                total += used
    for path in folder.glob(f"{WORK}*"):
        with suppress(FileNotFoundError):  # Another save can end now.
            if time.time() - path.lstat().st_mtime > LEFT_SECONDS:
                shutil.rmtree(path, ignore_errors=True)  # It refuses a link.


def publish(folder, stage, about, content, own, again=None):
    """Add a complete set, then remove the one that it replaces: the last one with the same `about`.
    `own` are the names of its files, and `again` those that the window can make again."""
    key = hashlib.sha256(json.dumps(about).encode()).hexdigest()[:16]
    lock = os.open(folder / ".lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        # The save that ends last is the newest, also in the same ms or after a change of the clock.
        at = max([now(), *(int(path.name[:13]) + 1 for path in folders(folder)[:1])])
        with (stage / "set.json").open("x", encoding="utf-8") as file:
            json.dump({"schema": 1, "at": at, **content}, file, ensure_ascii=False, indent=1)
            file.flush()
            os.fsync(file.fileno())
        if (size(stage, own) or 0) > KEEP_BYTES:  # The sweep below would remove it at once.
            raise Failure(f"The files together have more than {KEEP_BYTES // 1000 // 1000} MB.")
        target = folder / f"{at}-{key}"
        stage.rename(target)
        with suppress(OSError):  # The set is saved, and the next save sweeps again.
            sweep(folder, own, again)
        # The window also removes stale copies on its next request.
        with suppress(OSError, Failure), display_folder(create=False) as dest:
            prune_displays(dest)
    finally:
        os.close(lock)
    return target


# GPUI resolves images only under the app home. Keep private, disposable display
# copies there. Saved reports, sources and their media stay in the original root.
PREVIEW = {
    "checks": re.compile(r"[0-9]{1,2}\.png"),
    "artifacts": re.compile(r"view-[0-9a-f]{16}-[0-9]+\.png|clip-[0-9]{1,2}\.gif"),
}


COPY = re.compile(rf"(checks|artifacts)-({ID.pattern})-(.+)")


@contextmanager
def display_folder(*, create):
    app = Path.home() / ".config/herdr-app"
    try:
        resolved = app.resolve(strict=True)
    except RuntimeError as error:  # Python 3.9 reports a link loop separately from OSError.
        raise Failure("Invalid preview root.") from error
    if ROOT != Path.home() / ".local/share/herdr-workbench" or resolved != app:
        raise Failure("Invalid preview root.")
    dest = app / "workbench-previews"
    if create:
        dest.mkdir(mode=0o700, exist_ok=True)
    lock = os.open(dest, os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY)
    try:
        info = os.fstat(lock)
        if info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise Failure("The preview folder must be private.")
        fcntl.flock(lock, fcntl.LOCK_EX)
        # The exclusive lock means any staged picture belongs to an interrupted batch.
        for path in dest.glob(".pending-*"):
            if generated(path.name.removeprefix(".pending-")) and private_copy(path.lstat()):
                path.unlink()
        yield dest
    finally:
        os.close(lock)


def private_copy(info):
    return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == os.getuid()
            and not info.st_mode & 0o077)


def generated(name):
    match = COPY.fullmatch(name)
    if match and PREVIEW[match[1]].fullmatch(match[3]):
        return match.groups()
    return None


def prune_displays(dest, wanted=(), budget=KEEP_BYTES):
    """Under the display lock, discard only generated files. Originals follow the set's own rules."""
    copies = []
    oldest = (now() - KEEP_MS) * 1_000_000  # Copies expire after their last use, even for an older report.
    for path in dest.iterdir():
        match = generated(path.name)
        if not match or path in wanted:
            continue
        kind, key, name = match
        info = path.lstat()
        if not private_copy(info):
            continue
        source = ROOT / "herdr-app/data" / kind / key / name
        if info.st_mtime_ns < oldest or not source.is_file() or source.resolve() != source or source.stat().st_nlink != 1:
            path.unlink()
        else:
            copies.append((info.st_mtime_ns, path, info.st_size))
    for i, (_, path, used) in enumerate(sorted(copies, reverse=True)):
        if i + len(wanted) >= KEEP or used > budget:
            path.unlink()
        else:
            budget -= used


def matches_display(target, image, size):
    """Trust a private display copy only if its bytes still match the saved picture."""
    try:
        info = target.lstat()
    except FileNotFoundError:
        return False
    if not private_copy(info):
        raise Failure("Invalid display copy.")
    if info.st_size != size:
        return False
    with opened(target, size, "display copy") as copy:
        if not private_copy(os.fstat(copy.fileno())):
            raise Failure("Invalid display copy.")
        while True:
            block = image.read(256 * 1024)
            if block != copy.read(256 * 1024):
                image.seek(0)
                return False
            if not block:
                return True


def preview(kind, key, *names):
    if (kind not in PREVIEW or not ID.fullmatch(key) or not names or len(names) > KEEP
            or any(not PREVIEW[kind].fullmatch(n) for n in names)):
        raise Failure("Invalid preview request.")
    source = ROOT / "herdr-app/data" / kind / key
    with display_folder(create=True) as dest, ExitStack() as pending:
        if source.resolve(strict=True) != source:
            raise Failure("A preview folder is a link.")
        # A set is immutable. Validate the entire request before publishing any new picture.
        wanted = {dest / f"{kind}-{key}-{name}": name for name in names}
        budget = KEEP_BYTES
        staged = {}
        for target, name in wanted.items():
            with opened(source / name, budget, "picture") as image:
                info = os.fstat(image.fileno())
                if not info.st_size or info.st_nlink != 1 or info.st_uid != os.getuid():
                    raise Failure("Invalid source picture.")
                budget -= info.st_size
                if matches_display(target, image, info.st_size):
                    continue
                path = dest / f".pending-{target.name}"
                with open(path, "xb", opener=lambda p, flags: os.open(p, flags, 0o600)) as temp:
                    pending.callback(path.unlink, missing_ok=True)
                    shutil.copyfileobj(image, temp)
                    if temp.tell() != info.st_size:
                        raise Failure("The source picture changed.")
                staged[path] = target
        prune_displays(dest, wanted, budget)
        for path, target in staged.items():
            path.rename(target)
        for path in wanted:
            os.utime(path, follow_symlinks=False)


if __name__ == "__main__":
    import sys

    try:
        preview(*sys.argv[1:])
    except (Failure, OSError, TypeError):
        raise SystemExit("Cannot prepare these pictures for Herdr.") from None
