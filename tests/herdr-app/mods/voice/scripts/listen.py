"""Check how listen.py builds and starts the speech program, with a fake compiler.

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
import threading
import time
import wave
from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parents[5] / "herdr-app/mods/voice/scripts"
# A "program" that writes a final state, as the compiler gives it.
COMPILER = """#!/bin/sh
echo build >> "$LOG"
test -z "${BROKEN-}" || { echo "error: no such module" >&2; exit 1; }
while test "$1" != -o; do shift; done
cat > "$2" <<'PROGRAM'
#!/bin/sh
test -z "${CRASH-}" || exit 3
if test -n "${WAIT-}"; then # it listens until the card closes, or hangs
  echo $$ > "$LOG.pid"
  touch "$1/cancel.$WAIT"
  left=300 # if the test stops, this ends too
  while test $((left -= 1)) -gt 0 && { test "$WAIT" = hang || ! test -e "$1/cancel"; }; do sleep 0.02; done
fi
printf '{"state":"done","text":"%s","error":""}' "$2" > "$1/live.json"
PROGRAM
chmod +x "$2"
"""


def install(home):
    """The scripts and the cache, each in its own folder."""
    scripts = home / "Private Workbench/scripts"
    scripts.mkdir(parents=True)
    for file in ("listen.py", "listen.swift"):
        shutil.copyfile(SCRIPTS / file, scripts / file)
    return scripts, home / "Private Workbench/cache/voice"


def load(scripts):
    spec = importlib.util.spec_from_file_location("listen", scripts / "listen.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fake(home):
    (scripts, cache), log = install(home), home / "log"
    voice = load(scripts)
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
                voice.main([str(cache), name, "en-US"])
        finally:
            for key in env:
                del os.environ[key]
        assert not (cache / name).exists(), "the folder with the text is gone"
        return json.loads(out.getvalue())

    assert "needs macOS 27" in listen(mac="")["error"], "not a Mac"
    assert "needs macOS 27" in listen(mac="26.4")["error"]
    assert not log.exists()
    broken = listen(BROKEN="1")
    assert broken["state"] == "failed" and "(no such module)" in broken["error"] and "developer tools" in broken["error"], broken
    assert not list(cache.iterdir()), "a failed build leaves nothing"
    assert listen() == {"state": "done", "text": "en-US", "error": ""}
    assert listen()["text"] == "en-US"
    assert log.read_text().split() == ["build"] * 2, "the second recording uses the same program"
    assert "Try again" in listen(CRASH="1")["error"]
    assert listen(closed=True) == {"state": "done", "text": "", "error": ""}, "the program does not start"
    # The card closes, or the app goes away, while the program listens. One that hangs ends too.
    app, voice.ENDS, modes = os.getppid(), 0.3, set()
    for wait, gone in (("ends", False), ("ends", True), ("hang", False), ("hang", True)):
        def change(name=f"{wait}{int(gone)}", wait=wait, gone=gone):
            until = time.monotonic() + 10
            while not (cache / name / f"cancel.{wait}").exists() and time.monotonic() < until:
                time.sleep(0.01)
            modes.update(oct(path.stat().st_mode & 0o777) for path in (cache, cache / name))
            if gone:
                os.getppid = lambda: 1
            else:
                (cache / name / "cancel").touch()
        thread = threading.Thread(target=change)
        thread.start()
        end = listen(f"{wait}{int(gone)}", WAIT=wait)
        thread.join()
        os.getppid = lambda: app
        assert end["state"] == ("done" if wait == "ends" else "failed"), (wait, gone, end)
        try:
            os.kill(int(Path(f"{log}.pid").read_text()), 0)
        except ProcessLookupError:
            continue
        raise AssertionError("the program still runs")
    assert modes == {"0o700"}, "only the user can read the text"
    voice.LONGEST = 0.5
    assert "too long" in listen("late", WAIT="hang")["error"], "it ends before the card stops waiting"
    voice.LONGEST = 580
    # A new version replaces the program.
    with (scripts / "listen.swift").open("a") as file:
        file.write("// new\n")
    listen()
    listen(mac="27.4")
    listen()
    assert len(log.read_text().split()) == 5, "each macOS has its own program"
    assert len(list(cache.glob("program-*"))) == 1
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
    """Give the test clipboard a text and a picture, or read both and if it is only for a moment."""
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
  return JSON.stringify([board.stringForType($("public.utf8-plain-text")).js ?? null, board.dataForType($("public.png")).js ? "picture" : null, board.types.containsObject($("org.nspasteboard.TransientType"))])
}"""
    return json.loads(sp.run(["osascript", "-l", "JavaScript", "-e", script, name, *text], capture_output=True, text=True, check=True).stdout)


