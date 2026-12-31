"""Print recent Codex threads as id, cwd, updatedAt and title in tab-separated rows.

The picker and its limits reader use the same app-server handshake and request IDs.
"""

import fcntl
import json
import os
import re
import signal
import stat
import struct
import subprocess as sp
import sys
import unicodedata
from pathlib import Path

LIMIT = 30
# The first task line that herd.py gives a worker. A handoff has no report.
WORKER_TASK = re.compile(
    r"Brief: .+?\. Report: .+?\. Coordinator: t[a-z0-9]+\. Mode: (?:quiet|send)\."
)
ROLLOUT_HEAD = 1 << 20


class DeadlineReached(Exception):
    pass


class AppServer:
    """One request at a time. The caller owns the process and the deadline."""

    def __init__(self, process):
        self.process = process
        self.request_id = 0
        client = {"name": "workbench", "title": "workbench picker", "version": "1"}
        self.request("initialize", {"clientInfo": client})
        self._send({"method": "initialized", "params": {}})

    def _send(self, message):
        self.process.stdin.write(json.dumps(message).encode() + b"\n")
        self.process.stdin.flush()

    def request(self, method, params):
        self.request_id += 1
        self._send({"id": self.request_id, "method": method, "params": params})
        for line in self.process.stdout:
            message = json.loads(line)
            if not isinstance(message, dict) or message.get("id") != self.request_id or "method" in message:
                continue
            result = message.get("result")
            if isinstance(result, dict):
                return result
            break
        raise ValueError(f"no response for {method}")


def record(thread, checkouts, roots):
    if not isinstance(thread, dict) or thread.get("ephemeral") is True:
        return None
    thread_id, cwd, stamp = (thread.get(key) for key in ("id", "cwd", "updatedAt"))
    # Codex also accepts session names, but a picker row must target a thread ID.
    if not isinstance(thread_id, str) or not re.fullmatch(
        r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", thread_id
    ):
        return None
    if not isinstance(cwd, str) or any(
        unicodedata.category(char) in ("Cc", "Cs", "Zl", "Zp") for char in cwd
    ):
        return None
    if type(stamp) is not int or not 0 <= stamp < 1 << 63:
        return None
    path = Path(cwd)
    if not path.is_absolute() or ".." in path.parts:
        return None
    root = (
        path
        if path in roots
        else next((p for p in path.parents if p in checkouts), None)
    )
    # An indexed subdirectory may now redirect to a different checkout.
    try:
        if root is None or root.is_symlink() or not path.is_dir():
            return None
        if path != root and not path.resolve(strict=True).is_relative_to(
            root.resolve(strict=True)
        ):
            return None
    except (OSError, RuntimeError):
        return None
    # The index can outlive the rollout file. Some servers omit its path.
    rollout = thread.get("path")
    if rollout is not None and (
        not isinstance(rollout, str)
        or not os.path.isabs(rollout)
        or not os.path.isfile(rollout)
    ):
        return None
    for key in ("name", "preview"):
        title = thread.get(key)
        if isinstance(title, str):
            title = "".join(
                char if char.isprintable() else " " for char in title
            ).strip()
            if title:
                return stamp, thread_id, cwd, title[:100]
    return stamp, thread_id, cwd, "Codex session"


def user_text(line):
    """Read both generations of the Codex user message event."""
    if b"user_message" not in line and b"UserMessage" not in line:
        return None
    try:
        event = json.loads(line)
        payload = event["payload"]
        if event["type"] != "event_msg":
            return None
        if payload["type"] == "user_message":
            return str(payload["message"])
        item = payload["item"]
        if payload["type"] == "item_completed" and item["type"] == "UserMessage":
            return "".join(str(part.get("text", "")) for part in item["content"])
    except (ValueError, LookupError, TypeError, AttributeError, RecursionError):
        return None
    return None


def is_worker(thread, home):
    # The preview can stop before the task line. Only read the beginning
    # of a regular, unshared rollout inside this account's sessions folder.
    preview = thread.get("preview")
    if isinstance(preview, str) and WORKER_TASK.search(preview):
        return True
    if not thread.get("path"):
        return False
    path = Path(thread["path"])
    try:
        if not path.is_relative_to(home / "sessions") or path.resolve() != path:
            return False
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        with os.fdopen(fd, "rb") as file:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
                return False
            while line := file.readline(ROLLOUT_HEAD - file.tell()):
                text = user_text(line)
                if text is not None:
                    return WORKER_TASK.search(text) is not None
    except (OSError, RuntimeError):
        return False
    return False


