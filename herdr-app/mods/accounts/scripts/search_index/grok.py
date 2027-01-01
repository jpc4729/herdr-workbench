"""The sessions of Grok: the metadata of each, and the prompts in the log of its project."""

import hashlib
import json
import os
import sqlite3
from contextlib import closing

from .fields import MILLISECONDS, decoded_folder, field, is_folder, is_text, mapping, number, row
from .files import Inventory, open_child, open_file, open_folder
from .messages import UUID, is_injected, new_part, push

PROMPTS = "prompt_history.jsonl"
HOST = "agent-host/sessions"
DATABASE = ("session.sqlite", "session.sqlite-wal", "session.sqlite-shm", "session.sqlite-journal")


def inventory(_, config):
    files = Inventory()
    with open_folder(config) as folder:
        for project, base in _folders(files, folder, config, "sessions", PROMPTS):
            files.file(project, base, PROMPTS)
        with open_child(folder, "agent-host") as host:
            if host is not None:
                for session, base in _folders(files, host, config + "/agent-host", "sessions", "meta.json"):
                    for name in ("meta.json", *DATABASE):
                        files.file(session, base, name)
    return files


def _folders(files, parent, base, name, wanted):
    base = f"{base}/{name}"
    with open_child(parent, name) as folder:
        for inner in os.listdir(folder) if folder is not None else ():
            try:
                with open_child(folder, inner) as opened:
                    if opened is not None and is_text(inner):
                        yield opened, f"{base}/{inner}"
            except OSError:
                files.unread.add(f"{base}/{inner}/{wanted}")


def session_folder(config, sid):
    return f"{config}/{HOST}/{sid}"


def program():
    """The `grok` on the PATH, which session.py starts too."""
    for folder in os.environ.get("PATH", "").split(os.pathsep):
        path = os.path.join(folder, "grok")
        if os.path.isabs(path) and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def update(account, found):
    """Read all metadata and prompts again, and say which replies are of an older state."""
    gone = set(account.sources())
    # Reading them can fail too, so ask for the projects that failed only after it.
    read = list(_sessions(account.config, found))
    unread = _unread_projects(found)
    for part, time, logged_only in read:
        key = account.key(part["id"])
        known = key in gone
        gone.discard(key)
        folder = session_folder(account.config, part["id"])
        if known and part["cwd"] in unread or any(found.failed(f"{folder}/{name}") for name in DATABASE):
            continue
        account.store(key, key, time, part)
        if logged_only:
            account.db.execute("DELETE FROM exports WHERE key=?", (key,))
        else:
            account.db.execute("INSERT INTO exports(key, wanted) VALUES(?,?) "
                               "ON CONFLICT(key) DO UPDATE SET wanted=excluded.wanted",
                               (key, _export_state(account.config, found, part)))
    for key in gone:
        folder = session_folder(account.config, key.partition(":")[2])
        if account.part(key)["cwd"] not in unread and not found.failed(folder + "/meta.json"):
            account.drop(key)


def stale(account, found):
    """The sessions that can be older than their files, or that wait for their replies."""
    projects = _unread_projects(found)
    keys = set()
    for key, sid, cwd, waits in account.db.execute(
        "SELECT key, id, cwd, exports.key IS NOT NULL AND (? OR wanted IS NOT done) FROM sessions "
        "LEFT JOIN exports USING(key) WHERE profile=?", (not program(), account.profile)
    ):
        folder = session_folder(account.config, sid)
        if waits or cwd in projects or any(found.failed(f"{folder}/{name}") for name in ("meta.json", *DATABASE)):
            keys.add(key)
    return keys


def warning(profile, path):
    if path.endswith("/"):
        return "Some Grok history is unavailable."
    return f"Some Grok {'prompts' if path.endswith(PROMPTS) else 'sessions'} are unavailable."


def _unread_projects(files):
    """The folders whose prompts could not be read. Their sessions are only known from before."""
    return {decoded_folder(path.split("/")[-2]) for path in files.unread if path.endswith("/" + PROMPTS)} - {""}


def _sessions(config, files):
    """The part of each session with its logged prompts, its time, and whether only the log of its project has it."""
    prompts = _prompts(files)
    for path in list(files.marks):
        if not path.endswith("/meta.json"):
            continue
        sid = path.split("/")[-2]
        logged, _ = prompts.pop(sid, (new_part(sid), 0))
        if logged["skip"] or not UUID.fullmatch(sid):
            continue
        try:
            meta = metadata(config, sid)
        except OSError:
            files.fail(path)
            continue
        if meta:
            part = new_part(sid, meta["cwd"], meta["name"])
            if logged["cwd"] == part["cwd"]:
                part["turns"] = logged["turns"]
            yield part, meta["time"], False
    for part, time in prompts.values():
        yield part, time, True


def metadata(config, sid):
    with open_file(session_folder(config, sid) + "/meta.json") as file:
        try:
            data = mapping(json.load(file))
        except (ValueError, RecursionError) as error:
            raise OSError("Unreadable metadata") from error
    if (data.get("sessionId") != sid or data.get("parentSessionId") is not None
            or field(data, "origin") not in ("", "host-native")):
        return None
    folders = data.get("workspacePaths")
    cwd = folders[0] if isinstance(folders, list) and len(folders) == 1 and is_folder(folders[0]) else ""
    return {"cwd": cwd, "name": field(data, "title"), "archived": data.get("isArchived") is not False,
            "time": number(data.get("updatedAtMs"), 0, least=-1 << 63)}


def _prompts(files):
    found = {}
    with closing(sqlite3.connect(":memory:")) as dates:
        for path in list(files.marks):
            cwd = decoded_folder(path.split("/")[-2]) if path.endswith("/" + PROMPTS) else ""
            if cwd:
                try:
                    found.update(_read_prompts(path, cwd, dates))
                except OSError:
                    files.fail(path)
    return found


def _read_prompts(path, cwd, dates):
    found = {}
    with open_file(path) as log:
        for line in log:
            record = row(line)
            sid, text = field(record, "session_id"), field(record, "prompt")
            if not UUID.fullmatch(sid) or record.get("is_bash") is not False or not text.strip() or is_injected(text):
                continue
            part, latest = found.get(sid) or (new_part(sid, cwd), 0)
            push(part, "user", text)
            time, = dates.execute(f"SELECT {MILLISECONDS.format('?')}", (field(record, "timestamp"),)).fetchone()
            found[sid] = part, max(latest, time or 0)
    return found


def _export_state(config, files, part):
    """A digest of all that an export depends on. Grok can write a reply and not touch the metadata."""
    folder = session_folder(config, part["id"])
    marks = [files.marks.get(f"{folder}/{name}") for name in ("meta.json", *DATABASE[:2])]
    prompts = [text for _, text, *_ in part["turns"]]
    return hashlib.sha256(json.dumps([marks, prompts]).encode()).digest()
