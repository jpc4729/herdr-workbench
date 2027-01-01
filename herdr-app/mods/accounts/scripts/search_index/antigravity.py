"""The sessions of Antigravity: a database with a summary of each, and a log for most."""

import json
import re
import sqlite3
from contextlib import closing

from .fields import MILLISECONDS, decoded_folder, field, row
from .files import Inventory, mark, open_child, open_file, open_folder, sqlite_uri
from .messages import UUID, is_injected, is_worker, new_part, push, without_frame

STATE = "antigravity-cli"
SUMMARIES = "conversation_summaries.db"
LOG = "transcript_full.jsonl"


def inventory(_, config):
    files = Inventory()
    base = f"{config}/{STATE}"
    with open_folder(config) as folder, open_child(folder, STATE) as state:
        if state is not None:
            for suffix in ("", "-wal", "-shm", "-journal"):
                files.file(state, base, SUMMARIES + suffix)
            files.tree(state, base, "conversations", 0, ".db")
            files.tree(state, base, "brain", 3, LOG)
    return files


def database_path(config, sid):
    return f"{config}/{STATE}/conversations/{sid}.db"


def log_path(config, sid):
    return f"{config}/{STATE}/brain/{sid}/.system_generated/logs/{LOG}"


def lock_path(config, sid):
    return f"{config}/{STATE}/presence/{sid}.lock"


def update(account, found):
    """Read the summaries again, and the logs that changed."""
    gone = set(account.sources())
    for part, time, _ in sessions(account.config, found, account.root):
        key = account.key(part["id"])
        known = key in gone
        log, saved = _files(account.config, key)
        mark = found.marks.get(log)
        if mark and mark == account.marks.get(log) and known:
            old = account.part(key)
            part.update(turns=old["turns"], skip=old["skip"])
        elif mark:
            try:
                _read_log(part, log)
            except OSError:
                found.fail(log)
        if known and (found.failed(log) or found.failed(saved)):
            gone.discard(key)
        elif mark or saved in found.marks:
            gone.discard(key)
            account.store(key, key, time, part)
    for key in gone:
        account.drop(key)


def stale(account, found):
    """The sessions that can be older than their files."""
    return {key for key in account.sources() if any(map(found.failed, _files(account.config, key)))}


def _files(config, key):
    sid = key.partition(":")[2]
    return log_path(config, sid), database_path(config, sid)


def warning(profile, path):
    return "Some agy history is unavailable."


def sessions(config, files, root):
    """Each session that the user started: its part without turns, its time, and whether the tool is done with it."""
    path = f"{config}/{STATE}/{SUMMARIES}"
    if any(source.startswith(path) for source in files.unread):
        raise PermissionError("Unreadable summaries")
    if path not in files.marks:
        return
    # SQLite would create the two side files, so read them only if Antigravity has both.
    options = "mode=ro&immutable=1"
    if path + "-wal" in files.marks:
        if path + "-shm" not in files.marks:
            raise OSError("Incomplete summaries")
        options = "mode=ro"
    with open_file(path):
        try:
            with closing(sqlite3.connect(sqlite_uri(path, options), uri=True, timeout=0.1)) as db:
                db.execute("PRAGMA trusted_schema=OFF")
                rows = db.execute(f"""
                    SELECT conversation_id, workspace_uris, title, preview,
                           {MILLISECONDS.format("last_modified_time")},
                           status='CASCADE_RUN_STATUS_IDLE' AND not_fully_idle=0 AND killed=0
                    FROM conversation_summaries GROUP BY conversation_id
                    HAVING count(*)=1 AND nesting_depth=0 AND parent_conversation_id=''
                       AND typeof(step_count)='integer' AND step_count>0""").fetchall()
        except sqlite3.Error as error:
            raise OSError("Unreadable summaries") from error
    # Without a lock, SQLite can have read half of a write.
    if options != "mode=ro" and mark(path) != files.marks[path]:
        raise OSError("The summaries changed")
    for sid, folders, title, preview, time, idle in rows:
        if isinstance(sid, str) and UUID.fullmatch(sid):
            name = next((text for text in (title, preview)
                         if isinstance(text, str) and text.strip() and not is_injected(text)), "")
            yield new_part(sid, _workspace(folders, root + "/setup/agy"), name), time or 0, bool(idle)


def _workspace(folders, setup):
    try:
        uris = json.loads(folders)
    except (ValueError, TypeError):
        return ""
    if not isinstance(uris, list) or not all(isinstance(uri, str) for uri in uris):
        return ""
    paths = [decoded_folder(uri[len("file://"):]) if uri.startswith("file:///") and not re.search("[?#]", uri) else ""
             for uri in uris]
    if len(paths) > 1:
        # A session of Workbench also has the folder of its rules and skills open.
        paths = [path for path in paths if path != setup]
    return paths[0] if len(paths) == 1 else ""


def _read_log(part, path):
    asked = False
    with open_file(path) as log:
        for line in log:
            record = row(line)
            if record.get("status") != "DONE":
                continue
            text = field(record, "content")
            source = record.get("type"), record.get("source")
            if source == ("USER_INPUT", "USER_EXPLICIT"):
                text = _request(text)
                # The brief of a worker can come after rules that are no prompt.
                if not asked and is_worker(text.strip()):
                    part.update(skip=True, turns=[])
                    return
                asked = True
                push(part, "user", text)
            elif source == ("PLANNER_RESPONSE", "MODEL"):
                push(part, "assistant", text)


def _request(text):
    body = text.lstrip()
    if not body.startswith("<USER_REQUEST>"):
        return text
    body, end, _ = body[len("<USER_REQUEST>"):].partition("</USER_REQUEST>")
    return without_frame(body) if end else ""
