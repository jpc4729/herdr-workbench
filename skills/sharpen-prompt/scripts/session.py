"""Find a saved session of Claude Code, or print it in a compact form.

Reads transcripts of ready Workbench accounts only. The transcript format is
internal to its tool, so a record of an unknown shape is skipped and counted,
and a transcript with no message is an error.

Usage:
  session.py find [--skip ID] [WORD ...]   latest sessions that hold every word,
                                           without the current one
  session.py read ID [--part N]            one part of the session
  session.py read ID --item N [--part N]   one clipped piece, whole
The ID `current` is the session that runs the command. Nothing here writes.
"""

import argparse
import os
import sys
from collections import defaultdict
from contextlib import suppress
from datetime import datetime
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.append(str(Path(__file__).resolve().parents[3] / "scripts"))
try:
    from workbench_skills.paths import scripts

    sys.path += [str(scripts(mod)) for mod in ("sharpen", "accounts")]
    from sharpening import claude, turns
    from sharpening.transcripts import display
    from workbench.account import ready
    from workbench.root import ROOT, check_root
except ImportError:
    sys.exit("Use the sharpen-prompt skill installed with Workbench.")

# An agent tool can cut the output of a command at 30,000 characters.
PART_CHARS = 25_000
FIND_ROWS = 15
CURRENT = os.environ.get("CLAUDE_CODE_SESSION_ID", "")


def transcripts():
    """{id: copies}, newest session first, each ID's longest copy first.

    A session resumed with another account has a copy in each home, and the
    copies can differ. A copy is (size, mtime, path, account).
    """
    copies = defaultdict(list)
    for found in ready(("claude",)):
        with suppress(OSError):  # it has no session yet
            for path, info in claude.saved(found.config, 1, "projects"):
                if path.suffix == ".jsonl" and not path.name.startswith("agent-"):
                    copies[path.stem].append((info.st_size, info.st_mtime, path, found.name))
    for found in copies.values():
        found.sort(reverse=True)
    return dict(sorted(copies.items(), key=lambda row: max(copy[1] for copy in row[1]), reverse=True))


def stamp(mtime):
    return datetime.fromtimestamp(mtime).strftime("%Y-%m-%d %H:%M")


def overview(path):
    """(title, prompts, words to search, folder) of a transcript."""
    titles, prompts, places, folder = {}, [], set(), ""
    for row in claude.load(path, claude.FIND_MARKS, skip_tool_results=True):
        claude.note_title(row, titles)
        folder = row.get("cwd") or folder
        places.update(str(row.get(key) or "") for key in ("cwd", "gitBranch"))
        prompts += filter(None, [claude.prompt(row)])
    return claude.title_from(titles), prompts, places, folder


def find(words, skip):
    words = [word.lower() for word in words]
    shown = 0
    for session, copies in transcripts().items():
        if session == skip:
            continue
        _, _, path, name = copies[0]
        try:
            title, prompts, places, folder = overview(path)
        except OSError:
            continue  # Deleted or locked during the scan.
        haystack = "\n".join([session, title, *places, *prompts]).lower()
        if not prompts or not all(word in haystack for word in words):
            continue
        date = stamp(max(copy[1] for copy in copies))
        count = f"{len(prompts)} prompt{'' if len(prompts) == 1 else 's'}"
        print(f"{session}  {date}  {name}  {turns.one_line(display(folder))}  {count}  {turns.one_line(title or prompts[0])[:80]}")
        shown += 1
        if shown == FIND_ROWS:
            print(f"(the latest {FIND_ROWS} matches; add words to narrow them)")
            break
    if not shown:
        print("no session matches", file=sys.stderr)
    return 0 if shown else 1


def locate(prefix):
    sessions = transcripts()
    hits = [session for session in sessions if session.startswith(prefix)]
    if not hits:
        sys.exit(f"no session has an ID that starts with {prefix}")
    if len(hits) > 1:
        sys.exit(f"{len(hits)} sessions match, give more of the ID:\n" + "\n".join(hits[:FIND_ROWS]))
    return hits[0], sessions[hits[0]]


