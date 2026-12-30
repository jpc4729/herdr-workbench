"""Check how workbench-voice.py builds and starts the speech program, with a fake compiler.

With WORKBENCH_VOICE_SPEECH=1 on macOS 27, it also builds the real program. That one hears a voice of macOS from a file
and uses a clipboard of its own. It can download the English speech model.
"""

import importlib.util
import json
import os
import platform
import shutil
import subprocess as sp
import sys
import tempfile
import time
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path

HELPERS = Path(__file__).resolve().parents[2] / "helpers"
# A "program" that writes a final state, as the compiler gives it.
COMPILER = """#!/bin/sh
echo build >> "$LOG"
test -z "${BROKEN-}" || { echo "error: no such module" >&2; exit 1; }
while test "$1" != -o; do shift; done
cat > "$2" <<'PROGRAM'
#!/bin/sh
test -z "${CRASH-}" || exit 3
printf '{"state":"done","text":"%s","error":""}' "$2" > "$1/live.json"
PROGRAM
chmod +x "$2"
"""


def install(home):
    root = home / "Private Workbench"
    (root / "bin").mkdir(parents=True)
    for kind in ("py", "swift"):
        shutil.copyfile(HELPERS / f"workbench-voice.{kind}", root / f"bin/workbench-voice.{kind}")
    return root


def load(root):
    spec = importlib.util.spec_from_file_location("voice", root / "bin/workbench-voice.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fake(home):
    root, log = install(home), home / "log"
    voice, cache = load(root), root / "cache/voice"
    (home / "path").mkdir()
    (home / "path/swiftc").write_text(COMPILER)
    (home / "path/swiftc").chmod(0o700)
    os.environ.update(PATH=f"{home / 'path'}:/usr/bin:/bin", LOG=str(log))

    def listen(name="a1", mac="27.3", closed=False, **env):
        platform.mac_ver = lambda: (mac, ("", "", ""), "")
        os.environ.update(env)
        if closed:  # the card closed before this started
            (cache / name).mkdir(parents=True)
            (cache / name / "cancel").touch()
        out = StringIO()
        try:
            with redirect_stdout(out), redirect_stderr(StringIO()):
                voice.main(["listen", name, "en-US"])
        finally:
            for key in env:
                del os.environ[key]
        assert not (cache / name).exists(), "the folder with the text is gone"
        return json.loads(out.getvalue())

    assert "needs macOS 27" in listen(mac="")["error"], "not a Mac"
    assert "needs macOS 27" in listen(mac="26.4")["error"]
    assert not log.exists()
    broken = listen(BROKEN="1")
    assert broken["state"] == "failed" and "xcode-select --install" in broken["error"], broken
    assert not list(cache.iterdir()), "a failed build leaves nothing"
    assert listen() == {"state": "done", "text": "en-US", "error": ""}
    assert listen()["text"] == "en-US"
    assert log.read_text().split() == ["build"] * 2, "the second recording uses the same program"
    assert "Try again" in listen(CRASH="1")["error"]
    assert listen(closed=True) == {"state": "done", "text": "", "error": ""}, "the program does not start"
    # A new version replaces the program.
    with (root / "bin/workbench-voice.swift").open("a") as file:
        file.write("// new\n")
    listen()
    assert len(log.read_text().split()) == 3 and len(list(cache.glob("program-*"))) == 1
    # What a crash left goes away, and a recording of now stays.
    for name, age in (("old", 7200), ("now", 0)):
        (cache / name).mkdir()
        os.utime(cache / name, (time.time() - age,) * 2)
    listen()
    assert (cache / "now").exists() and not (cache / "old").exists()
    for bad in ("../x", "", "A"):
        try:
            listen(bad)
        except voice.Failure:
            continue
        raise AssertionError(bad)


def clipboard(name, *text):
    """Give the test clipboard a text and a picture, or read both."""
    script = """ObjC.import("AppKit")
function run([name, text]) {
  const board = $.NSPasteboard.pasteboardWithName(name), data = (s) => $(s).dataUsingEncoding($.NSUTF8StringEncoding)
  if (text) {
    board.clearContents
    const item = $.NSPasteboardItem.alloc.init
    item.setStringForType($(text), $("public.utf8-plain-text"))
    item.setDataForType(data("picture"), $("public.png"))
    board.writeObjects($([item]))
  }
  return JSON.stringify([board.stringForType($("public.utf8-plain-text")).js ?? null, board.dataForType($("public.png")).js ? "picture" : null])
}"""
    return json.loads(sp.run(["osascript", "-l", "JavaScript", "-e", script, name, *text], capture_output=True, text=True, check=True).stdout)


def speech(home):
    root, sound, board = install(home), home / "voice.aiff", f"workbench-voice-{os.getpid()}"
    sp.run(["say", "-v", "Samantha", "-o", sound, "Please run the tests, and then open a pull request."], check=True)

    def record(name, *answers):
        """Start a recording and give each answer when the state is right. Gives the states, the clipboard at the paste and the result."""
        folder, states, seen = root / "cache/voice" / name, [], None
        process = sp.Popen([sys.executable, "-I", str(root / "bin/workbench-voice.py"), "listen", name, "en-US", str(sound), board], stdout=sp.PIPE, text=True)
        waiting, live, end = list(answers), None, time.monotonic() + 30
        while process.poll() is None:
            if time.monotonic() > end:
                process.kill()
                raise AssertionError(("no end", states, live))
            try:
                live = json.loads((folder / "live.json").read_text())
            except (FileNotFoundError, NotADirectoryError):
                live = None
            if live and live["state"] not in states[-1:]:
                states.append(live["state"])
            if live and waiting and live["state"] == waiting[0][0] and (live["state"] != "listening" or "request" in live["text"]):
                if live["state"] == "paste":
                    seen = clipboard(board)
                (folder / waiting.pop(0)[1]).touch()
            time.sleep(0.01)
        assert not folder.exists() and not waiting, (states, waiting)
        return states, seen, json.loads(process.stdout.read())

    clipboard(board, "mine")
    states, seen, result = record("one", ("listening", "stop"), ("paste", "pasted"))
    assert states[0] == "starting" and states[-1] in ("paste", "done"), states
    words, first = result["text"].lower(), result["languages"]
    assert result["state"] == "done" and "run the tests" in words and "request" in words, result
    assert seen == [result["text"] + " ", None]
    assert clipboard(board) == ["mine", "picture"], "all of the clipboard comes back"
    _, _, result = record("two", ("listening", "cancel"))
    assert result["state"] == "done" and clipboard(board) == ["mine", "picture"], "a cancel leaves the clipboard alone"
    assert result["languages"] == first, "each process gives a language the same region"
    record("four", ("listening", "stop"), ("paste", "cancel"))
    assert clipboard(board) == ["mine", "picture"], "the card closed during the paste"
    _, _, result = record("three", ("listening", "stop"), ("paste", "keep"))
    assert clipboard(board) == [result["text"] + " ", None], "the text stays if no terminal took it"


if __name__ == "__main__":
    os.umask(0o077)
    path, mac_ver = os.environ["PATH"], platform.mac_ver
    with tempfile.TemporaryDirectory() as tmp:
        fake(Path(tmp).resolve())
    os.environ["PATH"], platform.mac_ver = path, mac_ver
    if os.environ.get("WORKBENCH_VOICE_SPEECH") == "1":
        with tempfile.TemporaryDirectory() as tmp:
            speech(Path(tmp).resolve())
    else:
        print("skipped: the real speech program, without WORKBENCH_VOICE_SPEECH=1")
