"""Accept a synthetic, completed Grok Markdown export in memory. Never invoke a provider."""

import json
import os
import re
from collections import defaultdict, deque, namedtuple
from io import StringIO

import sources
from query import removed

Ticket = namedtuple("Ticket", "key config revision files")
ROLES = {"## User": "user", "## Assistant": "assistant"}
PRIVATE = {"## Tools", "## Tool", "## System", "## Developer", "## Reasoning", "## Thinking"}


def begin(db, root, key):
    """Bind a test export to one active, indexed session and its current source files."""
    from index import VERSION, input_marks
    from reader import private, profiles

    profile, _, sid = key.partition(":")
    if not re.fullmatch(r"grok-[a-z0-9_-]+", profile) or not sources.uid(sid):
        return None
    if (db.execute("PRAGMA user_version").fetchone()[0] != VERSION
            or db.execute("PRAGMA database_list").fetchone()[2] != root + "/cache/workbench-search/trial.sqlite3"
            or os.path.realpath(root) != root):
        return None
    try:
        private(os.lstat(root), True)
        config = profiles(root).get(profile)
        if not config or removed(root, profile):
            return None
        row = db.execute("""SELECT digest FROM parts JOIN profiles USING(profile)
                            WHERE profile=? AND root=? AND hidden=0 AND key=?""",
                         (profile, config, key)).fetchone()
        if row is None:
            return None
        folder = f"{config}/agent-host/sessions/{sid}"
        files, _ = sources.inventory(config, "grok")
        if folder + "/meta.json" not in files:
            return None
        if input_marks(db, profile) != files:
            return None
        with sources.directory(folder) as fd:
            for suffix in ("", "-wal", "-shm", "-journal"):
                sources.collect(files, fd, folder, "session.sqlite" + suffix, strict=True)
        return Ticket(key, config, row[0], files)
    except OSError:
        return None


def finish(db, root, ticket, markdown):
    """Discard an absent, malformed or late result without disturbing the last usable reply."""
    import index

    if ticket is None or not isinstance(markdown, bytes):
        return False
    try:
        turns = parse(markdown.decode())
    except UnicodeError:
        return False
    if not turns:
        return False
    current = begin(db, root, ticket.key)
    if current != ticket:
        return False
    profile, _, sid = current.key.partition(":")
    # Re-read project prompts outside the write transaction. A merged transcript
    # cannot distinguish prompts from the project log and those in the export.
    try:
        sessions = sources.grok(current.config, current.files)
        source = next(((p, t) for p, t in sessions if p["id"] == sid), None)
    except OSError:
        return False
    if source is None:
        return False
    part, timestamp = source
    first = next((text for role, text in turns if role == "user"), None)
    if first is None and part["turns"]:
        return False
    exported = sources.blank(sid)
    if first and sources.worker(first.strip()):
        exported["skip"] = True
    else:
        for role, text in turns:
            sources.push(exported, role, text)
    merge(part, exported["turns"], exported["skip"])
    index.prepare(db)
    with db:
        db.execute("BEGIN IMMEDIATE")
        if begin(db, root, current.key) != current:
            return False
        index.store(db, profile, current.key, current.key, timestamp, part, set())
        index.rebuild(db, current.key, {})
        index.finish(db)
    return True


def restore(db, key, part):
    row = db.execute("SELECT data FROM parts WHERE key=?", (key,)).fetchone()
    if row:
        old = json.loads(row[0])
        if "exported_turns" in old:
            merge(part, old["turns"][:old["exported_turns"]], old["skip"])


def merge(part, turns, skip):
    # One match consumes one occurrence, preserving the prompt log's original whitespace.
    prompts = part["turns"]
    part["skip"] = skip
    part["turns"] = turns
    part["exported_turns"] = len(turns)
    if skip:
        return
    positions = defaultdict(deque)
    for i, prompt in enumerate(prompts):
        positions[prompt[1].strip()].append(i)
    for turn in turns:
        if turn[0] == "user" and (matches := positions.get(turn[1].strip())):
            i = matches.popleft()
            turn[1] = prompts[i][1]
            prompts[i] = None
    turns.extend(prompt for prompt in prompts if prompt is not None)


def parse(text):
    messages = []
    body = fence = None
    for line in StringIO(text):
        stripped = line.strip()
        if fence:
            if stripped.startswith(fence) and not stripped.strip(fence[0]):
                fence = None
        elif stripped.startswith(("```", "~~~")):
            fence = stripped[:len(stripped) - len(stripped.lstrip(stripped[0]))]
        elif line.rstrip() in ROLES:
            body = []
            messages.append((ROLES[line.rstrip()], body))
            continue
        elif line.rstrip() in PRIVATE:
            body = None
        if body is not None:
            body.append(line)
    turns = []
    for role, lines in messages:
        body = re.sub(r"\r?\n\Z", "", "".join(lines))
        if body.startswith(("\n", "\r\n")):
            body = re.sub(r"^\r?\n|\r?\n\Z", "", body)
        if body.strip():
            turns.append((role, body))
    return turns
