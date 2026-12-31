"""Read local search inputs without following links or starting a provider."""

import json
import os
import re
import sqlite3
import stat
from contextlib import closing, contextmanager

OWNER = os.getuid()
uid = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}").fullmatch
INJECTED = (
    "# AGENTS.md instructions", "<environment_context", "<user_instructions>", "<system-reminder",
    "<system_instruction", "<codex_internal_context", "<task-notification", "<subagent_notification",
    "<local-command-", "<bash-stdout", "<bash-stderr", "<command-name>", "<user_shell_command",
    "<turn_aborted", "<skill>", "<hc ", "<hc>", "[Request interrupted by user",
    "This session is being continued from a previous conversation", "A previous model generated a summary",
    "Another language model started to solve this problem",
)


def inventory(root, tool):
    """Record every source, including changes made without updating a directory's mtime."""
    files = {}
    unread = []
    with directory(root) as config:
        info = os.fstat(config)
        if info.st_uid != OWNER or info.st_mode & 0o077:
            raise PermissionError("Invalid config")
        if tool == "claude":
            walk(files, config, root, "projects", 1, ".jsonl", unread)
        elif tool == "codex":
            for name in ("sessions", "archived_sessions"):
                walk(files, config, root, name, 3, ".jsonl", unread)
            try:
                collect(files, config, root, "session_index.jsonl")
            except OSError:
                unread.append(root + "/session_index.jsonl")
        elif tool == "agy":
            name = "antigravity-cli"
            with child(config, name) as state:
                if state is not None:
                    base = root + "/" + name
                    for suffix in ("", "-wal", "-shm", "-journal"):
                        collect(files, state, base, "conversation_summaries.db" + suffix, strict=True)
                    walk(files, state, base, "conversations", 0, ".db")
                    walk(files, state, base, "brain", 3, "transcript_full.jsonl")
        elif tool == "grok":
            walk(files, config, root, "sessions", 1, "prompt_history.jsonl")
            with child(config, "agent-host") as host:
                if host is not None:
                    walk(files, host, root + "/agent-host", "sessions", 1, "meta.json")
    return files, unread


@contextmanager
def directory(path):
    if not path.startswith("/") or any(p in ("", ".", "..") for p in path.split("/")[1:]):
        raise PermissionError("Invalid path")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open("/", flags)
    try:
        for part in path.split("/")[1:]:
            next_fd = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = next_fd
        yield fd
    finally:
        os.close(fd)


@contextmanager
def child(parent, name):
    try:
        fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    except (FileNotFoundError, NotADirectoryError):
        yield None
        return
    try:
        yield fd
    finally:
        os.close(fd)


def walk(files, parent, root, name, depth, suffix, unread=None):
    base = root + "/" + name
    try:
        with child(parent, name) as fd:
            if fd is None:
                return
            with os.scandir(fd) as children:
                for entry in children:
                    if depth and entry.is_dir(follow_symlinks=False):
                        walk(files, fd, base, entry.name, depth - 1, suffix, unread)
                    elif entry.name.endswith(suffix) and entry.is_file(follow_symlinks=False):
                        path = base + "/" + entry.name
                        try:
                            mark = stamp(entry.stat(follow_symlinks=False))
                        except OSError:
                            if unread is None:
                                raise
                            unread.append(path)
                            continue
                        if mark:
                            files[path] = mark
    except OSError:
        if unread is None:
            raise
        unread.append(base + "/")


def collect(files, fd, base, name, strict=False):
    try:
        mark = stamp(os.stat(name, dir_fd=fd, follow_symlinks=False))
    except FileNotFoundError:
        return
    if mark:
        files[base + "/" + name] = mark
    elif strict:
        raise PermissionError("Invalid database")


def stamp(info):
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        return None
    if info.st_uid != OWNER or not info.st_mode & stat.S_IRUSR:
        raise PermissionError("Unreadable source")
    return [info.st_dev, info.st_ino, info.st_mtime_ns, info.st_ctime_ns, info.st_size]


