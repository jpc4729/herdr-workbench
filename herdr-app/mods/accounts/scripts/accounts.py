"""List the accounts, add them, sign in to them and remove them. Each list is JSON.

python3 -ISB accounts.py list [--refresh]      all accounts. --refresh first asks the tools whose usage is old
                         profiles FOLDER       those that can start, and the one to start first in this folder
                         project FOLDER        the accounts of its project, and why one cannot start
                         project FOLDER use ACCOUNT
                         project FOLDER clear TOOL
                         connect TOOL [NAME]   a new account, or the one whose first sign-in did not finish
                         sign-in ACCOUNT       again, or after an import or a removal
                         import SOURCE         a new account with the history of a folder
                         use SOURCE            an account that uses a folder where it is, as JSON
                         folders               the sources, which are the user's own folders of the tools, as JSON
                         removal ACCOUNT       what a removal would do, with its possible answers, as JSON
                         remove ACCOUNT ANSWER [SEEN]   keep or delete the history, or unlink a folder of the user.
                                               SEEN is `seen` of `removal`: another account of that name is refused
                         wait ACCOUNT          until no removal of it runs
                         started PID...        the account and the role of each of these processes that Workbench started
connect, sign-in and import talk with the user, in a terminal that closes with this program.
"""

import sys

sys.path.append(__file__.rpartition("/")[0])
from workbench.cache import use_bytecode
from workbench.shell import enter

enter()
use_bytecode()
import signal

from workbench.records import reason
from workbench.root import check_place, check_root, is_new, make_root

IN_TERMINAL = ("connect", "sign-in", "import")


def main(action="", *args):
    if action == "list" and args in ((), ("--refresh",)):
        look()
        from workbench.lists import accounts

        answer(accounts(again=bool(args)))
    elif action == "profiles" and len(args) == 1:
        look()
        from workbench.choices import choices

        answer(choices(*args))
    elif action == "project" and (len(args) == 1 or len(args) == 3 and args[1] in ("use", "clear")):
        look()
        from workbench import projects

        if args[1:]:
            {"use": projects.use, "clear": projects.clear}[args[1]](args[0], args[2])
        answer(projects.project(args[0]))
    elif action == "folders" and not args:
        look()
        from workbench.existing import folders

        answer(folders())
    elif action == "connect" and len(args) in (1, 2):
        make_root()
        from workbench.login import connect

        connect(*args)
    elif action == "sign-in" and len(args) == 1:
        check_root()
        from workbench.login import sign_in

        sign_in(*args)
    elif action in ("import", "use") and len(args) == 1:
        make_root()
        from workbench import existing

        if action == "use":
            answer(existing.use(*args))
        else:
            existing.import_history(*args)
    elif action == "removal" and len(args) == 1:
        check_root()
        from workbench.removal import facts

        answer(facts(*args))
    elif action == "remove" and len(args) in (2, 3):
        check_root()
        from workbench.removal import remove

        remove(*args)
    elif action == "wait" and len(args) == 1:
        check_root()
        from workbench.removal import wait

        wait(*args)
    elif action == "started" and args and all(pid.isdecimal() for pid in args):
        look()
        from workbench.started import started

        answer({pid: {"account": name, "role": role} for pid, (name, role, _) in started(set(map(int, args))).items()})
    else:
        raise ValueError("Expected an action, such as connect TOOL, sign-in ACCOUNT or remove ACCOUNT ANSWER")


def look():
    """Only to look makes no folder."""
    check_place()
    if not is_new():
        check_root()


def answer(value):
    import json

    print(json.dumps(value))


def stop(number, _):
    # Leave through each finally, so that no half of an account stays.
    sys.exit(128 + number)


if __name__ == "__main__":
    for number in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
        signal.signal(number, stop)
    try:
        main(*sys.argv[1:])
    except (OSError, ValueError, RecursionError) as error:
        print(f"workbench: {reason(error)}", file=sys.stderr)
        if sys.argv[1:2] and sys.argv[1] in IN_TERMINAL:
            from workbench.questions import wait_for_enter

            wait_for_enter()
        sys.exit(1)
