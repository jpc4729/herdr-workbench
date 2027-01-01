"""Sharpen rough prompts with the headless mode of the installed agent CLIs.

python3 -ISB sharpen.py models        the models of each CLI, with no model call
                        folder        the folder of the history, which this makes
                        list          the entries of the history, oldest first
                        run ID        start the run that the entry ID asks for, and return at once
                        state ID      how the run of an entry stands, without its text
                        wait ID       the same, when its run has ended
                        stop ID       ask a live run to end
                        clear ID...   delete only these entries, except live runs
                        session ACCOUNT SESSION   if a run can read this session, and its last prompt

The mod creates ID.json with the prompt, so no prompt is ever in an argv.
An entry can name a session. Its run gives the model the transcript, which no file here ever holds.
An entry with a repo and no session gives the model the instructions and the file names of the repo.
An entry with a thread continues it: the model also gets the earlier prompts and
results of that thread, which is the ID of its first entry. That entry has none.
An entry with a draft has no prompt yet: the run takes the text that the user typed
in that terminal, and puts the result in its place if the user did not change it.
"""

import sys

# scripts/pack-layout names the folder of a mod workbench-NAME.
MODS, MOD, FOLDER, _ = __file__.rsplit("/", 3)
sys.path += [f"{MODS}/{MOD}/{FOLDER}", f"{MODS}/{MOD.replace('sharpen', 'accounts')}/{FOLDER}"]
try:
    from workbench.cache import use_bytecode
except ImportError:
    sys.exit("The Accounts mod of Workbench is missing. Sharpen needs it to find your accounts.")

use_bytecode()
import json
import os

from sharpening import history
from sharpening.failure import Failure
from workbench.records import private_reason
from workbench.root import check_root, is_new


def main(action="", *args):
    if not args and action in ("models", "list") and is_new():
        return answer({"groups": []} if action == "models" else {"entries": []})  # There is no account yet.
    check_root()
    one = len(args) == 1 and history.ID.fullmatch(args[0])
    if action == "models" and not args:
        from sharpening.models import models

        answer({"groups": models()})
    elif action == "folder" and not args:
        history.folder()  # a new one, for the first request
    elif action == "list" and not args:
        from sharpening.editor import sweep

        sweep()
        answer({"entries": history.entries()})
    elif action == "run" and one:
        from sharpening.run import run

        run(history.path_of(args[0]))
    elif action in ("state", "wait") and one:
        if action == "wait":
            history.wait(history.path_of(args[0]))
        entry = history.shown(history.path_of(args[0])) or {}
        answer({**{name: entry.get(name) or "" for name in ("state", "error", "kept")}, "stopped": bool(entry.get("stopped"))})
    elif action == "stop" and one:
        history.stop(history.path_of(args[0]))
    elif action == "clear" and args and all(map(history.ID.fullmatch, args)):
        history.clear(args)
    elif action == "session" and len(args) == 2:
        from sharpening.session import readable

        answer(readable(*args))
    else:
        raise Failure("Use models, folder, list, run ID, state ID, wait ID, stop ID, clear ID... or session ACCOUNT SESSION.")


def answer(value):
    print(json.dumps(value, ensure_ascii=False))


if __name__ == "__main__":
    os.umask(0o077)
    # A text can have half a character, which no output can have.
    sys.stdout.reconfigure(errors="replace")
    try:
        main(*sys.argv[1:])
    except (Failure, OSError, ValueError) as error:
        sys.exit(private_reason(error))
