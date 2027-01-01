"""Plans that outlast a compaction, a session and a tool.

python3 -ISB plan.py show [SLUG]                     the open plan of this checkout, and what to do next
python3 -ISB plan.py list                            each open plan of this repo
python3 -ISB plan.py new SLUG [--parent EPIC:M1] < body.md   save a new plan
python3 -ISB plan.py brief SLUG PART                 all that the owner of one part needs
python3 -ISB plan.py done SLUG PART < result.txt     close a part, with what proved it
python3 -ISB plan.py note SLUG < note.txt            keep a decision, a failed approach or a surprise
python3 -ISB plan.py move SLUG                       use the plan in this checkout and on this branch
python3 -ISB plan.py close SLUG                      end the plan. With open parts, give the reason on stdin

Run it in the checkout. Give text only on stdin, with <<'EOF', or the shell runs its backticks.
A plan is state/plans/<owner>/<repo>/SLUG.md in the data folder of Workbench, one folder for all
accounts and all worktrees of a repo.
It is plain Markdown: edit its text and its open parts in the file.

THE BODY. Indent a line of the user's text that looks like one of these headings.

## Request
The user's exact words, and each later change.

## Done when
- A result that the user can see, with the check that can fail.

## Approvals
The user's exact words with the date, or None. (optional, like the next three)

## Questions
What only the user can decide, your pick, and the parts that wait for the answer.

## Rules
What must stay the same, what is out of scope, and each decision with its reason.

## How to try it
The exact steps to start the program with test data and to use the changed path.

## Parts
- [ ] P1: The thinnest path that works end to end
  Files: src/a.ts, tests/
  After: none
  Check: `npm test a` passes and the page shows the total
  Any other line that the owner needs.
- [ ] P2: The next result
  Files: src/b.ts
  After: P1
  Check: ...

`Files` is one line of paths in the checkout, with commas and no other words.
`After` names the parts that must be done first. Add `user` for a part that waits for the user, such
as `After: P1, user`, and take it out when the answer is there. Parts that share no file can run at
the same time.
In an epic, the parts are milestones, M1 and so on, with no `Files`. Each gets its own plan with
--parent. Its request is one line, because `show` and `brief` also give the epic's.
"""

import os
import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path += [str(SCRIPTS), str(SCRIPTS.parents[2] / "scripts")]
try:
    import workbench_skills.paths  # noqa: F401
except ImportError:
    sys.exit("Use this skill from an installed Workbench.")

from planning.edits import close, create, finish_part, move, note
from planning.files import file_of, open_plans, read
from planning.pages import brief, listing, show, show_here


def main(args):
    # Every folder and file of the plans is private, whatever the umask of the terminal.
    os.umask(0o077)
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    if {"--help", "-h"} & set(args):
        print(__doc__)
        return
    # Python 3.9 of macOS has no match statement.
    command, rest = (args[0], args[1:]) if args else ("", [])
    if args == ["show"]:
        print(show_here())
    elif command == "show" and len(rest) == 1:
        print(show(read(file_of(*rest))))
    elif args == ["list"]:
        print("\n".join(listing(open_plans())) or "No open plan in this repo.")
    elif command == "new" and (len(rest) == 1 or len(rest) == 3 and rest[1] == "--parent"):
        create(rest[0], rest[2] if len(rest) == 3 else "")
    elif command == "brief" and len(rest) == 2:
        print(brief(read(file_of(rest[0])), rest[1]))
    elif command == "done" and len(rest) == 2:
        finish_part(*rest)
    elif command == "note" and len(rest) == 1:
        note(*rest)
    elif command == "move" and len(rest) == 1:
        move(*rest)
    elif command == "close" and len(rest) == 1:
        close(*rest)
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
