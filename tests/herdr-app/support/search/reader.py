"""Offline candidate. Run with python3 -I -S -B and a private test WORKBENCH_ROOT.

The profiles file is the fixture equivalent of --recovery-accounts. No deployed
index, launcher, account discovery or provider process participates in a trial.
"""

import posix
import stat
import sys

REQUEST_LIMIT = 1024 * 1024
PAGE_BYTES = 64 * 1024
UNAVAILABLE = "Session history is unavailable. Check the private cache and try again."
CHANGED = "The matching message changed. Search again."


def private(info, directory=False):
    if info.st_uid != posix.geteuid() or info.st_mode & 0o077:
        raise PermissionError
    if directory:
        if not stat.S_ISDIR(info.st_mode):
            raise PermissionError
    elif not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
        raise PermissionError


def directory(path):
    try:
        posix.mkdir(path, 0o700)
    except FileExistsError:
        pass
    private(posix.lstat(path), True)


def bytecode(cache):
    # The Apple interpreter otherwise compiles its standard library anew on
    # every keystroke. Check the entire tree before allowing Python to load it.
    base = cache + "/bytecode"
    directory(base)
    pending = [base]
    count = size = 0
    while pending:
        with posix.scandir(pending.pop()) as entries:
            for entry in entries:
                try:
                    info = entry.stat(follow_symlinks=False)
                except FileNotFoundError:
                    # Another isolated reader published a temporary .pyc.
                    continue
                folder = stat.S_ISDIR(info.st_mode)
                private(info, folder)
                if folder:
                    pending.append(entry.path)
                else:
                    size += info.st_size
                count += 1
                if count > 256 or size > 4 * 1024 * 1024:
                    raise PermissionError
    sys.pycache_prefix = base
    sys.dont_write_bytecode = False


def private_text(path, maximum):
    import os

    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as stream:
        private(os.fstat(fd))
        raw = stream.read(maximum + 1)
        if len(raw) > maximum:
            raise ValueError("oversize file")
        return raw.decode()


def profiles(root):
    import os
    import re

    accounts = {}
    for line in private_text(root + "/profiles", REQUEST_LIMIT).splitlines():
        profile, config = line.split("\t")
        if not re.fullmatch(r"(codex|claude|agy|grok)-[a-z0-9_-]+", profile) or profile in accounts:
            raise ValueError("invalid profile")
        if not os.path.isabs(config) or os.path.realpath(config) != config:
            raise PermissionError
        private(posix.lstat(config), True)
        accounts[profile] = config
    return accounts


def connect(cache, refresh):
    import sqlite3

    path = cache + "/trial.sqlite3"
    sidecars = False
    for suffix in ("-wal", "-shm", "-journal", ""):
        try:
            private(posix.lstat(path + suffix))
            if suffix:
                sidecars = True
        except FileNotFoundError:
            if not suffix and not refresh:
                return sqlite3.connect(":memory:")
    uri = "file:" + path.replace("%", "%25").replace("?", "%3f").replace("#", "%23")
    mode = "?mode=rwc" if refresh else "?mode=ro"
    if not refresh and not sidecars:
        # A checkpointed v1 fixture never has a writer. Apple's SQLite cannot
        # open that bare WAL copy read-only without creating missing sidecars.
        # A v2 database may be refreshing, so never bypass its locking.
        fd = posix.open(path, posix.O_RDONLY | posix.O_NOFOLLOW | posix.O_NONBLOCK)
        try:
            private(posix.fstat(fd))
            if posix.pread(fd, 4, 60) == b"\0\0\0\1":  # SQLite user_version
                mode += "&immutable=1"
        finally:
            posix.close(fd)
    db = sqlite3.connect(uri + mode, uri=True, timeout=180 if refresh else 0.1)
    try:
        db.executescript("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA mmap_size=268435456")
        return db
    except Exception:
        db.close()
        raise


