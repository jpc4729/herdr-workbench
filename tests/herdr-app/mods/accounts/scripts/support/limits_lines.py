"""Ask limits.py and saved_usage.py for one thing, and print the answer as lines with tabs: ACTION TOOL."""

import os
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[6] / "herdr-app/mods/accounts/scripts"))
from workbench.limits import LOGIN, login, refresh
from workbench.replies import UNKNOWN
from workbench.saved_usage import POOLS, clear, read, saved_account, tried


def main(action, tool=None):
    env = dict(os.environ)
    email = env.pop("AGY_ACCOUNT", None)
    if action == "login" and tool in LOGIN:
        reply = login(tool, env)
        if not reply or reply["state"] == "out":
            sys.exit(1 if reply else 2)
        print(reply.get("account") or "")
    elif tool not in POOLS:
        return
    elif action == "read":
        pools, fetched = read(tool, env)
        for pool, values in pools.items():
            print(pool, *("-" if v is None else v for v in values), fetched, sep="\t")
    elif action == "accounts":
        (pools, fetched), known, last = read(tool, env, float("inf")), saved_account(tool, env), tried(tool, env)
        for pool, label in POOLS[tool].items():
            fields = (known.get("state"), known.get("account"), known.get("plan"), *pools.get(pool, UNKNOWN * 2), fetched, last)
            print(tool, label, *("" if v is None else v for v in fields), sep="\t")
    elif action == "clear":
        clear(tool, env)
    elif action == "refresh":
        os.umask(0o077)
        try:
            refresh(tool, env, email)
        except (KeyboardInterrupt, OSError):
            pass


if __name__ == "__main__":
    main(*sys.argv[1:])
