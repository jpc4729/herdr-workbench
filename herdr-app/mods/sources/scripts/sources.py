"""Tell what a session loads, and build the rules, skills and roles that Workbench gives it.

python3 -ISB sources.py list TOOL FOLDER [PID]    as JSON, for the Rules & skills panel
                        build                     <root>/setup, again after an edit of the profile
                        on|off skill NAME         also builds
                        on|off flow|rules         the flow of Workbench, or the rules of the profile

PID is the running tool. Without it, the list is for a new session in FOLDER.
`list` prints names, descriptions and paths, and no other text of a file. It changes nothing.
"""

import sys

# scripts/pack-layout names the folder of a mod workbench-NAME.
MODS, MOD, FOLDER, _ = __file__.rsplit("/", 3)
sys.path += [f"{MODS}/{MOD}/{FOLDER}", f"{MODS}/{MOD.replace('sources', 'accounts')}/{FOLDER}"]
try:
    from workbench.cache import use_bytecode
except ImportError:
    sys.exit("The Accounts mod of Workbench is missing. Rules & skills needs it to find your accounts.")

use_bytecode()
import json
import os
from pathlib import Path

from workbench.records import private_reason
from workbench.tools import TOOLS


def main(action="", *args):
    if action == "list" and len(args) in (2, 3) and args[0] in TOOLS and os.path.isabs(args[1]) and all(map(str.isdecimal, args[2:])):
        from session_parts.listing import listing

        print(json.dumps(listing(args[0], Path(args[1]), *map(int, args[2:])), ensure_ascii=False))
    elif action == "build" and not args or action in ("on", "off") and (args in (("flow",), ("rules",)) or args[:1] == ("skill",) and len(args) == 2):
        from session_parts.build import make

        print(make() if action == "build" else make(action, *args))
    else:
        raise ValueError("Expected list TOOL FOLDER [PID], build, or on or off with flow, rules or skill NAME")


if __name__ == "__main__":
    os.umask(0o077)
    # A name of a file can have half a character, which no output can have.
    sys.stdout.reconfigure(errors="replace")
    try:
        main(*sys.argv[1:])
    except (OSError, ValueError) as error:
        sys.exit(private_reason(error))