def cached_search(db, request, live, cache):
    import os

    from query import search
    from tokens import RECORD_SIZE, SLOTS

    path = cache + "/tokens.bin"
    try:
        private(os.lstat(path))
    except FileNotFoundError:
        pass
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, "r+b", buffering=0) as stream:
        info = os.fstat(fd)
        private(info)
        if info.st_size > SLOTS * RECORD_SIZE:
            raise ValueError("oversize token cache")
        return search(db, request, live, stream.fileno())


def live_panes(root, request, accounts, verify=False):
    panes = request.get("live")
    if not isinstance(panes, list) or not panes:
        return []
    from targets import identify

    return identify(root, accounts, panes, verify)


def active_profiles(root):
    from query import removed

    return {name: path for name, path in profiles(root).items() if not removed(root, name)}


def run(root, cache, request):
    op = request["op"]
    if op not in ("refresh", "query", "read", "identify", "validate"):
        raise ValueError("unsupported operation")
    if op in ("refresh", "validate"):
        return indexed(root, cache, request, profiles(root))

    accounts = active_profiles(root)
    if op == "identify":
        result = {"live": live_panes(root, request, accounts, verify=True)}
    else:
        result = indexed(root, cache, request, accounts)
    # An account can be removed or reassigned while a read holds an older snapshot.
    if active_profiles(root) != accounts:
        raise PermissionError
    return result


def indexed(root, cache, request, accounts):
    op = request["op"]
    db = connect(cache, op == "refresh")
    try:
        if op != "refresh":
            db.execute("BEGIN")
        version, = db.execute("PRAGMA user_version").fetchone()
        empty = not db.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone()
        if op == "refresh":
            if version != 2 and not (version == 0 and empty):
                raise ValueError("refusing to refresh another index")
            from index import refresh

            return refresh(db, accounts, root)

        if op == "validate":
            from query import removed
            from targets import UNSAFE, validate

            # A fixture copy of the old database is history only. Never even
            # stat a directory or log path stored inside it.
            if version != 2:
                return {"error": UNSAFE}
            result = validate(db, root, accounts, request.get("key"))
            if "argv" in result and (profiles(root) != accounts or removed(root, result["row"]["profile"])):
                return {"error": UNSAFE}
            return result

        if empty and version == 0:
            db.execute("CREATE TEMP TABLE sessions(key,tool,profile,id,cwd,name,time)")
            db.execute("CREATE TEMP TABLE messages(key,at,role,text)")
            db.execute("CREATE VIRTUAL TABLE temp.docs USING fts5(text)")
        elif version not in (1, 2):
            raise ValueError("unknown index")
        if version == 2:
            profiles_in_use = db.execute(
                "SELECT DISTINCT s.profile,p.root,p.hidden FROM sessions s LEFT JOIN profiles p USING(profile)"
            )
            if any(hidden or name not in accounts or path != accounts[name] for name, path, hidden in profiles_in_use):
                raise PermissionError
        elif any(name not in accounts for name, in db.execute("SELECT DISTINCT profile FROM sessions")):
            raise PermissionError
        if op == "query":
            return cached_search(db, request, live_panes(root, request, accounts), cache)
        return read(db, request)
    finally:
        db.close()


def read(db, request):
    from query import field, unsigned
    from tokens import anchor

    key = field(request, "key")
    cursor = request.get("cursor")
    if ("sessionRevision" in request or request.get("turn") is not None
            or request.get("single") is True or request.get("copy") is True
            or isinstance(cursor, dict) and cursor.get("binding") is not None):
        return verified_read(db, request, key)
    if key.startswith("live:"):
        return {"messages": [], "more": False, "offset": 0}
    if isinstance(request.get("anchor"), str):
        at = unsigned(request.get("at"), 0)
        role, text = db.execute("SELECT role,text FROM messages WHERE key=? AND at=?", (key, at)).fetchone()
        if anchor(role, text) != request["anchor"]:
            return {"error": CHANGED}
    if not db.execute("SELECT 1 FROM sessions WHERE key=?", (key,)).fetchone():
        raise ValueError("missing session")
    return read_page(db, request, key, cursor if isinstance(cursor, dict) else {})