@contextmanager
def open_file(path, mark):
    parent, name = os.path.split(path)
    with directory(parent) as fd:
        flags = os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW
        with os.fdopen(os.open(name, flags, dir_fd=fd), "rb", buffering=131072) as src:
            if stamp(os.fstat(src.fileno())) != mark:
                raise OSError("Source changed")
            yield src
            if stamp(os.stat(name, dir_fd=fd, follow_symlinks=False)) != mark:
                raise OSError("Source changed")


def blank(sid):
    return {"id": sid, "cwd": "", "name": "", "fallback": "", "skip": False, "turns": [], "names": {}}


def record(part, raw, tool, names):
    # Avoid decoding enormous ignored records. Escapes can spell a type too.
    if not names and len(raw) > 1024 * 1024 and b"\\u" not in raw:
        if tool == "codex" and not any(token in raw for token in (
                b"session_meta", b"message", b"Message", b"thread_name_updated")):
            return
        if tool == "claude" and not any(token in raw for token in (
                b"entrypoint", b"cwd", b"attachment", b"user", b"assistant", b"-title")):
            return
    value = decode(raw)
    if names:
        sid = field(value, "id")
        if uid(sid):
            part["names"][sid] = field(value, "thread_name")
    elif tool == "claude":
        claude(part, value)
    else:
        codex(part, value)


def decode(raw):
    try:
        return obj(json.loads(raw.decode()))
    except (ValueError, RecursionError):
        return {}


def obj(value):
    return value if isinstance(value, dict) else {}


def field(data, key):
    value = data.get(key)
    return value if isinstance(value, str) and not re.search("[\ud800-\udfff]", value) else ""


def worker(text):
    return "Brief: " in text and any(
        line.startswith("Brief: ") and ". Report: " in line and ". Coordinator: t" in line
        and (". Mode: " in line or "<coordinator>" in text) for line in text.splitlines())


def typed(text):
    if not text.lstrip().startswith(("<command-name>", "<command-message>")):
        return text
    name = re.search(r"<command-name>(.*?)</command-name>", text, re.DOTALL)
    args = re.search(r"<command-args>(.*?)</command-args>", text, re.DOTALL)
    return name[1].strip() + " " + args[1].strip() if name and args and args[1].strip() else ""


def content(value, role):
    if isinstance(value, str):
        return typed(value) if role == "user" else value
    texts = []
    if isinstance(value, list):
        for item in value:
            if obj(item).get("type") not in ("text", "Text", "input_text", "output_text"):
                continue
            if not isinstance(item.get("text"), str):
                continue
            text = field(item, "text")
            if role == "user":
                text = typed(text)
                body = text.strip()
                if (body.startswith(INJECTED) or body in ("<image>", "</image>")
                        or body.startswith("<image name=") and body.endswith(">")):
                    continue
            texts.append(text)
    return "\n".join(texts)


def push(part, role, text, rid="", fallback=False, queued=False):
    body = text.strip()
    if not body or role == "user" and body.startswith(INJECTED) or re.search("[\ud800-\udfff]", text):
        return
    turns = part["turns"]
    if role == "user" and worker(body) and not any(t[0] == "user" for t in turns):
        part["skip"] = True
        turns.clear()
    elif not part["skip"]:
        turns.append([role, text, rid, fallback, queued])


def claude(part, row):
    if any(row.get(k) is True for k in ("isSidechain", "isMeta", "isCompactSummary")):
        return
    if field(row, "entrypoint").startswith("sdk"):
        part["skip"] = True
        return
    if not part["cwd"]:
        part["cwd"] = field(row, "cwd")
    role = field(row, "type")
    if role == "custom-title":
        part["name"] = field(row, "customTitle")
    elif role == "ai-title":
        part["fallback"] = field(row, "aiTitle")
    elif role in ("user", "assistant"):
        msg = obj(row.get("message"))
        if msg.get("model") == "<synthetic>" or field(msg, "role") not in ("", role):
            return
        text = content(msg.get("content"), role)
        turns = part["turns"]
        if role == "user" and turns and turns[-1][4] and turns[-1][1] == text:
            turns.pop()
        push(part, role, text, field(row, "uuid"))
    elif role == "attachment":
        a = obj(row.get("attachment"))
        if (a.get("type") == "queued_command" and a.get("commandMode") == "prompt"
                and a.get("isMeta") is not True):
            push(part, "user", content(a.get("prompt"), "user"), field(row, "uuid"), queued=True)


