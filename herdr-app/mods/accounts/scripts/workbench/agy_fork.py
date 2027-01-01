"""A copy of an Antigravity session. The tool has no option for it, but its protocol server has a method."""

import json
import os
import subprocess
from contextlib import suppress
from threading import Timer

from .environment import environment
from .records import UUID
from .tools import find

SECONDS = 60


def copy_session(account, key):
    """The ID of the copy. The server reads the original and calls no model."""
    print("Antigravity copies the session…", flush=True)
    env = environment(account)
    try:
        with subprocess.Popen([find("agy", env.get("PATH", "")), "acp"], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, encoding="utf-8", errors="replace") as server:
            copy = fork(server, key)
    except BrokenPipeError:
        copy = None
    # Never the original, and never an option.
    if not isinstance(copy, str) or not UUID.fullmatch(copy) or copy == key:
        raise ValueError("Antigravity did not fork the session")
    return copy


def fork(server, key):
    limit = Timer(SECONDS, server.kill)
    limit.start()
    try:
        ask(server, 0, "initialize", {"protocolVersion": 1, "clientCapabilities": {}})
        answer = ask(server, 1, "session/fork", {"sessionId": key, "cwd": os.getcwd(), "mcpServers": []})
        server.stdin.close()
        with suppress(subprocess.TimeoutExpired):
            server.wait(5)  # to save the copy
        return answer.get("sessionId")
    finally:
        limit.cancel()
        server.kill()


def ask(server, number, method, params):
    server.stdin.write(json.dumps({"jsonrpc": "2.0", "id": number, "method": method, "params": params}) + "\n")
    server.stdin.flush()
    for line in server.stdout:
        try:
            reply = json.loads(line)
        except ValueError:
            continue  # a notice
        if isinstance(reply, dict) and reply.get("id") == number and "method" not in reply:
            if isinstance(reply.get("result"), dict):
                return reply["result"]
            error = reply.get("error")
            reason = " ".join(str(error.get("message") or "").split()) if isinstance(error, dict) else ""
            raise ValueError(f"Antigravity: {reason or 'no answer'}")
    raise ValueError("Antigravity did not answer, or took too long to fork the session")
