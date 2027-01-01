"""Start, check, message, wait for and stop the hc workers of one Workbench run.

A run is a folder with a `logs/` folder. Its workers are the children of the
caller's hc terminal that have the label `herd=<resolved run folder>`, and
the label `name` is a worker's task name. The hc name of a worker adds a hash
of its run, as two runs can each have a worker of the same task name.

Only the separate clean-history command edits prompt histories. Each hc call has a
time limit. Standard library only. Prints one JSON line, or
`{"error": ...}` on stderr with exit code 1. Each result and error gives
`next`, the next step, and `effects`: `none`, `unknown` or `applied`. A step
that waits names only the way of the caller's own tool and mode.

A row of `status` and `wait` is short: an absent flag is false, and an absent
value is empty or only in the full row of `status --full`.

Usage:
  herd.py start --run DIR --name NAME --template TOOL-ROLE
                [--model M] [--effort E] [--cwd DIR]
                [--context-file FILE] [--dry-run] [--handoff]
                [--owns PATH ...]          refuse paths that a live worker owns
  herd.py slots                            used and free slots across all runs
  herd.py runs                             the runs of this coordinator's workers,
                                           and the run folders with no live worker
  herd.py view                             the workers of all coordinators, for the
                                           Workbench window. Changes nothing
  herd.py status --run DIR [--full]        the run's workers and their reports
  herd.py send --run DIR NAME (TEXT | --text-file FILE) [--interrupt]
                                           write a message file, then tell the worker
  herd.py ack --run DIR NAME               mark the current report as handled, for
                                           a checked worker that stays idle
  herd.py keep --run DIR NAME              give a live worker to the user
  herd.py resume --run DIR NAME (TEXT | --text-file FILE)
                                           open a finished worker's session again
  herd.py wait --run DIR [--timeout N]     the next news of a child, then status with
                                           the text of each unhandled report. Returns
                                           early for a worker that shows no status
                                           after its start
  herd.py stop --run DIR [--force] [NAME ...]
                                           end and remove the run's workers. Waits a
                                           few seconds for a turn that is about to end
  herd.py clean --run DIR                  delete a run folder with no live worker,
                                           and remove its finished terminals
  herd.py clean-history                    only on approval, remove Workbench prompts
                                           from Claude Code and Codex prompt histories

TOOL is claude, codex, grok or agy, and ROLE is worker or reviewer.

A worker uses the account of the project of its `--cwd`, else the account of the
main session if that is the same tool, else `<tool>-default`. The label `account`
keeps it for a resume.
"""

import json
import sys
from pathlib import Path

# The skill can be a link from a plugin, also in a separate account home.
SCRIPTS = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path += [str(SCRIPTS), str(SCRIPTS.parents[2] / "scripts")]
try:
    import workbench_skills.paths  # noqa: F401
except ImportError:
    sys.exit("Use this skill from an installed Workbench.")

from herding.clean import clean
from herding.failure import BAD_RECORD, FIX_AND_RETRY, UNCERTAIN, Parser, fail
from herding.hc import HcTimeout, SnapshotError
from herding.keep import keep_worker
from herding.prompt_history import clean_histories
from herding.resume import resume
from herding.runs import runs
from herding.send import ack, send
from herding.slots import slots
from herding.start import start
from herding.status import status
from herding.stop import stop
from herding.view import view
from herding.wait import WAIT_SECONDS, wait


def command_parser():
    usage = __doc__.split("Usage:\n")[1]
    parser = Parser(usage=usage.strip(), description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    scoped = []

    def add(name, handler, *, run=True, effects="none"):
        command = commands.add_parser(name)
        command.set_defaults(run_command=handler, error_effects=effects)
        if run:
            scoped.append(command)
        return command

    def message(name, handler):
        command = add(name, handler)
        command.add_argument("name")
        command.add_argument("text", nargs="?")
        command.add_argument("--text-file", help="read the message from this file")
        return command

    start_cmd = add("start", start)
    start_cmd.add_argument("--name", required=True)
    start_cmd.add_argument("--template", required=True)
    start_cmd.add_argument("--model")
    start_cmd.add_argument("--effort")
    start_cmd.add_argument("--cwd", default=".")
    start_cmd.add_argument(
        "--context-file", help="add this text between the role text and the task"
    )
    start_cmd.add_argument(
        "--dry-run", action="store_true", help="print the launch, start nothing"
    )
    start_cmd.add_argument(
        "--handoff",
        action="store_true",
        help="give the worker to the user; only when the user asks",
    )
    start_cmd.add_argument(
        "--owns",
        action="append",
        metavar="PATH",
        help="a file or folder that the worker owns; refuse a path that a live worker owns",
    )
    add("slots", slots, run=False)
    add("runs", runs, run=False)
    add("view", view, run=False)
    add("status", status).add_argument("--full", action="store_true", help="print every field of a row")
    message("send", send).add_argument("--interrupt", action="store_true", help="first stop a working turn, once")
    add("ack", ack).add_argument("name")
    add("keep", keep_worker).add_argument("name")
    message("resume", resume)
    add("wait", wait).add_argument("--timeout", type=int, default=WAIT_SECONDS, help="seconds")
    # These commands can fail after changing files or terminals without reporting it.
    stop_cmd = add("stop", stop, effects="unknown")
    stop_cmd.add_argument("names", nargs="*", help="only these workers")
    stop_cmd.add_argument("--force", action="store_true", help="also stop workers mid-turn")
    add("clean", clean, effects="unknown")
    add("clean-history", clean_histories, run=False, effects="unknown")
    for command in scoped:
        command.add_argument("--run", required=True, help="the run folder")
    return parser


def main():
    args = command_parser().parse_args()
    try:
        result, code = args.run_command(args)
    except SnapshotError as error:
        # Also stop and clean read each snapshot before they change anything.
        fail(str(error), BAD_RECORD, "none")
    except (OSError, ValueError) as error:
        effects = args.error_effects
        uncertain = effects == "unknown" or isinstance(error, HcTimeout)
        fail(str(error), UNCERTAIN if uncertain else FIX_AND_RETRY, effects)
    print(json.dumps(result))
    return code


if __name__ == "__main__":
    sys.exit(main())
