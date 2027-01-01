"""Check who is signed in to Antigravity. It can use the system keyring in spite of a private home."""

import re
import subprocess
import tempfile

from .account import EMAIL
from .environment import environment
from .records import record
from .tools import find

LIMIT = 16 * 1024


def signed_in(account):
    """The email of the login now, or None."""
    env = {**environment(account, check=True), "PWD": str(account.home)}
    # A file does not wait for a child that keeps a pipe open.
    with tempfile.TemporaryFile(dir=account.home) as output:
        try:
            code = subprocess.run([find("agy", env.get("PATH", "")), "login", "--status"], cwd=account.home, env=env, check=False,
                                  stdin=subprocess.DEVNULL, stdout=output, stderr=output, timeout=2).returncode
        except subprocess.TimeoutExpired:
            raise ValueError("The login check of Antigravity took too long") from None
        output.seek(0)
        report = output.read(LIMIT + 1)
    if len(report) > LIMIT:
        raise ValueError("The login check of Antigravity said too much")
    text = report.decode()
    if code == 1 and text.strip() == "Not signed in.":
        return None
    emails = re.findall(r"^[^\S\n]*Signed in as (.*)", text, re.MULTILINE)
    end = " (Google OAuth)."
    email = emails[0].rstrip() if len(emails) == 1 else ""
    if code or not email.endswith(end) or not EMAIL.fullmatch(email[:-len(end)]):
        raise ValueError("Cannot verify the login of Antigravity")
    return email[:-len(end)]


def verified_login(account):
    email = signed_in(account)
    if email is None:
        raise ValueError(f"Sign in to {account.name} in Accounts")
    if email.encode() != record(account.home / ".ready"):
        raise ValueError("Antigravity is signed in to a different account. Check the login before you continue")
    return email