def valid_target(db, request, key, revision):
    from query import field, unsigned
    from tokens import anchor

    role = field(request, "role")
    if role in ("", "name"):
        return request.get("turn") is None and request.get("anchor") is None
    at = unsigned(request.get("at"))
    if at is None or (request.get("prompts") is True and role != "user"):
        return False
    pair = db.execute(
        "SELECT role,text FROM messages JOIN insight_turns USING(key,at) JOIN insight_sessions USING(key) "
        "WHERE key=? AND revision=? AND at=? AND turn=? AND role=?",
        (key, revision, at, field(request, "turn"), role)
    ).fetchone()
    return pair and anchor(*pair) == request.get("anchor")


def verified_read(db, request, key):
    from query import current_insights, field, offset, unsigned
    from tokens import binding

    revision = field(request, "sessionRevision")
    if not revision or key.startswith("live:") or not current_insights(db):
        return {"error": "Refresh saved sessions before opening Prompt Insights."}
    session = db.execute(
        "SELECT messages,prompts,stale,ordered FROM insight_sessions JOIN sessions USING(key) "
        "WHERE key=? AND revision=?",
        (key, revision)
    ).fetchone()
    if not session:
        return {"error": "The saved session changed. Open it again."}
    messages, prompts, stale, ordered = session
    single = request.get("single") is True
    if not single and not valid_target(db, request, key, revision):
        return {"error": CHANGED}
    cursor = request.get("cursor")
    count = prompts if request.get("prompts") is True else messages
    at = unsigned(request.get("at"))
    position = offset(request)
    if (
        request.get("copy") is True and (not single or request.get("role") != "user")
        or cursor is not None and (not isinstance(cursor, dict) or cursor.get("binding") != binding(request, cursor))
        or request.get("offset") is not None and (single or position is None or position >= max(1, count))
        or request.get("at") is not None and (at is None or at >= max(1, messages))
        or request.get("byte") is not None and unsigned(request["byte"]) is None
        or request.get("single") is not None and type(request["single"]) is not bool
    ):
        return {"error": "Invalid message position. Open the session again."}
    page = read_page(db, request, key, cursor or {})
    if single and any(request.get(name) != page["messages"][0][name] for name in ("at", "role", "turn", "anchor")):
        return {"error": CHANGED}
    for name in ("prev", "next"):
        if page.get(name):
            page[name]["binding"] = binding(request, page[name])
    page.update(key=key, sessionRevision=revision, messageCount=messages, promptCount=prompts,
                stale=bool(stale), ordered=bool(ordered))
    return page


def fragment(raw, byte, reverse, size):
    if byte >= len(raw):
        raise ValueError("invalid byte offset")
    if reverse:
        end = byte or len(raw)
        start = max(0, end - size)
    else:
        start = byte
        end = min(len(raw), byte + size)
    while start < len(raw) and raw[start] & 0xc0 == 0x80:
        start += 1
    while end < len(raw) and raw[end] & 0xc0 == 0x80:
        end -= 1
    return start, end


