"""Start the speech program of the Voice card, and build it first if this Mac does not have it yet.

    workbench-voice.py listen ID LANGUAGE [AUDIO PASTEBOARD]

ID names the folder of this recording, cache/voice/ID, where workbench-voice.swift and the card talk to each other.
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
CACHE = Path(__file__).resolve().parents[1] / "cache/voice"
MACOS = 27  # the first one with all of the speech functions that the program uses
ENDS = 3  # seconds that the program has to give back the clipboard
OLD = 3600  # seconds. No recording takes so long, so its card is gone.


class Failure(Exception):
    pass


def show(folder, **live):
    """Write the state as the program does, in one step."""
    part = folder / "live.part"
    part.write_text(json.dumps({"state": "building", "text": "", "level": 0, "language": "", "languages": [], "error": "", **live}))
    part.replace(folder / "live.json")


def program(folder):
    """The program of this source and this macOS. A build takes some seconds, once."""
    version = platform.mac_ver()[0]
    if not version or int(version.split(".")[0]) < MACOS:
        raise Failure(f"Voice needs macOS {MACOS} or later.")
    name = hashlib.sha256(SOURCE.read_bytes() + version.encode()).hexdigest()[:16]
    built = CACHE / f"program-{name}"
    if built.exists():
        return built
    show(folder)
    with tempfile.TemporaryDirectory(dir=CACHE, prefix="build-") as tmp:
        new = Path(tmp) / "voice"
        try:
            done = sp.run(["swiftc", "-parse-as-library", "-O", "-o", str(new), str(SOURCE)], stdin=sp.DEVNULL,
                          capture_output=True, encoding="utf-8", errors="replace", timeout=300, check=False)
        except (OSError, sp.TimeoutExpired):
            done = None
        if not done or done.returncode or not new.exists():
            print(done.stderr if done else "swiftc did not run", file=sys.stderr)
            raise Failure("Voice could not be built. Install the current developer tools with xcode-select --install, then try again.")
        new.replace(built)
    for old in CACHE.glob("program-*"):
        if old != built:
            old.unlink(missing_ok=True)
    return built


def sweep():
    """Delete what a crash left, because it can have text."""
    for old in CACHE.iterdir():
        if old.is_dir() and time.time() - old.stat().st_mtime > OLD:
            shutil.rmtree(old, ignore_errors=True)


def listen(name, language, *test):
    if not re.fullmatch(r"[a-z0-9]{1,32}", name):
        raise Failure("Voice got a bad ID.")
    CACHE.mkdir(mode=0o700, parents=True, exist_ok=True)
    sweep()
    folder = CACHE / name
    # The card can close before this starts. Its "cancel" is then in the folder already.
    folder.mkdir(mode=0o700, exist_ok=True)
    folder.chmod(0o700)
    try:
        try:
            show(folder, state="starting")
            path = program(folder)
            if (folder / "cancel").exists():
                return print(json.dumps({"state": "done", "text": "", "error": ""}))
            child = sp.Popen([str(path), str(folder), language, *test], stdin=sp.DEVNULL, stdout=sp.DEVNULL)
            try:
                while (code := child.poll()) is None:
                    if os.getppid() == 1:  # the app ended without a word
                        (folder / "cancel").touch()
                        code = child.wait(ENDS)
                        break
                    time.sleep(0.05)
            except sp.TimeoutExpired:
                raise Failure("Voice did not end.") from None
            finally:
                child.kill()
                child.wait()
            live = json.loads((folder / "live.json").read_text())
            if code or live["state"] not in ("done", "failed"):
                raise Failure("Voice stopped before it was done. Try again.")
        except Failure as e:
            live = {"state": "failed", "text": "", "error": str(e)}
        print(json.dumps(live))
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def main(args):
    if len(args) not in (3, 5) or args[0] != "listen":
        sys.exit(__doc__)
    listen(*args[1:])


if __name__ == "__main__":
    os.umask(0o077)
    main(sys.argv[1:])
