"""The request that workbench-editor answers. A tool opens it on a key, as if the user wanted to edit the text there."""

import fcntl
import json
import os
import re
import time
from uuid import uuid4

from workbench.root import ROOT, state_folder
from workbench.tools import NAMES

from .failure import Failure
from .history import folder, save
from .terminal import core, gives_draft, shell_mode, user_edits

DRAFTS = ROOT / "state/workbench/drafts"
# A row of Grok's palette is between two lines. The list of sessions beside it has the same sign.
PALETTE_ROW = re.compile(r"│ +◆ ([^│\n]+?) {2,}[^│\n]*│")
DRAFT_SECONDS = 15  # that a tool can take to open its editor, also on a busy computer
AGAIN_SECONDS = 5  # after which the key is pressed once more: Codex can ignore it while it starts
PALETTE_SECONDS = 3  # that Grok can take to draw its palette
KEEP_FAILURES = 50


def sweep():
    """Delete what a run that crashed left. A request lives for seconds."""
    if DRAFTS.is_symlink() or not DRAFTS.is_dir():
        return
    for old in DRAFTS.iterdir():
        try:
            if time.time() - old.lstat().st_mtime > 60:
                old.unlink()
        except FileNotFoundError:
            pass  # another run or an editor took it


def appears(check, seconds):
    until = time.monotonic() + seconds
    while not (found := check()) and time.monotonic() < until:
        time.sleep(0.05)
    return found


def open_editor(terminal, tool):
    """Press the keys with which a tool opens its draft in the editor."""
    if tool != "grok":
        core("keys", terminal, "ctrl+g")
        return
    # Grok has no key for it, only a line in its command palette. Type and press Enter only while that is on screen.
    def palette():
        text = core("read", terminal)
        return text if "Enter select" in text and "Esc close" in text else ""

    def found():
        text = palette()
        return "search: external editor" in text and PALETTE_ROW.findall(text) == ["Edit Prompt in External Editor"]

    core("keys", terminal, "ctrl+p")
    if not appears(palette, PALETTE_SECONDS):
        raise Failure("Grok did not open its command palette.")
    core("keys", terminal, *"external", "space", *"editor")
    if appears(found, PALETTE_SECONDS):
        core("keys", terminal, "enter")
        return
    # The first Esc clears the search and the next one closes the palette. One more could clear the draft.
    for _ in range(2):
        if palette():
            core("keys", terminal, "esc")
            time.sleep(0.5)
    raise Failure("Grok did not show the command that opens the draft.")


def note_failure(tool, failure, seconds):
    """Keep why a tool did not give or take its text, and never the text. The panel shows this only for a moment."""
    path = folder() / "failures.json"  # Its name is no ID, so the history does not show it.
    try:
        old = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        old = []
    new = {"at": time.strftime("%Y-%m-%d %H:%M:%S"), "tool": tool, "seconds": round(seconds, 1), "load": round(os.getloadavg()[0], 1), "error": str(failure)}
    try:
        save(path, [*(old if isinstance(old, list) else []), new][-KEEP_FAILURES:])
    except OSError:
        pass  # The user must get the first failure, not this one.


def edit(draft, **change):
    """One edit at a time, so that two runs cannot take the request of each other."""
    lock = os.open(state_folder("drafts"), os.O_RDONLY)

    def alone():
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            return False

    try:
        # As long as the slowest edit. With the edit after it, this must end well before the 60 seconds of helper() in shared/sharpen/programs.js.
        if not appears(alone, DRAFT_SECONDS + 2 * PALETTE_SECONDS):
            raise Failure("Sharpen is busy with another terminal. Try again.")
        start = time.monotonic()
        try:
            return edit_alone(draft, **change)
        except Failure as failure:
            note_failure(draft["tool"], failure, time.monotonic() - start)
            raise
    finally:
        os.close(lock)


def requested(path):
    """The request that waits for an editor, or {} if there is none."""
    try:
        found = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return found if isinstance(found, dict) else {}


def edit_alone(draft, **change):
    """What workbench-editor answers for the draft of a terminal: its text, or if `new` took the place of `old`."""
    terminal, tool, name = draft["terminal"], draft["tool"], NAMES[draft["tool"]]
    try:
        info = json.loads(core("get", terminal, "--json"))
    except ValueError:
        raise Failure("Sharpen could not reach the terminal.") from None
    if (info.get("foreground") or {}).get("pid") != draft["pid"]:
        raise Failure("This terminal has another program now.")
    if (info.get("status") or {}).get("state") == "blocked":
        raise Failure(f"{name} waits for your answer in this terminal.")
    if not gives_draft(draft["pid"], tool):
        raise Failure(f"This {name} session cannot give its text yet. Exit it and resume it from Workbench once.")
    if user_edits(draft["pid"]):
        raise Failure("The text of this session is open in your editor. Close it there first.")
    if shell_mode(core("read", terminal).splitlines()):
        raise Failure("This input box is in shell mode, so Enter would run its text as a command.")
    sweep()
    key, request = uuid4().hex, DRAFTS / f"{terminal}.json"
    answer, until = DRAFTS / f"{key}.answer", time.time() + DRAFT_SECONDS + (2 * PALETTE_SECONDS if tool == "grok" else 0)
    # Only Codex ignores the key. Claude Code keeps each press and opens an editor for each one.
    presses, most = 1, 2 if tool == "codex" else 1
    # The first editor to open serves this request, and `editors` makes the others end at once: those of a second
    # press, and those that a failed run before this one still waits for. After an answer, the tool is not stuck, so
    # what has not come by the next run was a key that it ignored. See claim() in workbench-editor.
    old = requested(request)
    before = 0 if old.get("answered") else old.get("editors", 0)
    save(request, {"key": key, "until": until, "editors": before + most, **change})
    try:
        open_editor(terminal, tool)
        if most > 1 and not appears(answer.exists, min(AGAIN_SECONDS, until - time.time())) and requested(request).get("key") == key and time.time() < until:
            presses = 2
            open_editor(terminal, tool)
        if not appears(answer.exists, until - time.time()):
            if requested(request).get("key") != key:  # the editor took it, but after the limit
                raise Failure(f"{name} opened the text of its input box too late. Try again.")
            also = " It cannot do that for text with a paste or an image." if tool == "grok" else ""
            raise Failure(f"{name} did not give the text of its input box.{also}")
        return json.loads(answer.read_text(encoding="utf-8"))
    finally:
        # A slow tool can still open an editor for each press that got none. This request makes those end at once.
        # With none to come, it would only stop the next editor of the user.
        late = requested(request).get("editors", 0) - (most - presses)
        if late > 0:
            save(request, {"until": time.time(), "editors": late, "answered": answer.exists()})
        else:
            request.unlink(missing_ok=True)
        answer.unlink(missing_ok=True)