def codex(part, row):
    kind = row.get("type")
    data = obj(row.get("payload"))
    event = field(data, "type")
    if kind == "session_meta" and not part["id"]:
        part["id"] = field(data, "id")
        part["cwd"] = field(data, "cwd")
        part["name"] = field(data, "thread_name")
        source = data.get("source")
        part["skip"] = (isinstance(source, dict) or source in ("subagent", "exec", "review")
                        or data.get("thread_source") == "subagent" or data.get("ephemeral") is True)
    elif kind == "event_msg":
        if event == "item_completed":
            item = obj(data.get("item"))
            role = {"UserMessage": "user", "AgentMessage": "assistant"}.get(field(item, "type"))
            if role:
                push(part, role, content(item.get("content"), role), field(item, "id"))
        elif event in ("user_message", "agent_message"):
            role = "user" if event == "user_message" else "assistant"
            push(part, role, content(data.get("message"), role), field(data, "id"))
        elif event == "thread_name_updated":
            part["name"] = field(data, "thread_name")
    elif kind == "response_item" and event == "message" and data.get("role") in ("user", "assistant"):
        role = data["role"]
        push(part, role, content(data.get("content"), role), field(data, "id"), fallback=True)


def merged(parts):
    # Adjacent mirrors can have different IDs. Across split logs, keep the first copy.
    seen = set()
    for _, _, part in parts:
        turns = part["turns"]
        for i, (role, text, rid, fallback, _) in enumerate(turns):
            if fallback and any(not t[3] and t[0] == role and t[1].strip() == text.strip()
                                for t in turns[max(i - 1, 0):i + 2]):
                continue
            if rid:
                if rid in seen:
                    continue
                seen.add(rid)
            yield role, text


def sessions(tool, root, files):
    return grok(root, files) if tool == "grok" else antigravity(root, files)


def folder(text):
    return (isinstance(text, str) and text.startswith("/") and ".." not in text.split("/")
            and not re.search("[\x00-\x1f\x7f-\x9f\ud800-\udfff]", text))


def location(encoded):
    from urllib.parse import unquote

    try:
        path = unquote(encoded, errors="strict")
    except UnicodeError:
        return ""
    return path if folder(path) and not re.search("%(?![a-fA-F0-9]{2})", encoded) else ""


def workspace(uris):
    try:
        paths = json.loads(uris)
    except (ValueError, TypeError):
        return ""
    if not isinstance(paths, list) or not all(isinstance(v, str) for v in paths):
        return ""
    options = [location(v[7:]) if v.startswith("file:///") and not re.search("[?#]", v) else ""
               for v in paths]
    if len(options) > 1:
        setup = os.environ.get("WORKBENCH_ROOT", "") + "/setup/agy"
        options = [path for path in options if path != setup]
    return options[0] if len(options) == 1 else ""