def has_writer(lock):
    try:
        fd = os.open(lock, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    except OSError:
        return False
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            return False
        if sys.platform == "linux":
            # Linux F_GETLK cannot see flock. Never take a lock to probe it.
            key = f"{os.major(info.st_dev):02x}:{os.minor(info.st_dev):02x}:{info.st_ino}"
            with open("/proc/locks", encoding="ascii") as locks:
                return any(len(row) >= 6 and row[3] == "WRITE" and row[5] == key
                           for row in map(str.split, locks))
        # Darwin F_GETLK reports a conflicting flock. Its fields are start,
        # length, PID, type and whence.
        flock = struct.Struct("@qqihh")
        query = flock.pack(0, 0, 0, fcntl.F_RDLCK, os.SEEK_SET)
        result = fcntl.fcntl(fd, fcntl.F_GETLK, query)
        return flock.unpack(result)[3] == fcntl.F_WRLCK
    except OSError:
        return sys.platform == "linux"  # A restricted procfs cannot prove the thread is idle.
    finally:
        os.close(fd)


def thread_pages(server):
    filters = {
        "sourceKinds": [],  # The server's interactive sources include local desktop threads.
        "archived": False,
        "currentAccountOnly": True,
        "modelProviders": [],
        "sortKey": "updated_at",
        "sortDirection": "desc",
        # A larger page can exhaust the deadline before any rows arrive.
        "limit": LIMIT,
    }
    # Scan logs only if the index is unavailable or runs out of usable threads.
    for options in ({"useStateDbOnly": True}, {}):
        params = filters | options
        cursors = set()
        while True:
            try:
                page = server.request("thread/list", params)
            except ValueError:
                break
            data = page.get("data")
            if not isinstance(data, list):
                break
            yield data
            cursor = page.get("nextCursor")
            if not isinstance(cursor, str) or not cursor or cursor in cursors:
                break
            cursors.add(cursor)
            params["cursor"] = cursor


def recent_threads(folders, exact):
    given = {Path(folder) for folder in folders}
    # Exact keeps only the threads of the folders themselves, so that those of a
    # parent or a subfolder do not count toward the limit.
    roots = given if exact else given | {path.parent for path in given}
    checkouts = set() if exact else given
    codex_home = Path(os.environ.get("CODEX_HOME", ""))
    if not codex_home.is_absolute():
        return []
    locks = codex_home / "thread-writer-locks"
    # An exact batch has the same budget as a separate listing of each folder.
    # A checkout picker has one budget across all its folders, as before.
    groups = {Path(folder): [] for folder in folders} if exact else {None: []}
    seen = set()
    with sp.Popen(
        ["codex", "app-server"], stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.DEVNULL
    ) as server:
        try:
            # Bound the whole exchange, including partial reads and blocked writes.
            signal.setitimer(signal.ITIMER_REAL, 2)
            for page in thread_pages(AppServer(server)):
                for thread in page:
                    row = record(thread, checkouts, roots)
                    if (
                        row is not None
                        and row[1] not in seen
                        and not has_writer(locks / f"{row[1]}.lock")
                    ):
                        seen.add(row[1])
                        groups[Path(row[2]) if exact else None].append((*row, thread))
                if exact:
                    # Stop checking rollouts and locks for folders filled on earlier pages.
                    roots = {root for root in roots if len(groups[root]) < LIMIT}
                    if not roots:
                        break
                elif len(groups[None]) >= LIMIT:
                    break
        except (DeadlineReached, OSError, ValueError):
            # A failed later page still leaves usable threads from earlier pages.
            pass
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
            server.kill()
            # A request that the server never read stays in the buffer, and the
            # close at the end of the with block would raise on it and lose the rows.
            try:
                server.stdin.close()
            except OSError:
                pass
    # Read only the visible rollouts, after the app-server deadline.
    return [
        (*row, f"worker: {title}" if is_worker(thread, codex_home) else title)
        for rows in groups.values()
        for *row, title, thread in sorted(rows, key=lambda row: row[0], reverse=True)[:LIMIT]
    ]


def interrupted(signum, _frame):
    if signum == signal.SIGALRM:
        raise DeadlineReached
    raise KeyboardInterrupt


def main(args):
    exact = args[:1] == ["--exact"]
    folders = args[1:] if exact else args
    if not folders:
        return
    signal.signal(signal.SIGALRM, interrupted)
    signal.signal(signal.SIGTERM, interrupted)
    try:
        for stamp, thread_id, cwd, title in recent_threads(folders, exact):
            sys.stdout.buffer.write(f"{thread_id}\t{cwd}\t{stamp}\t{title}\n".encode())
    except (KeyboardInterrupt, OSError, ValueError):
        pass


if __name__ == "__main__":
    main(sys.argv[1:])
