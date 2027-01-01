"""The replies of Grok, which only `grok export` can give, as Markdown."""

import json
import re
import subprocess
import tempfile
import time
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from io import StringIO

from workbench.root import SCRIPTS

from . import accounts, grok
from .messages import new_part, push, without_frame

AT_ONCE = 4
LONGEST = 12  # seconds for one session
ALL = 90  # seconds after which no other export starts
ROLES = {"## User": "user", "## Assistant": "assistant"}
PRIVATE = {"## Tools", "## Tool", "## System", "## Developer", "## Reasoning", "## Thinking"}
OFFLINE = "Grok export is unavailable. Showing cached history, prompts and names."


def waiting(db, ready, warnings):
    """The state of each session whose replies are older than it, newest first."""
    found = [row for row in db.execute("SELECT profile, key, wanted, done FROM exports JOIN sessions USING(key) "
                                       "ORDER BY time DESC") if row[0] in ready]
    if found and not grok.program():
        warnings.add(OFFLINE)
        return {}
    return {key: wanted for _, key, wanted, done in found if wanted != done}


def run(root, cache, keys):
    """The turns of each session, or None for one whose export failed. This takes long, so hold no lock."""
    end = time.monotonic() + ALL

    def one(key):
        return _export(root, cache, key, min(LONGEST, end - time.monotonic()))

    with ThreadPoolExecutor(AT_ONCE) as pool:
        return dict(zip(keys, pool.map(one, keys)))


def accept(account, states, replies):
    """Keep new replies, unless the files of the session changed after the export began."""
    for key, turns in replies.items():
        stored = account.db.execute("SELECT wanted, done, data FROM exports JOIN parts USING(key) "
                                    "WHERE key=? AND profile=?", (key, account.profile)).fetchone()
        if not stored or stored[1] == stored[0]:
            continue  # Another account, or another refresh was first.
        asked = json.loads(stored[2])["turns"]
        if stored[0] != states[key] or turns is None or turns and asked and all(role != "user" for role, _ in turns):
            account.warnings.add("Some grok history is unavailable.")
        else:
            account.db.execute("UPDATE exports SET done=wanted, turns=? WHERE key=?",
                               (json.dumps(turns, ensure_ascii=False).encode(), key))
            account.dirty.add(key)


def _export(root, cache, key, seconds):
    if seconds <= 0:
        return None
    profile, _, sid = key.partition(":")
    command = ["/usr/bin/python3", "-ISB", str(SCRIPTS / "session.py"), "export", profile, sid]
    # Files without a name keep no copy, and a program that Grok leaves behind cannot block them like a pipe.
    with tempfile.TemporaryFile(dir=cache) as output, tempfile.TemporaryFile(dir=cache) as errors:
        try:
            code = subprocess.run(command, env=accounts.environment(root), stdin=subprocess.DEVNULL,
                                  stdout=output, stderr=errors, timeout=seconds, check=False).returncode
        except (OSError, subprocess.TimeoutExpired):
            return None
        output.seek(0)
        errors.seek(0)
        if code:
            # This refusal is an answer: the session has no messages yet.
            refusal = f"Error: Session '{sid}' has no conversation content to export".encode()
            return [] if code == 1 and not output.read(1) and errors.read(128).rstrip(b"\n") == refusal else None
        try:
            return _parse(output.read().decode()) or None
        except UnicodeError:
            return None


def _parse(markdown):
    messages = []
    body = fence = None
    for line in StringIO(markdown):
        text = line.strip()
        heading = line.rstrip()
        if fence:
            if text.startswith(fence) and not text.strip(fence[0]):
                fence = None
        elif text.startswith(("```", "~~~")):
            fence = text[:len(text) - len(text.lstrip(text[0]))]
        elif heading in ROLES:
            body = []
            messages.append((ROLES[heading], body))
            continue
        elif heading in PRIVATE:
            body = None
        if body is not None:
            body.append(line)
    turns = [(role, without_frame(re.sub(r"\r?\n\Z", "", "".join(lines)))) for role, lines in messages]
    return [(role, text) for role, text in turns if text.strip()]


def merge(part, exported):
    """The part with the exported turns first, then the logged prompts that the export does not have yet.

    Its `ordered` says whether the place of each prompt is known, which is not so for one that came
    after the export.
    """
    result = dict(new_part(), **{name: part[name] for name in ("id", "cwd", "name", "parent")})
    for role, text in exported:
        push(result, role, text)
    prompts = [turn[1] for turn in part["turns"]]
    said = iter([text.strip() for role, text, *_ in result["turns"] if role == "user"])
    # Asking whether the iterator has a prompt also moves it on, so each has to come after the last one.
    result["ordered"] = not result["turns"] or all(prompt.strip() in said for prompt in prompts)
    places = defaultdict(deque)
    for i, prompt in enumerate(prompts):
        places[prompt.strip()].append(i)
    # Each exported prompt stands for one logged prompt, which still has its outer spaces.
    for turn in result["turns"]:
        if turn[0] == "user" and places.get(turn[1].strip()):
            i = places[turn[1].strip()].popleft()
            turn[1], prompts[i] = prompts[i], None
    for prompt in prompts:
        if prompt is not None:
            push(result, "user", prompt)
    return result