def antigravity(root, files):
    from urllib.parse import quote

    state = root + "/antigravity-cli"
    path = state + "/conversation_summaries.db"
    if path not in files:
        return
    # Read an idle copy as immutable. SQLite must not create live WAL sidecars.
    mode = "mode=ro&immutable=1"
    if path + "-wal" in files:
        if path + "-shm" not in files:
            raise OSError("Missing agy sidecar")
        mode = "mode=ro"
    with open_file(path, files[path]):
        try:
            with closing(sqlite3.connect("file:" + quote(path) + "?" + mode, uri=True, timeout=0.1)) as db:
                db.executescript("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY")
                rows = db.execute("""
                    SELECT conversation_id, workspace_uris, title, preview,
                           CAST(round(unixepoch(last_modified_time,'subsec')*1000) AS INTEGER)
                    FROM conversation_summaries GROUP BY conversation_id
                    HAVING count(*)=1 AND nesting_depth=0 AND parent_conversation_id=''
                       AND typeof(step_count)='integer' AND step_count>0""").fetchall()
        except sqlite3.Error as exc:
            raise OSError("Unreadable agy summaries") from exc
    for sid, uris, title, preview, timestamp in rows:
        if not isinstance(sid, str) or not uid(sid):
            continue
        log = f"{state}/brain/{sid}/.system_generated/logs/transcript_full.jsonl"
        if log not in files and f"{state}/conversations/{sid}.db" not in files:
            continue
        part = blank(sid)
        part["cwd"] = workspace(uris)
        part["name"] = next((v for v in (title, preview) if isinstance(v, str) and v.strip()
                             and not v.lstrip().startswith(INJECTED)), "")
        if log in files:
            saw_user = False
            with open_file(log, files[log]) as src:
                for raw in src:
                    row = decode(raw)
                    if row.get("status") != "DONE":
                        continue
                    pair = row.get("type"), row.get("source")
                    text = field(row, "content")
                    if pair == ("USER_INPUT", "USER_EXPLICIT"):
                        if text.lstrip().startswith("<USER_REQUEST>"):
                            text, end, _ = text.lstrip()[len("<USER_REQUEST>"):].partition("</USER_REQUEST>")
                            if not end:
                                continue
                            if text.startswith(("\n", "\r\n")):
                                text = re.sub(r"^\r?\n|\r?\n\Z", "", text)
                        # Check the first explicit request before filtering injected instructions.
                        if not saw_user and worker(text.strip()):
                            part["skip"] = True
                            part["turns"].clear()
                            break
                        saw_user = True
                        push(part, "user", text)
                    elif pair == ("PLANNER_RESPONSE", "MODEL"):
                        push(part, "assistant", text)
                    if part["skip"]:
                        break
        yield part, timestamp or 0


def grok(root, files):
    # Offline only. Project prompts are shared between sessions. Never cache raw metadata.
    prompts = {}
    with closing(sqlite3.connect(":memory:")) as dates:
        for path, mark in files.items():
            if not path.endswith("/prompt_history.jsonl"):
                continue
            cwd = location(path.split("/")[-2])
            if not cwd:
                continue
            with open_file(path, mark) as src:
                for raw in src:
                    row = decode(raw)
                    sid, text = field(row, "session_id"), field(row, "prompt")
                    if (not uid(sid) or row.get("is_bash") is not False or not text.strip()
                            or text.lstrip().startswith(INJECTED)):
                        continue
                    stamp = dates.execute("SELECT CAST(round(unixepoch(?,'subsec')*1000) AS INTEGER)",
                                          (field(row, "timestamp"),)).fetchone()[0]
                    if sid not in prompts or prompts[sid][0]["cwd"] != cwd:
                        prompts[sid] = dict(blank(sid), cwd=cwd), 0
                    part, timestamp = prompts[sid]
                    push(part, "user", text)
                    prompts[sid] = part, max(timestamp, stamp or 0)
    for path, mark in files.items():
        if not path.endswith("/meta.json"):
            continue
        sid = path.split("/")[-2]
        if not uid(sid) or path != f"{root}/agent-host/sessions/{sid}/meta.json":
            continue
        with open_file(path, mark) as src:
            try:
                data = obj(json.load(src))
            except (ValueError, RecursionError) as exc:
                raise OSError("Unreadable Grok metadata") from exc
        part, _ = prompts.pop(sid, (blank(sid), 0))
        if (part["skip"] or data.get("sessionId") != sid or data.get("parentSessionId") is not None
                or field(data, "origin") not in ("", "host-native")):
            continue
        folders = data.get("workspacePaths")
        cwd = folders[0] if isinstance(folders, list) and len(folders) == 1 and folder(folders[0]) else ""
        if cwd != part["cwd"]:
            part = blank(sid)
        part["cwd"] = cwd
        part["name"] = field(data, "title")
        timestamp = data.get("updatedAtMs")
        yield part, timestamp if type(timestamp) is int and -(2**63) <= timestamp < 2**63 else 0
    yield from prompts.values()
