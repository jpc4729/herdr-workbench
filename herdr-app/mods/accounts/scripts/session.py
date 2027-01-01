"""Start a session of an account in this terminal and folder. The tool replaces this process.

python3 -ISB session.py start ACCOUNT
                        resume ACCOUNT UUID
                        herd ACCOUNT ARGS     a worker, from a template of Herdr Core
                        continue UUID FROM TO the same session in another account of Claude Code
                        fork UUID FROM TO     a new session with its history, or with the newest part in another tool
                        summary UUID FROM TO  a new session that starts with a summary, which FROM writes
                        combine TO (UUID FROM FOLDER)...   a new session that reads all of these
                        handoff KEY ACCOUNT   again, after one of these wrote its files and then failed
                        check-start ACCOUNT   only see that a start would work
                        ACTION ACCOUNT ARGS   see ACTIONS in workbench/helper.py
Herdr Core alone uses restore ACCOUNT PROCESS, after it lost the terminal of a session: see workbench/recovery.py.
"""

import os
import sys

sys.path.append(__file__.rpartition("/")[0])
from workbench.cache import use_bytecode
from workbench.shell import enter

enter()
use_bytecode()

from workbench.records import CONTROL, UUID, reason
from workbench.root import check_root

# The mods run these as the program of a terminal, which closes with it.
IN_TERMINAL = ("continue", "fork", "summary", "combine", "handoff")


def main(args):
    check_root()
    action, *rest = args or [""]
    if action == "start" and len(rest) == 1:
        from workbench.start import launch

        launch(rest[0])
    elif action == "resume" and len(rest) == 2 and UUID.fullmatch(rest[1]):
        from workbench.start import launch

        launch(rest[0], rest[1])
    elif action == "restore" and len(rest) == 2:
        from workbench.recovery import restore

        restore(*rest)
    elif action == "herd" and rest:
        from workbench.start import launch_worker

        launch_worker(rest[0], rest[1:])
    elif action in ("continue", "fork") and len(rest) == 3 and UUID.fullmatch(rest[0]):
        from workbench import fork

        (fork.fork if action == "fork" else fork.continue_session)(*rest)
    elif action == "summary" and len(rest) == 3 and UUID.fullmatch(rest[0]):
        from workbench.hand_over import hand_over

        hand_over(*rest, summary=True)
    elif action == "combine" and len(rest) > 1 and len(rest) % 3 == 1:
        sources = list(zip(rest[1::3], rest[2::3], rest[3::3]))
        if not all(UUID.fullmatch(key) and os.path.isabs(folder) and not CONTROL.search(folder) for key, _, folder in sources):
            raise ValueError("combine needs a session ID, its account and its absolute folder for each session")
        from workbench.hand_over import combine

        combine(rest[0], sources)
    elif action == "handoff" and len(rest) == 2 and UUID.fullmatch(rest[0]):
        from workbench.handoff_start import start_handoff

        start_handoff(*rest)
    elif action == "check-start" and len(rest) == 1:
        from workbench.start import check_start

        check_start(rest[0])
    else:
        from workbench.helper import ACTIONS, run

        if action not in ACTIONS or not rest:
            raise ValueError("Expected an action and an account, such as start ACCOUNT or resume ACCOUNT UUID")
        run(action, rest[0], rest[1:])


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, RecursionError) as error:
        print(f"workbench: {reason(error)}", file=sys.stderr)
        if sys.argv[1:2] and sys.argv[1] in IN_TERMINAL:
            from workbench.questions import wait_for_enter

            wait_for_enter()
        sys.exit(1)
    except KeyboardInterrupt:
        sys.exit("workbench: Stopped. No session was started.")
