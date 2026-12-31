"""Start the speech program of the Voice card, and build it first if this Mac does not have it yet.

    listen.py CACHE ID LANGUAGE [AUDIO PASTEBOARD]

CACHE keeps the built program and a folder ID for this recording, where listen.swift and the card talk to each other.
The last line of the output is the final state, as JSON. The folder is gone then, with the text in it.
"""

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

SOURCE = Path(__file__).resolve().with_suffix(".swift")
MACOS = 27  # the first one with all of the speech functions that the program uses
ENDS = 3  # seconds that the program has to end after a cancel, and to give back the clipboard
LONGEST = 580  # seconds. The card waits for 600, and what it then stops cannot delete the text.
OLD = 3600  # seconds. No recording takes so long, so its card is gone.


class Failure(Exception):
    pass


def show(folder, **live):
    """Write the state as the program does, in one step."""
    part = folder / "live.part"
    part.write_text(json.dumps({"state": "building", "text": "", "level": 0, "language": "", "languages": [], "names": [], "error": "", **live}))
    part.replace(folder / "live.json")


def program(cache, folder):
    """The program of this source and this macOS. A build takes some seconds, once."""
    version = platform.mac_ver()[0]
    if not version or int(version.split(".")[0]) < MACOS:
        raise Failure(f"Voice needs macOS {MACOS} or later.")
    name = hashlib.sha256(SOURCE.read_bytes() + version.encode()).hexdigest()[:16]
    built = cache / f"program-{name}"
    if built.exists():
        return built
    show(folder)
    with tempfile.TemporaryDirectory(dir=cache, prefix="build-") as tmp:
        new = Path(tmp) / "voice"
        try:
            done = sp.run(["swiftc", "-parse-as-library", "-O", "-o", str(new), str(SOURCE)], stdin=sp.DEVNULL,
                          capture_output=True, encoding="utf-8", errors="replace", timeout=300, check=False)
        except (OSError, sp.TimeoutExpired):
            done = None
        if not done or done.returncode or not new.exists():
            print(done.stderr if done else "swiftc did not run", file=sys.stderr)
            why = re.search(r"error: (.{1,60})", done.stderr) if done else None
            raise Failure(f"Voice could not be built{f' ({why[1]})' if why else ''}. Install or update the developer tools for macOS {MACOS}, then try again.")
        new.replace(built)
    for old in cache.glob("program-*"):
        if old != built:
            old.unlink(missing_ok=True)
    return built


def sweep(cache):
    """Delete what a crash left, because it can have text."""
    for old in cache.iterdir():
        try:
            if old.is_dir() and time.time() - old.stat().st_mtime > OLD:
                shutil.rmtree(old, ignore_errors=True)
        except FileNotFoundError:  # another recording ended just now
            pass


def follow(child, folder, app, end):
    """Wait for the program, and give its exit code. The microphone must not stay on after the card or the app is gone."""
    cancel, closed = folder / "cancel", None
    while (code := child.poll()) is None:
        if closed is None and (os.getppid() != app or cancel.exists()):
            cancel.touch()
            closed = time.monotonic()
        if closed is not None and time.monotonic() - closed > ENDS:
            raise Failure("Voice did not end by itself.")
        if time.monotonic() > end:
            raise Failure("This took too long. Talk again.")
        time.sleep(0.05)
    return code


def listen(cache, name, language, *test):
    app, end = os.getppid(), time.monotonic() + LONGEST
    if not re.fullmatch(r"[a-z0-9]{1,32}", name):
        raise Failure("Voice got a bad ID.")
    if not cache.is_absolute():
        raise Failure("Voice got a bad folder.")
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    sweep(cache)
    folder = cache / name
    # The card can close before this starts. Its "cancel" is then in the folder already.
    folder.mkdir(mode=0o700, exist_ok=True)
    folder.chmod(0o700)
    try:
        try:
            show(folder, state="starting")
            path = program(cache, folder)
            if (folder / "cancel").exists():
                return print(json.dumps({"state": "done", "text": "", "error": ""}))
            child = sp.Popen([str(path), str(folder), language, *test], stdin=sp.DEVNULL, stdout=sp.DEVNULL)
            try:
                code = follow(child, folder, app, end)
            finally:
                child.kill()
                child.wait()
            live = json.loads((folder / "live.json").read_text(encoding="utf-8"))
            if code or live["state"] not in ("done", "failed"):
                raise Failure("Voice stopped before it was done. Try again.")
        except Failure as e:
            live = {"state": "failed", "text": "", "error": str(e)}
        print(json.dumps(live))
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def main(args):
    if len(args) not in (3, 5):
        sys.exit(__doc__)
    listen(Path(args[0]), *args[1:])


if __name__ == "__main__":
    os.umask(0o077)
    main(sys.argv[1:])