def speech(home):
    (scripts, cache), sound, board = install(home), home / "voice.aiff", f"workbench-voice-{os.getpid()}"
    sp.run(["say", "-v", "Samantha", "-o", sound, "Please run the tests, and then open a pull request."], check=True)

    def record(name, *answers, sound=str(sound), change=lambda: None):
        """Start a recording and give each answer when the state is right, after `change` at the paste. Gives the states, the clipboard at the paste and the result."""
        folder, states, seen = cache / name, [], None
        process = sp.Popen([sys.executable, "-IS", str(scripts / "listen.py"), str(cache), name, "en-US", str(sound), board], stdout=sp.PIPE, text=True)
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
            if live and waiting and live["state"] == waiting[0][0] and (live["state"] != "listening" or "request" in live["text"] or sound.endswith("empty.wav")):
                if live["state"] == "paste":
                    seen = clipboard(board)
                    change()
                (folder / waiting.pop(0)[1]).touch()
            time.sleep(0.01)
        assert not folder.exists() and not waiting, (states, waiting)
        return states, seen, json.loads(process.stdout.read())

    clipboard(board, "mine")
    states, seen, result = record("one", ("listening", "stop"), ("paste", "pasted"))
    assert states[0] in ("starting", "building") and states[-1] in ("paste", "done"), states
    words, first = result["text"].lower(), result["languages"]
    assert result["state"] == "done" and "run the tests" in words and "request" in words, result
    assert len(result["names"]) == len(first) and not set(result["names"]) & set(first), "a language has a name"
    assert seen == [result["text"] + " ", None, True]
    assert clipboard(board) == ["mine", "picture", False], "all of the clipboard comes back"
    _, _, result = record("two", ("listening", "cancel"))
    assert result["state"] == "done" and clipboard(board) == ["mine", "picture", False], "a cancel leaves the clipboard alone"
    assert result["languages"] == first, "each process gives a language the same region"
    record("four", ("listening", "stop"), ("paste", "cancel"))
    assert clipboard(board) == ["mine", "picture", False], "the card closed during the paste"
    _, _, result = record("three", ("listening", "stop"), ("paste", "keep"))
    assert clipboard(board) == [result["text"] + " ", None, True], "the text stays if no terminal took it"
    record("five", ("listening", "stop"), ("paste", "pasted"), change=lambda: clipboard(board, "newer"))
    assert clipboard(board) == ["newer", "picture", False], "a copy of the user during the paste stays"
    with wave.open(str(home / "empty.wav"), "wb") as file:
        file.setparams((1, 2, 16000, 0, "NONE", ""))
    _, seen, result = record("six", ("listening", "stop"), sound=str(home / "empty.wav"))
    assert [seen, result["state"], result["text"]] == [None, "done", ""], "without any sound it ends too"
    # Headphones change the sample rate when they start to listen.
    sp.run(["say", "-v", "Samantha", "--data-format=LEI16@16000", "-o", home / "after.wav", "Then open a pull request."], check=True)
    sp.run(["say", "-v", "Samantha", "-o", home / "before.aiff", "Please run the tests."], check=True)
    _, _, result = record("seven", ("listening", "stop"), ("paste", "pasted"), sound=f"{home / 'before.aiff'}:{home / 'after.wav'}")
    assert "run the test" in result["text"].lower() and "request" in result["text"].lower(), result


if __name__ == "__main__":
    if platform.system() == "Darwin" and int(platform.mac_ver()[0].split(".")[0]) >= 27:
        sp.run(["swiftc", "-parse-as-library", "-typecheck", SCRIPTS / "listen.swift"], check=True)
    path, mac_ver = os.environ["PATH"], platform.mac_ver
    with tempfile.TemporaryDirectory() as tmp:
        fake(Path(tmp).resolve())
    os.environ["PATH"], platform.mac_ver = path, mac_ver
    if os.environ.get("WORKBENCH_VOICE_SPEECH") == "1":
        with tempfile.TemporaryDirectory() as tmp:
            speech(Path(tmp).resolve())
    else:
        print("skipped: the real speech program, without WORKBENCH_VOICE_SPEECH=1")
