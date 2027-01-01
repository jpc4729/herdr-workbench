"""List and change the MCP servers of each account and of a repository, for the Connections panel.

python3 -ISB connections.py list FOLDER
                            services FOLDER       who is signed in to the CLIs that the repository uses
                            check ACCOUNT FOLDER
                            icons HOST...
                            change ACCOUNT FOLDER remove|on|off|logout NAME SCOPE FILE
                            change ACCOUNT FOLDER add NAME SCOPE TARGET
                            terminal ACCOUNT FOLDER login NAME SCOPE FILE
                            terminal ACCOUNT FOLDER add NAME SCOPE TARGET

It prints its answer as JSON, or {"error": TEXT}. Beside the error, `command` shows in a terminal what
a tool said, and `unlisted` is true if the accounts are not known.

`list` reads files only: it starts no server and calls no tool of a provider. `check` runs the
health check of the tool, which can start the servers. `icons` asks the website of each host for
its icon, without a sign-in, a cookie or the rest of the address, and keeps it. No output has a header, a token, a value
of a variable or an argument that could be one. So the error text of a tool never shows either.
"""

import sys

# scripts/pack-layout names the folder of a mod workbench-NAME.
MODS, MOD, FOLDER, _ = __file__.rsplit("/", 3)
sys.path += [f"{MODS}/{MOD}/{FOLDER}", f"{MODS}/{MOD.replace('connections', 'accounts')}/{FOLDER}"]
try:
    from workbench.cache import use_bytecode
    from workbench.shell import enter
except ImportError:
    sys.exit("The Accounts mod of Workbench is missing. Connections needs it to find your accounts.")

enter()
use_bytecode()
import json
import os
import re
from pathlib import Path

from mcp_servers.accounts import accounts
from mcp_servers.files import Failed
from mcp_servers.shown import HOST, clean, plain
from workbench.records import private_reason

ACTIONS = {"change": ("add", "remove", "on", "off", "logout"), "terminal": ("add", "login")}


def main(args):
    mode, *rest = args or [""]
    # A folder can have a character that joins two letters or emoji, but nothing else can.
    paths = {1} if mode in ("list", "services") else {2, 6} if args[3:4] != ["add"] else {2}
    if any(re.search(r"[\x00-\x1f\x7f]", arg) if i in paths else plain(arg) != arg for i, arg in enumerate(args)):
        raise Failed("Control characters are not allowed.")
    if mode in ("list", "services") and len(rest) == 1 and os.path.isabs(rest[0]):
        folder = Path(os.path.realpath(rest[0]))
        if mode == "list":
            from mcp_servers.listing import listing

            return listing(folder)
        from mcp_servers.services import signed_in

        return signed_in(folder)
    if mode == "icons" and 0 < len(rest) <= 20 and all(HOST.fullmatch(host) for host in rest):
        from mcp_servers.icons import icons

        return icons(rest)
    if mode in ("check", *ACTIONS) and len(rest) >= 2 and os.path.isabs(rest[1]):
        account, folder, tool = rest[0], Path(os.path.realpath(rest[1])), rest[0].split("-", 1)[0]
        if account not in [entry[0] for entry in accounts()]:
            raise Failed(f"{clean(account, 60)} is not connected.")
        if mode == "check" and len(rest) == 2:
            from mcp_servers.checks import check

            return {"states": check(account, tool, folder)}  # a server can have the name "error"
        if len(rest) == 6 and rest[2] in ACTIONS.get(mode, ()):
            from mcp_servers import changes

            if mode == "terminal":
                sys.exit(changes.terminal(account, tool, folder, *rest[2:]))
            changes.change(account, tool, folder, *rest[2:])
            return {}
    sys.exit("usage: " + __doc__.split("\n\n")[1])


if __name__ == "__main__":
    # A file can have half a character, which no output can have.
    sys.stdout.reconfigure(errors="replace")
    try:
        said = main(sys.argv[1:])
    except Failed as error:
        said = {"error": str(error), **error.more}
    except OSError as error:
        said = {"error": private_reason(error)}
    print(json.dumps(said, ensure_ascii=False))
