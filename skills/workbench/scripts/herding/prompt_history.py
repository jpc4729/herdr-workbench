"""The command clean-history, for the prompt histories of Claude Code and Codex."""

import fcntl
import hashlib
import json
import os
import re
import stat
import time
from contextlib import ExitStack, suppress

from workbench_skills.paths import ROOT

from .failure import outcome
from .hc import directory
from .launch import hc_name
from .names import CHOICE, NAME, RUN_HASH_LENGTH, RUN_ID, RUN_NAME, RUN_ROOTS
from .words import DELIVERY

# Managed Claude and Codex profiles can be default, numbered or named.
HISTORY_ACCOUNT = re.compile(r"(claude|codex)-[a-z0-9][a-z0-9_-]{0,31}")
# A copied account can still have its original markers.
BACKUP_HOME = re.compile(r"[._-](?:bak|backup)(?:[._-]|$)", re.IGNORECASE)
# What Claude saves in place of a long or multi-line text that hc types.
PASTED = re.compile(r"\[Pasted text #(\d+)(?: \+\d+ lines)?\]")
HISTORY_LOCK_TRIES = 5
# hc 0.1.23 terminals.rs and addr.rs. An arbitrary XML attribute is not a terminal.
HC_ID = r"t[1-9][0-9bcdfghjkmnpqrstvwxyz]*"
# A run may already be gone. Match the scratch path and the same task across files.
HISTORY_RUN = rf"(?:{'|'.join(map(re.escape, map(str, RUN_ROOTS)))})/(?:(?!\.\.?/){RUN_ID.pattern}/){{2}}{RUN_NAME.pattern}"
HISTORY_REPORT = r"\.a[1-9][0-9]*\.r[1-9][0-9]*\.md"
# Before 0.1.0, a worker without an attempt used .report.md for round one, then .a0.r2.md and up.
# A prompt history can still have these notes.
ROUND_REPORT = rf"(?:{HISTORY_REPORT}|\.a0\.r(?:[2-9]|[1-9][0-9]+)\.md)"
# A Codex reviewer can start a finding with a file and line instead of a severity.
REVIEW_PATH_PART = r"\.?[A-Za-z0-9_][A-Za-z0-9._-]*"
REVIEW_LOCATION = rf"{REVIEW_PATH_PART}(?:/{REVIEW_PATH_PART})*:[1-9][0-9]*"
MESSAGE_NOTICE = (
    rf"Message (?P<number>[1-9][0-9]*): (?P<base>{HISTORY_RUN}/logs/{NAME.pattern})\.msg\.(?P=number)\.md"
    rf"\. Report: (?P=base){ROUND_REPORT}\."
)
HC_NOTE = re.compile(
    rf"(?:<hc>(?P<ended>{HC_ID}) {NAME.pattern}-[0-9a-f]{{{RUN_HASH_LENGTH}}} "
    r"(?:(?:exited|is blocked) \([^()<>\n]+\)|hit an error(?:: [^<>\n]+)?)\. "
    r"(?:Last lines:\n(?:(?!</hc>).)*\n)?(?:See|Read): hc read (?P=ended)"
    rf'|<hc from="(?P<sender>{HC_ID})(?: (?P<terminal>[a-z0-9][a-z0-9._-]{{0,31}}))?"'
    rf'(?: reach="hc send (?P=sender) when done or stuck")?>(?:{MESSAGE_NOTICE}'
    rf"|(?:Done|Partly done|Blocked|Answer:?|P1|P2|SUSPECT|FLOW|FIXED|OPEN|NONE:?|VERDICT:?|{REVIEW_LOCATION})\. Report: "
    rf"(?P<run>{HISTORY_RUN})/logs/(?P<task>{NAME.pattern})(?:{ROUND_REPORT}|\.report\.md)))</hc>(?:\n|\Z)",
    re.DOTALL,
)
AGENT_PROMPT = re.compile(
    rf"Workbench (?:worker|reviewer) task: (?P<task>{NAME.pattern})\.\n\n"
    rf"Brief: (?P<brief>{HISTORY_RUN}/logs/(?P=task))\.brief\.md\. "
    rf"(?:Report: (?P=brief){HISTORY_REPORT}\. Coordinator: {HC_ID}\. Mode: (?:quiet|send)\. )?"
    rf"(?:Workbench depth: [12]\. )?Model: (?:template default|{CHOICE.pattern})\. Effort: (?:template default|{CHOICE.pattern})\."
    r"(?: Owns: /\S*(?:, /\S*)*\.)?"
    rf"|(?:(?:{'|'.join(map(re.escape, DELIVERY.values()))})\n\n)?{MESSAGE_NOTICE}(?: Mode: (?:quiet|send)\.)?",
)