def render(session, copies):
    """(the whole session in file order as text, the full text of each clip)."""
    size, _, path, _ = copies[0]
    said = turns.Turns()
    try:
        claude.read([path], said)
    except OSError as error:
        sys.exit(f"cannot read {path}: {error}")
    if not said.messages and not said.prompts:
        sys.exit(f"no message found in {path}: the transcript format may have changed")
    head = [
        f"Session: {session}",
        f"File: {display(path)}",
        *(
            f"Other copy, not read: {display(other)} ({other_size / 1048576:.1f} MB, {stamp(mtime)})"
            for other_size, mtime, other, _ in copies[1:]
            if other_size != size
        ),
        *said.about(),
        "Not shown: thinking, injected context, the steps inside subagents.",
        (
            f"Clipped: tool output to {turns.TOOL_CLIP} characters; reports, errors and"
            f" pasted text to {turns.LONG_CLIP}; Edit and Write show only the path."
            " Each clipped piece names its --item number."
            " Common secret shapes are masked, and a mask can hit an ordinary name."
        ),
    ]
    if not said.messages:
        head.append(
            "Warning: only queued prompts were parsed. If the session held more,"
            " the transcript format may have changed."
        )
    return "\n".join([*head, *said.doubts()]) + "\n\n" + "\n\n".join(said.body) + "\n", said.items


def split_parts(text):
    """Cut at line ends, so a part starts with a whole line.

    A line longer than a part is cut, and the rest keeps the gutter.
    """
    parts, current, size = [], [], 0
    for line in text.split("\n"):
        while line is not None:
            piece, line = line[:PART_CHARS], "| " + line[PART_CHARS:] if len(line) > PART_CHARS else None
            if current and size + len(piece) + 1 > PART_CHARS:
                parts.append("\n".join(current))
                current, size = [], 0
            current.append(piece)
            size += len(piece) + 1
    return [*parts, "\n".join(current)]


def page(text, part, what):
    parts = split_parts(text)
    total = len(parts)
    if not 1 <= part <= total:
        sys.exit(f"part {part} does not exist: {what} has {total} parts")
    print(f"[part {part} of {total}]")
    print(parts[part - 1])
    print(f"[next: --part {part + 1}]" if part < total else "[last part]")
    return 0


def read(prefix, part, item):
    text, items = render(*locate(prefix))
    if item is None:
        return page(text, part, "this session")
    if not 1 <= item <= len(items):
        sys.exit(f"item {item} does not exist: this session has {len(items)} items")
    return page(turns.gutter(items[item - 1]), part, "this item")


def main():
    # A transcript can hold a lone surrogate, which cannot be encoded.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    find_cmd = commands.add_parser("find")
    find_cmd.add_argument("--skip", default=CURRENT, help="an ID to leave out in place of the current one")
    find_cmd.add_argument("words", nargs="*")
    read_cmd = commands.add_parser("read")
    read_cmd.add_argument("id")
    read_cmd.add_argument("--part", type=int, default=1)
    read_cmd.add_argument("--item", type=int, help="print one clipped piece, whole")
    args = parser.parse_args()
    # In a session of Antigravity, HOME is its private folder in the root.
    if Path(os.environ["HOME"]).is_relative_to(ROOT):
        os.environ["HOME"] = str(ROOT.parent)
    try:
        check_root()
    except (OSError, ValueError) as error:
        sys.exit(f"Could not list Workbench accounts. {error}.")
    if args.command == "find":
        return find(args.words, args.skip)
    if args.id == "current" and not CURRENT:
        sys.exit("the current session has no ID here: give the ID")
    return read(CURRENT if args.id == "current" else args.id, args.part, args.item)


if __name__ == "__main__":
    sys.exit(main())
