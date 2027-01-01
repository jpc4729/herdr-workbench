"""The terminal that this process runs in, and where Herdr Core is, which has it.

A terminal can have one label of Workbench: ACCOUNT:ID:PROCESS, the session that this process has now. The ID is empty
until it is known. The Core keeps the label when it or the Mac starts again, and shows it to each window.
"""

import json
import os
import re
import time
from pathlib import Path

from .records import UUID, private_dir
from .root import APP, ROOT

LABEL = "workbench.session"
SESSION = re.compile(rf"([a-z0-9_-]+):((?:{UUID.pattern})?):([1-9][0-9]{{0,9}})")
SECONDS = 5  # A list of terminals can take 3, because the Core also asks other machines.


def core_socket():
    """What `hc` needs as HC_SOCKET in a program that a mod starts, or None if it finds the Core of the window itself.

    A window with an app home in the folder of Workbench has its Core there too. Its mods get the settings of the user,
    which name another one.
    """
    if APP.is_relative_to(ROOT) and not {"HC_SOCKET", "HC_SESSION"} & os.environ.keys():
        return str(ROOT / "run/hc.sock")
    return os.environ.get("HC_SOCKET")


def ask(method, **params):
    """Ask the Core that has this terminal, and no other. `hc` starts a new one if it finds none."""
    import socket

    path = Path(os.environ["HC_TERMINAL_SOCKET"])
    private_dir(path.parent)
    if path.resolve() != path:
        raise ValueError(f"Invalid link in {path}")
    with socket.socket(socket.AF_UNIX) as connection:
        connection.settimeout(SECONDS)
        connection.connect(str(path))
        connection.sendall(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode() + b"\n")
        with connection.makefile("rb") as stream:
            return json.loads(stream.readline())["result"]


def kept_terminal():
    """What the Core says of this terminal, or None if it does not start a session here again."""
    if not {"OSC7577_TOKEN", "HC_TERMINAL_ID", "HC_TERMINAL_SOCKET"} <= os.environ.keys():
        return None
    if not (os.isatty(0) and os.isatty(1) and os.tcgetpgrp(1) == os.getpgrp()):
        return None
    row = ask("terminal.get", terminal=os.environ["HC_TERMINAL_ID"])
    # A program in tmux has the variables of the terminal too, but not its leader.
    return row if row["pid"] == os.getsid(0) and row.get("keep") and not row.get("parent") else None


def session_of(row):
    """The match of SESSION for what the Core says of a terminal, or None."""
    return SESSION.fullmatch(row["labels"].get(LABEL, ""))


def other_sessions():
    """The sessions of the other terminals of this computer. A label stays after its process ended."""
    rows = [row for row in ask("terminal.list")["terminals"] if "/" not in row["address"]]
    return list(filter(None, (session_of(row) for row in rows if row["address"] != os.environ["HC_TERMINAL_ID"])))


def name_session(account, key):
    """Write on this terminal which session this process has from now on."""
    ask("terminal.label", terminal=os.environ["HC_TERMINAL_ID"], labels={LABEL: f"{account}:{key}:{os.getpid()}"})


def run_after_loss(command):
    """Let the Core run this here if it loses the terminal while this process runs. Its protocol is OSC 7577."""
    from base64 import b64encode
    from hashlib import sha256

    words = ",".join(b64encode(word.encode()).decode() for word in command)
    body = f"pid={os.getpid()}:time={int(time.time())}:argv={words}"
    mac = sha256(f"{body}:{os.environ['OSC7577_TOKEN']}".encode()).hexdigest()
    os.write(1, f"\033]7577;{body}:mac={mac}\007".encode())


def check_input():
    """Refuse if the user began to type. A session that starts by itself would get that line."""
    import select
    import termios

    try:
        before = termios.tcgetattr(0)
        # The terminal keeps a line to itself until Enter, unless it is told not to.
        now = before.copy()
        now[3] &= ~termios.ICANON
        try:
            termios.tcsetattr(0, termios.TCSANOW, now)
            typed = select.select([0], [], [], 0)[0]
        finally:
            termios.tcsetattr(0, termios.TCSANOW, before)
    except termios.error:
        raise ValueError("The terminal does not answer") from None
    if typed:
        raise ValueError("You had begun to type")
