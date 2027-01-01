"""Count the tokens and the work in the logs of Claude Code and Codex, for the Insights tab. Each answer is JSON.

python3 -ISB insights.py refresh        count what is new, and give {"through": DAY, "unread": COUNT}
                         report [--days N | --from DAY --to DAY] [--project NAME] [--tool claude|codex]
                         scan           one of the processes of a refresh, see token_counts/scans.py

The first refresh reads all logs, and so does one with no cache, after a change of the ready accounts, or when a log that
could not be read can be read now or is gone. Others start at the day before the last one. A report reads only the saved totals. Its period is N days up to today, 7 without N
and all for 0, or DAY to DAY, both included. A DAY is a date, YYYY-MM-DD, in the time zone of the first refresh.

  {"refreshed": seconds since 1970 of the last refresh, or null before the first one,
   "unread": logs that could not be read,
   "first_day": the oldest day with totals, or null,
   "period": {"from": DAY, "to": DAY, "days": N},
   "previous": {"from": DAY, "to": DAY, "days": N},   the equal period just before
   "filter": {"project": NAME or null, "tool": TOOL or null},
   "projects": [NAME, ...],   all projects in both periods for a filter menu, most tokens first
   "folders": {NAME: [folder, ...], ...},   the known folders of each of those projects
   "total": NUMBERS, "previous_total": NUMBERS,
   "days": [{"day": DAY, NUMBERS...}, ...],   every day of the period, oldest first
   "by": {"tool": ROWS, "project": ROWS, "model": ROWS, "effort": ROWS, "role": ROWS},
   "sessions": [SESSION, ...]}   worth a look, at most 20, the strongest first

  ROWS is [{"name": NAME, NUMBERS..., "previous": NUMBERS}, ...], most tokens first. It also has the
  names that only the previous period has. A role is "you" (your own sessions) or "subagent", which
  includes Workbench workers.

  NUMBERS has these keys, each a whole number, with 0 for none:
    requests, input, cache_read, cache_write, output   Requests to a model and their tokens. The four
                     token parts do not overlap: their sum is the total, and all input is the first three.
    calls, failed    Tool calls of all roles, and those that ended in an error or that a permission
                     rule blocked. A call that you rejected or stopped did not fail.
    sessions, turns, interruptions, compactions   Of your own sessions only. A turn is one prompt
                     from you. A session over several days counts once in a period, and once in each
                     day of "days", so do not add up "days". Likewise for "model" rows.
    corrections      Turns that correct Claude. Claude only, 0 for Codex.
    features, fixed  "feat" commits in the repos of your Claude sessions, by any author, and those
                     with a "fix" commit in the same repo within 48 hours. Claude only.
  Rows of "model" and their "previous" do not have features and fixed. Those of "effort" and "role" have
  only requests and the four token parts.

  SESSION is {"tool": TOOL, "profile": the account, such as "claude-default", "id": the exact session ID,
    "project": NAME, "title": the name of a Claude session or null, "last": UTC time of its last record,
    "reasons": [{"kind": KIND, "count": N}, ...]}. KIND is failed, interruptions, compactions or
    corrections. The counts are of the period and of the main session, without its subagents.
"""

import sys

# scripts/pack-layout names the folder of a mod workbench-NAME.
MODS, MOD, FOLDER, _ = __file__.rsplit("/", 3)
sys.path += [f"{MODS}/{MOD}/{FOLDER}", f"{MODS}/{MOD.replace('prompt-insights', 'accounts')}/{FOLDER}"]
try:
    from workbench.cache import use_bytecode
except ImportError:
    sys.exit("The Accounts mod of Workbench is missing. Insights needs it to find your accounts.")

use_bytecode()
import argparse
import json
import os
from datetime import date

from workbench.records import private_reason


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(f"{message[:1].upper()}{message[1:]}.")


def day(text):
    try:
        return date.fromisoformat(text).isoformat()
    except ValueError:
        raise argparse.ArgumentTypeError("use a date such as 2026-12-31") from None


def main(args):
    parser = Parser()
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("refresh")
    options = commands.add_parser("report")
    options.add_argument("--days", type=int)
    options.add_argument("--from", dest="first", type=day)
    options.add_argument("--to", dest="last", type=day)
    options.add_argument("--project")
    options.add_argument("--tool", choices=("claude", "codex"))
    asked = vars(parser.parse_args(args))
    if asked.pop("command") == "refresh":
        from token_counts.refresh import refresh

        return refresh()
    from token_counts.report import report

    return report(**asked)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        if sys.argv[1:] == ["scan"]:
            from token_counts.scans import scan_share

            scan_share()
        else:
            print(json.dumps(main(sys.argv[1:]), separators=(",", ":")))
    except (OSError, ValueError) as error:
        sys.exit(private_reason(error))
    except (AttributeError, TypeError, LookupError, ArithmeticError, RuntimeError) as error:
        sys.exit(f"Insights could not process its data ({type(error).__name__}).")
