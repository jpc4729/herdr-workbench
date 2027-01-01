"""The account of a worker, and what Accounts says of it."""

import json
import os
import pwd
import subprocess as sp
from contextlib import suppress
from pathlib import Path

from workbench_skills.paths import ROOT, scripts

from workbench.account import link_of
from workbench.tools import TOOLS

from .caller import session_tool
from .failure import fail
from .hc import HC_SECONDS, seconds

ACCOUNT_STEP = "Tell the user the reason and stop. Never choose another account for them. This is not a failed start."


def user_home():
    """The user's own HOME. A session of a connected Antigravity account has one in this root, which a start refuses."""
    home = Path.home()
    return Path(pwd.getpwuid(os.getuid()).pw_dir) if ROOT in home.resolve().parents else home


def account_script(name):
    """A script of the Accounts mod, as the start of a command. These answer the window too."""
    return ["/usr/bin/python3", "-ISB", str(scripts("accounts") / name)]


def root_program(*args, **more):
    """Run a program of this install, not one of the same name on PATH."""
    try:
        done = sp.run(
            args, env={**os.environ, "HOME": str(user_home())}, check=False, capture_output=True, text=True,
            stdin=sp.DEVNULL, timeout=seconds("HERD_HC_SECONDS", HC_SECONDS), **more,
        )
    except (OSError, sp.TimeoutExpired) as error:
        return 1, "", str(error)
    return done.returncode, done.stdout, done.stderr.strip().removeprefix("workbench: ")


def project_account(tool, cwd, resumes=None):
    """The account of the project of this folder for the tool, or None. Fail if it cannot start,
    such as after another person signed in to it. A resume only needs that of the account it `resumes`."""
    # Without this file, no project has one.
    if not os.path.lexists(ROOT / "project-accounts.json"):
        return None
    code, out, err = root_program(*account_script("accounts.py"), "project", str(cwd))
    if code:
        fail(f"cannot tell the account of the project in {cwd}: {err}", ACCOUNT_STEP, code="account")
    chosen = next((chosen for chosen in json.loads(out) if chosen["tool"] == tool), None)
    if chosen is None:
        return None
    account, problem = chosen["id"], chosen["problem"]
    if problem and resumes in (None, account):
        fail(f"{account} is the account of the project in {cwd}, but it cannot start: {problem}", ACCOUNT_STEP, code="account")
    return account


def session_account(tool, info):
    """The account of the main session in this terminal if it runs the same tool, or None."""
    pid = (info.get("foreground") or {}).get("pid")
    account = ""
    if isinstance(pid, int) and (ROOT / "state/workbench/started").is_dir():
        code, out, err = root_program(*account_script("accounts.py"), "started", str(pid))
        if code:
            fail(f"cannot tell the account of the main session: {err}", ACCOUNT_STEP, code="account")
        account = json.loads(out).get(str(pid), {}).get("account", "")
    # Workbench sets this variable and keeps a record. A session that the user started has neither.
    if not account and "WORKBENCH_MAIN_CONFIG" in os.environ and session_tool(info) in (tool, None):
        fail("cannot tell the account of the main session: Workbench has no record of its start", ACCOUNT_STEP
             + " They can start a new session, or choose the account of this project: + on its checkout in Spaces, then Ctrl-S on the account.", code="account")
    return account if account.startswith(f"{tool}-") else None


def review_owner(info):
    """The session that Checks can show this review to, if the window knows it."""
    tool, shown = session_tool(info), info.get("foreground") or {}
    if tool in ("claude", "codex") and shown.get("pid"):
        live = {"tool": tool, "pid": shown["pid"], "cwd": shown.get("cwd")}
        code, out, _ = root_program(*account_script("search.py"), json.dumps({"op": "identify", "live": [live]}))
        if not code:
            with suppress(KeyError, TypeError, ValueError):
                (found,) = json.loads(out)["live"]
                if found["profile"] and found["id"]:
                    return {key: found[key] for key in ("tool", "profile", "id")}


def check_account(account):
    """Fail if the account of an earlier start cannot start now."""
    code, _, err = root_program(*account_script("session.py"), "ready", account)
    if code:
        fail(f"{account} started this worker and cannot start now: {err}", ACCOUNT_STEP, code="account")


def account_config(account):
    """The tool folder of an account: in the Workbench root, or the user's own."""
    home = ROOT / "accounts" / account
    return Path(link_of(home) or home / TOOLS[account.partition("-")[0]].folder)