def read_page(db, request, key, cursor):
    from query import limit, offset, unsigned
    from tokens import anchor

    verified = isinstance(request.get("sessionRevision"), str)
    single = request.get("single") is True
    prompts = request.get("prompts") is True
    maximum = 1 if single else limit(request)
    at = unsigned(request.get("at"), 0)
    reverse = cursor.get("reverse") is True
    requested = offset(cursor)
    if requested is None:
        requested = offset(request)
    target = requested if requested is not None else at
    if requested is None and prompts:
        target, = db.execute(
            "SELECT count(*) FROM messages WHERE key=? AND role='user' AND at<?", (key, at)
        ).fetchone()
    if reverse:
        start = max(0, target - maximum + 1)
    else:
        start = target if requested is not None else max(0, target - maximum // 2)

    # Select by ordinal first, then load only the bodies that fit on this page.
    sizes = db.execute(
        "SELECT at,length(CAST(text AS BLOB)) FROM messages WHERE key=:key AND role='user' "
        "ORDER BY at LIMIT :size OFFSET :start" if prompts else
        "SELECT at,length(CAST(text AS BLOB)) FROM messages WHERE key=:key AND at>=:start ORDER BY at LIMIT :size",
        {"key": key, "start": start, "size": maximum + 1}
    ).fetchall()
    if not sizes:
        if single:
            raise ValueError("missing turn")
        prev = {"offset": start - 1, "byte": 0, "reverse": True} if start else None
        return {"messages": [], "offset": start, "more": False, "prev": prev}

    first = last = min(target - start, len(sizes) - 1)
    size = sizes[first][1]
    page_bytes = PAGE_BYTES
    if request.get("copy") is True:
        if size > 8 * 1024 * 1024:
            raise ValueError("oversize message")
        page_bytes = 1024 * 1024
    while first and size + sizes[first - 1][1] <= page_bytes:
        first -= 1
        size += sizes[first][1]
    while not reverse and last + 1 < min(maximum, len(sizes)) and size + sizes[last + 1][1] <= page_bytes:
        last += 1
        size += sizes[last][1]

    position = start + first
    prev = {"offset": position - 1, "byte": 0, "reverse": True} if not single and position else None
    following = None
    if not single and last + 1 < len(sizes):
        following = {"offset": start + last + 1, "byte": 0, "reverse": False}
    select = ("SELECT at,role,text,turn,origin FROM messages LEFT JOIN insight_turns USING(key,at)"
              if verified else "SELECT at,role,text FROM messages")
    rows = db.execute(
        select + " WHERE key=? AND at BETWEEN ? AND ? AND (?=0 OR role='user') ORDER BY at",
        (key, sizes[first][0], sizes[last][0], prompts)
    )
    messages = []
    for index, role, text, *metadata in rows:
        if single and index != at:
            raise ValueError("unexpected turn")
        raw = text.encode()
        left, right = 0, len(raw)
        if right > page_bytes:
            byte = unsigned(cursor.get("byte"), 0)
            if requested is None and index == at:
                byte = max(0, unsigned(request.get("byte"), 0) - 128)
            left, right = fragment(raw, byte, reverse, page_bytes)
            if left:
                prev = {"offset": position, "byte": left, "reverse": True}
            if right < len(raw):
                following = {"offset": position, "byte": right, "reverse": False}
        message = {"at": index, "role": role, "text": raw[left:right].decode()}
        if verified:
            turn, origin = metadata
            if not isinstance(turn, str):
                raise ValueError("missing turn identity")
            message.update(turn=turn, origin=origin, anchor=anchor(role, text),
                           start=left, end=right, total=len(raw))
        messages.append(message)
    return {"messages": messages, "offset": position, "more": following is not None, "prev": prev, "next": following}


def main():
    # Check each component before loading any cached bytecode. Import os
    # afterwards so the interpreter need not compile it on every invocation.
    posix.umask(0o077)
    root = posix.environ[b"WORKBENCH_ROOT"].decode()
    if not root.startswith("/"):
        raise PermissionError
    parent = ""
    for component in root.split("/")[1:]:
        parent += "/" + component
        if component in ("", ".", "..") or not stat.S_ISDIR(posix.lstat(parent).st_mode):
            raise PermissionError
    info = posix.lstat(root)
    private(info, True)
    if stat.S_IMODE(info.st_mode) != 0o700:
        raise PermissionError
    private(posix.lstat(root + "/profiles"))
    directory(root + "/cache")
    cache = root + "/cache/workbench-search"
    directory(cache)
    bytecode(cache)
    import json
    import os

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

    if len(sys.argv) > 2:
        raise ValueError("invalid arguments")
    raw = sys.argv[1].encode() if len(sys.argv) == 2 else sys.stdin.buffer.read(REQUEST_LIMIT + 1)
    if len(raw) > REQUEST_LIMIT:
        raise ValueError("oversize request")
    request = json.loads(raw.decode())
    result = run(root, cache, request)
    return json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()


if __name__ == "__main__":
    try:
        output = main()
    except Exception:  # noqa: BLE001  Never print private input from a traceback.
        output = ('{"error":"' + UNAVAILABLE + '"}').encode()
    sys.stdout.buffer.write(output)
