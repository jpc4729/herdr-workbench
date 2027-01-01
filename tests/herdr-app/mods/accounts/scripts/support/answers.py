"""A home with accounts in each state, and fake tools that tell their login and usage: python3 answers.py TOOL ARGS."""

import json
import os
import shlex
import shutil
import subprocess
import sys
import time
from pathlib import Path


def claude_state(user="one", used=20, week=30, age=600, left=9000, **login):
    """What Claude Code keeps of a login and its usage. `age` and `left` are in seconds."""
    now = time.time()
    resets = time.strftime("%Y-%m-%dT%H:%M:%S.123456+00:00", time.gmtime(now + left))
    windows = {name: {"utilization": value, "resets_at": resets} for name, value in (("five_hour", used), ("seven_day", week))
               if value is not None}
    return json.dumps({"oauthAccount": {"accountUuid": user, "organizationUuid": "team", "emailAddress": f"{user}@example.org",
                                        "planDisplayName": "Max", **login},
                       "cachedUsageUtilization": {"accountUuid": user, "utilization": windows, "fetchedAtMs": int((now - age) * 1000)}})


def answer(tool, args):
    if tool == "claude":
        assert args[:2] == ["-p", "/usage"]
        Path(os.environ["CLAUDE_CONFIG_DIR"], ".claude.json").write_text(claude_state(used=90, week=None, age=0))
    elif tool == "codex" and args == ["login", "status"]:
        print("Logged in using ChatGPT", file=sys.stderr)
    elif tool == "codex":
        assert args == ["app-server"]
        window = {"windowDurationMins": 300, "usedPercent": 42, "resetsAt": 1893456000}
        results = {"initialize": {}, "account/rateLimits/read": {"rateLimits": {"primary": window}},
                   "account/read": {"account": {"email": "codex@example.org", "planType": "pro"}}}
        for request in map(json.loads, sys.stdin):
            if "id" in request:
                print(json.dumps({"id": request["id"], "result": results[request["method"]]}), flush=True)
    elif tool == "agy" and args == ["login", "--status"]:
        print("Signed in as agy@example.org (Google OAuth).")
    elif tool == "agy" and args == ["usage", "--json"]:
        buckets = [{"id": f"{pool}-{span}", "window": span, "remaining_fraction": left, "reset_time": "2030-01-01T00:00:00Z"}
                   for pool, span, left in (("gemini", "5h", 0.7), ("gemini", "weekly", 0.5), ("3p", "weekly", 0.1))]
        print(json.dumps({"status": "SUCCESS", "command": {"name": "usage", "data": {"groups": [{"buckets": buckets}]}}}))
    elif tool == "grok" and args == ["usage", "--json"]:
        print('{"status":"ok","plan":"Ultra","period":"weekly","usedPercent":12.6,"resetsAt":"2030-01-01T00:00:00Z"}')
    elif tool == "grok":
        assert args == ["whoami", "--format", "json"]
        print('{"isAuthenticated":true,"userInfo":{"email":"grok@example.org"}}')
    else:
        sys.exit(9)


def install(f):
    """These answers in place of the tools of a Fixture, and the programs of the system that the lists need."""
    for tool in ("claude", "codex", "agy", "grok"):
        command = shlex.join([sys.executable, "-IS", str(Path(__file__)), tool])
        (f.tools / tool).write_text(f'#!/bin/sh\nexec {command} "$@"\n')
    for program in ("git", "jq"):
        (f.tools / program).symlink_to(shutil.which(program))
    f.env.update(PATH=f"{f.tools}:/usr/bin:/bin", GIT_CONFIG_NOSYSTEM="1")


def ask(f, *args, code=0, **more):
    """The JSON of accounts.py, or its refusal."""
    done = subprocess.run([sys.executable, "-ISB", f.script.with_name("accounts.py"), *args], cwd="/", env={**f.env, **more},
                          stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60, check=False)
    assert done.returncode == code, (args, done)
    if not code:
        assert not done.stderr, done
        return json.loads(done.stdout)
    assert not done.stdout and done.stderr.startswith("workbench: ") and done.stderr.count("\n") == 1, done
    return done.stderr


def git(folder, *args):
    identity = ("-c", "user.name=t", "-c", "user.email=t@example.org")
    subprocess.run(["git", "-C", folder, *identity, *args], check=True, capture_output=True)


def repository(folder):
    folder.mkdir(parents=True)
    git(folder, "init", "-q", "-b", "main")
    git(folder, "commit", "-q", "--allow-empty", "-m", "start")
    return folder


def signed_in(f, name, linked=None):
    """An account whose files say who pays for it."""
    home, tool = f.add(name, linked), name.partition("-")[0]
    config = linked or next(home.glob(".[cg]*"))
    if tool == "codex":
        (config / "auth.json").write_text('{"tokens": {"account_id": "workspace-1"}}')
    if tool == "grok":
        (config / "auth.json").write_text('{"x": {"user_id": "u2"}, "a": {"user_id": "u1", "team_id": "t"}, "b": {}}')
    if tool == "agy":
        (home / ".ready").write_text("agy@example.org")
    return home


if __name__ == "__main__":
    answer(sys.argv[1], sys.argv[2:])