def prompt_text(entry, folder):
    """The full text of one entry of a prompt history in an account's folder."""
    if "text" in entry and "display" in entry:
        return ""
    if folder.name.startswith(".codex"):
        return entry["text"].strip()
    text = entry["display"].strip()
    pasted = PASTED.fullmatch(text)
    if not pasted:
        return text
    paste = entry["pastedContents"][pasted[1]]
    if "content" in paste:
        return paste["content"].strip()
    key = paste["contentHash"]
    if not re.fullmatch(r"[0-9a-f]{16}", key):
        return ""
    file = folder / "paste-cache" / f"{key}.txt"
    # Opening a pipe would wait for its writer.
    if file.parent.is_symlink() or file.is_symlink() or not file.is_file():
        return ""
    data = file.read_bytes()
    if hashlib.sha256(data).hexdigest()[:16] != key:
        return ""
    return data.decode("utf-8").strip()


def workbench_prompt(text):
    """Keep a whole group of hc notes if any part might be a user message."""
    if not text.startswith("<hc"):
        return bool(AGENT_PROMPT.fullmatch(text))
    start = 0
    while start < len(text):
        note = HC_NOTE.match(text, start)
        if not note:
            return False
        if note["run"] and note["terminal"] != hc_name(note["run"], note["task"]):
            return False
        start = note.end()
    return True


def agent_prompt(line, folder):
    """True if a line of a prompt history holds a prompt that an agent wrote."""
    # Most lines are the user's. Do not parse them.
    if not any(part in line for part in (b"</hc>", b"Brief: ", b"Report: ", b'"[Pasted text #')):
        return False
    try:
        return workbench_prompt(prompt_text(json.loads(line), folder))
    # Claude deletes old pastes. Keep each line that herd.py cannot read.
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RecursionError):
        return False


def history_locked(file):
    """Take the lock that Codex takes before it writes or trims its history."""
    for _ in range(HISTORY_LOCK_TRIES):
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except BlockingIOError:
            time.sleep(0.02)
    return False


def erase_agent_rows(file, folder, *, join_rows):
    """Overwrite the prompts of agents in one prompt history with spaces.

    No other byte moves and the file keeps its length, so an append at the same
    time, a failed write or a stop cannot change a prompt of the user. Claude
    accepts spaces around a row. Codex can trim whole lines on a later append,
    so joining a blank line to a user prompt can make that prompt expire sooner."""
    fd = file.fileno()
    rows, start, join_previous = [], 0, False
    for line in file:
        # A last line without its end can be an append that still runs.
        if line.endswith(b"\n") and agent_prompt(line, folder):
            rows.append((start - 1, b"\n" + line) if join_previous else (start, line))
        else:
            join_previous = join_rows
        start += len(line)
    if not rows or not history_locked(file) or os.fstat(fd).st_nlink != 1:
        return 0
    changed = 0
    for start, row in rows:
        if os.pread(fd, len(row), start) != row:
            continue
        text = row.strip()
        blank = os.pwrite(fd, b" " * len(text), start + row.index(text))
        if blank != len(text):
            continue
        changed += 1
        # Join the rows last: the row of the user must not get half an agent row.
        if join_rows:
            os.pwrite(fd, b" ", start if row.startswith(b"\n") else start + len(row) - 1)
    return changed


def private_marker(directory, name):
    info = os.stat(name, dir_fd=directory, follow_symlinks=False)
    return (
        stat.S_ISREG(info.st_mode)
        and stat.S_IMODE(info.st_mode) == 0o600
        and info.st_uid == os.geteuid()
        and info.st_nlink == 1
        and info.st_size == 0
    )


def private_folder(fd):
    info = os.fstat(fd)
    return stat.S_IMODE(info.st_mode) == 0o700 and info.st_uid == os.geteuid()


def clean_account(accounts, home):
    """Clean the prompt history of one account and return the number of prompts that it removed.
    Skip an account that is not connected and private, and a history that is missing or locked."""
    account = HISTORY_ACCOUNT.fullmatch(home.name)
    if not account or BACKUP_HOME.search(home.name):
        return 0
    with suppress(OSError), ExitStack() as stack:
        base = stack.enter_context(directory(home.name, accounts))
        if not private_folder(base) or not private_marker(base, ".ready"):
            return 0
        entries = os.listdir(base)
        if ".pending" in entries or ".linked" in entries:  # The tool folder of a linked account is the user's.
            return 0
        folder = home / f".{account[1]}"
        config = stack.enter_context(directory(folder.name, base))
        if not private_folder(config):
            return 0
        flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
        with os.fdopen(os.open("history.jsonl", flags, dir_fd=config), "r+b") as file:
            info = os.fstat(file.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid():
                return 0
            return erase_agent_rows(file, folder, join_rows=account[1] == "claude")
    return 0


def clean_histories(args):
    """Explicit maintenance of the accounts of a marked install."""
    removed = 0
    with suppress(OSError), directory(ROOT) as base:
        if private_folder(base) and private_marker(base, ".workbench-root"):
            with directory("accounts", base) as accounts:
                if private_folder(accounts):
                    for name in sorted(os.listdir(accounts)):
                        removed += clean_account(accounts, ROOT / "accounts" / name)
    return outcome("No further action.", "applied" if removed else "none", removed=removed), 0
