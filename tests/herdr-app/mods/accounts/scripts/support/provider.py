"""A fake tool that signs in and out: python3 provider.py FOLDER TOOL ARGS. It logs each call in the folder of its account.

It imports little, because the login check of Antigravity may take only two seconds, also on a busy computer.
"""

import json
import os
import signal
import sys
import time
from pathlib import Path

# The command that signs in, the one that tells who is signed in, and the variable with the folder.
TOOLS = {
    "claude": (["auth", "login"], ["auth", "status", "--json"], "CLAUDE_CONFIG_DIR"),
    "codex": (["login"], ["login", "status"], "CODEX_HOME"),
    "agy": (["login"], ["login", "--status"], "GEMINI_HOME"),
    "grok": (["login"], ["whoami", "--format", "json"], "GROK_HOME"),
}


def until(check, what, timeout=20):
    end = time.monotonic() + timeout
    while not check():
        assert time.monotonic() < end, f"timed out: {what}"
        time.sleep(0.01)


def provider(root, tool, args):
    # The tool folder is .claude in this folder, unless it is the default one.
    config = os.environ.get(TOOLS[tool][2])
    home = Path(config).parent if config else Path.home()
    with (home / "calls").open("a") as log:
        print(json.dumps([tool, args, os.getcwd(), dict(os.environ)]), file=log)
    if (root / "fail").read_text() == " ".join([tool, *args]):
        sys.exit(2)
    sign_in, status, _ = TOOLS[tool]
    if args[-1:] == ["logout"]:
        (home / "logged-out").touch()
        (home / "by-logout").touch()
        for login in ("auth.json", ".credentials.json"):
            (home / f".{tool}" / login).unlink(missing_ok=True)
    if args == ["app-server", "daemon", "stop"]:
        os.kill(int((home / "daemon").read_text()), signal.SIGTERM)
    if args == sign_in:
        if (home / "by-logout").exists():
            (home / "by-logout").unlink()
            (home / "logged-out").unlink()
        if home.name == "codex-lock" and not (home / "waiting").exists():
            (home / "waiting").touch()
            until((home / "continue").exists, "the login goes on")
        if tool == "agy":
            (home / "signed-in").touch()
        if tool in ("codex", "grok"):
            (home / f".{tool}/auth.json").touch(mode=0o600)
            (home / f".{tool}/auth.json").write_text("{}")
    if args == status and (home / "slow").exists():
        time.sleep(1)
    if args == status and (home / "logged-out").exists():
        print("Not logged in" if tool == "codex" else '{"loggedIn":false,"isAuthenticated":false}')
        sys.exit(1)
    if tool == "claude" and args == status:
        print('{"loggedIn":true,"email":"claude@example.org"}')
    if tool == "grok" and args == status:
        print('{"isAuthenticated":true,"userInfo":{"email":"grok@example.org"}}')
    if tool == "agy" and args == status:
        if (root / "keyring").exists():
            print((root / "keyring").read_text(), file=sys.stderr)
        elif (home / "signed-in").exists() and (root / "fail").read_text() == "agy check":
            sys.exit(2)  # only the check after the login fails
        elif not (home / "signed-in").exists():
            print("Not signed in.", file=sys.stderr)
            sys.exit(1)
        else:
            print(f"Signed in as {home.name}@example.org (Google OAuth).")


if __name__ == "__main__":
    provider(Path(sys.argv[1]), sys.argv[2], sys.argv[3:])
