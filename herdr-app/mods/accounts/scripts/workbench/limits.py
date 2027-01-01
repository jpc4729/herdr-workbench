"""Ask the tool of an account for its usage and its login, with no model turn. saved_usage.py keeps the answer.

`env` is the environment of the account, which says where its folders are.
"""

import fcntl
import json
import os
import signal
import subprocess as sp
import time
from contextlib import ExitStack, contextmanager

from .records import save
from .replies import LOGIN_READERS, agy_usage, codex_account, codex_limits, grok_login, grok_usage
from .saved_usage import PAUSE, cache_path, open_cache

TIMEOUT = {"codex": 5, "agy": 15, "grok": 15}
# Antigravity can answer with the login of the system, so agy.py checks that one.
LOGIN = {
    "claude": ["claude", "auth", "status", "--json"],
    "codex": ["codex", "login", "status"],
    "grok": ["grok", "whoami", "--format", "json"],
}
USAGE = {"codex": ["codex", "app-server"], "agy": ["agy", "usage", "--json"], "grok": ["grok", "usage", "--json"]}


def timed_out(_signum, _frame):
    raise TimeoutError


@contextmanager
def spawned(command, env, folder, stdin=sp.DEVNULL, stderr=sp.DEVNULL):
    with sp.Popen(command, env=env, cwd=folder, stdin=stdin, stdout=sp.PIPE, stderr=stderr, start_new_session=True) as process:
        try:
            yield process
        finally:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            except PermissionError:
                # On macOS the group can disappear just before the child finishes exiting. Popen handles the child itself.
                process.kill()
            # A request to a child that already exited stays in the buffer. Close it here, so that Popen keeps the result.
            if process.stdin:
                try:
                    process.stdin.close()
                except BrokenPipeError:
                    pass


def login(tool, env, folder=None):
    """What the tool says of the login now."""
    signal.signal(signal.SIGALRM, timed_out)
    try:
        with spawned(LOGIN[tool], env, folder, stderr=sp.STDOUT if tool == "codex" else sp.DEVNULL) as process:
            signal.alarm(5)
            try:
                return LOGIN_READERS[tool](process)
            finally:
                signal.alarm(0)
    except (OSError, ValueError, RecursionError):
        return None


def fetch(tool, env, folder, email):
    """The usage rows and the login. `email` is the login of Antigravity, which the caller checked."""
    # Defer cancellation during spawn until the child belongs to the cleanup block.
    running = cancelled = False

    def interrupt(_signum, _frame):
        nonlocal cancelled
        cancelled = True
        if running:
            raise KeyboardInterrupt

    for sig in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM):
        signal.signal(sig, interrupt)
    with ExitStack() as stack:
        usage = stack.enter_context(spawned(USAGE[tool], env, folder, sp.PIPE if tool == "codex" else sp.DEVNULL))
        if tool == "grok":
            # Both commands run at once, within the time limit of the tool.
            identity = stack.enter_context(spawned(LOGIN[tool], env, folder))
        try:
            running = True
            if cancelled:
                raise KeyboardInterrupt
            signal.alarm(TIMEOUT[tool])
            if tool == "codex":
                from .app_server import AppServer  # Only Codex needs it.

                server = AppServer(usage)
                rows = codex_limits(server.request("account/rateLimits/read", {"excludeResetCreditDetails": True}))
                return rows, last_read(lambda: codex_account(server.request("account/read", {"refreshToken": False})))
            try:
                rows, plan = grok_usage(usage) if tool == "grok" else (agy_usage(usage), {})
            except ValueError:
                # A signed-out CLI can print an error in place of the usage.
                rows, plan = [], {}
            if tool == "agy":
                return rows, email and {"state": "ok", "account": email}
            account = last_read(lambda: grok_login(identity))
            return rows, account and {**plan, **account}
        finally:
            running = False
            signal.alarm(0)


def last_read(read):
    # The account is read last, so that a slow or broken reply keeps the usage.
    try:
        return read()
    except (OSError, ValueError, RecursionError):
        return None


def refresh(tool, env, email=None):
    signal.signal(signal.SIGALRM, timed_out)
    path = cache_path(tool, env)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path.with_suffix(".attempt"), "ab", opener=open_cache) as attempt:
        try:
            fcntl.flock(attempt, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            # Another window asks at this moment. Wait for its answer.
            signal.alarm(TIMEOUT[tool] + 1)
            try:
                fcntl.flock(attempt, fcntl.LOCK_SH)
            finally:
                signal.alarm(0)
            return
        info = os.fstat(attempt.fileno())
        if info.st_size and 0 <= time.time() - info.st_mtime < PAUSE:
            return
        try:
            rows, account = fetch(tool, env, path.parent, email)
        except (OSError, ValueError, RecursionError):
            rows, account = [], None
        # Throttle failed probes too, but let the next window retry a cancelled one.
        attempt.truncate(0)
        attempt.write(b"1")
        if any(row[0] is not None or row[2] is not None for row in rows):
            save(path, json.dumps(rows))
        if account:
            save(path.with_suffix(".account"), json.dumps(account))
