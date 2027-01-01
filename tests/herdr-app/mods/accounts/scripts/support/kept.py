"""A session in a terminal that Herdr Core keeps, and its restore, with a fake Core and the tools of recovery/.

recovery/core.py does the same with the real Core.
"""

import base64
import hashlib
import json
import os
import re
import select
import shutil
import socketserver
import subprocess
import sys
import threading
import time
from pathlib import Path
from uuid import uuid4

from home import SCRIPT

TOOL = Path(__file__).resolve().parent / "recovery/tool.py"
LABEL, TOKEN = "workbench.session", "test-token"
RESUME = {"claude": "--resume", "codex": "resume", "agy": "--conversation", "grok": "--resume"}
# The program leads the session of its terminal, as under Herdr Core.
CHILD = """
import fcntl, os, sys, termios
fcntl.ioctl(0, termios.TIOCSCTTY, 0)
os.execv(sys.executable, [sys.executable, "-ISB", *sys.argv[1:]])
"""


def read(master):
    """What came on the screen in a moment, or None. At the end it is empty."""
    if not select.select([master], [], [], 0.02)[0]:
        return None
    try:
        return os.read(master, 16384)
    except OSError:  # Linux says the end so.
        return b""


class Request(socketserver.StreamRequestHandler):
    def handle(self):
        call, core = json.loads(self.rfile.readline()), self.server
        while core.pid is None:
            time.sleep(0.001)
        labels = core.labels
        if call["method"] == "terminal.label":
            labels.update(call["params"]["labels"])
            core.on_label()
            core.named += 1
        row = {"address": "t1", "pid": core.pid, "parent": None, "keep": True, "labels": labels, **core.changes}
        reply = {"result": {"terminals": [row, *core.others]} if call["method"] == "terminal.list" else row}
        if call["params"].get("terminal", "t1") != "t1":
            reply = {"error": {"code": -32000, "message": "not_found"}}
        self.wfile.write(json.dumps({"jsonrpc": "2.0", "id": call["id"], **reply}).encode() + b"\n")


class Terminal(socketserver.ThreadingUnixStreamServer):
    """Terminal t1, and the Core that has it. `changes` are wrong facts about it."""

    def __init__(self, f):
        folder = f.home.parent / "core"
        folder.mkdir(mode=0o700)
        super().__init__(str(folder / "hc.sock"), Request)
        self.f, self.folder = f, folder
        self.pid, self.labels, self.changes, self.others, self.named = None, {}, {}, [], 0
        self.on_label = lambda: None  # what happens at the last question before the tool starts
        # Another Core can be the one of the window. Only that of the terminal counts.
        f.env.update(HC_TERMINAL_ID="t1", HC_TERMINAL_SOCKET=self.server_address, HC_SOCKET="/other.sock", OSC7577_TOKEN=TOKEN)

    def told(self):
        log = self.f.home.parent / "runs/t1"
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def run(self, *args, typed=b"", look=None, cwd=None, **changes):
        """Start session.py, call `look` while the tool runs, and end it. Returns the screen and what the tool told."""
        before, named, steps = len(self.told()), self.named, [look, lambda: os.write(master, b"/exit\n")]
        self.type = lambda data: os.write(master, data)
        self.pid = None
        master, slave = os.openpty()
        with subprocess.Popen([sys.executable, "-I", "-c", CHILD, self.f.script, *args], cwd=cwd or self.f.project,
                              env=self.f.env | changes, stdin=slave, stdout=slave, stderr=slave, start_new_session=True) as proc:
            try:
                os.write(master, typed)
                os.close(slave)
                self.pid, shown, end = proc.pid, b"", time.monotonic() + 30
                while (data := read(master)) != b"":
                    shown += data or b""
                    assert time.monotonic() < end, shown
                    if steps and len(self.told()) > before + typed.count(b"\n"):  # It tells its start and each line.
                        step = steps.pop(0)
                        step and step()
            finally:
                os.close(master)  # This ends what still runs there.
        self.was_named = self.named - named
        return shown.decode(errors="replace"), self.told()[before:]

    def start(self, name, *more, **changes):
        """A session that says so to the Core. Returns what the tool told last, and the command for a loss."""
        shown, told = self.run(*(more or ("start", name)), **changes)
        (body, mac), = re.findall("\033]7577;(.*?):mac=([0-9a-f]{64})\007", shown)
        assert mac == hashlib.sha256(f"{body}:{TOKEN}".encode()).hexdigest()
        fields = dict(field.split("=", 1) for field in body.split(":"))
        # Without its folder, the command also runs if that is gone, and can say so.
        assert set(fields) == {"pid", "time", "argv"} and int(fields["pid"]) == self.pid == told[0]["pid"]
        assert self.was_named == 1 and not told[0]["token"] and not told[0]["foreground"]
        return told[-1], [base64.b64decode(word, validate=True).decode() for word in fields["argv"].split(",")]

    def refuses(self, why, *args, late=False, **changes):
        shown, told = self.run(*args, **changes)
        text = " ".join(shown.split())
        assert not told and ("\033]7577" in shown) == late == bool(self.was_named) and "Traceback" not in shown, shown
        assert f"The session that ran here did not come back. {why}" in text and "“Resume a session…”" in text, shown

    def only_starts(self, name, **changes):
        """The tool runs as anywhere else, and keeps the token for a command of its own."""
        shown, told = self.run("start", name, **changes)
        assert told and told[0]["token"] and "\033]7577" not in shown and not self.was_named, shown

    def identify(self, *others, **pane):
        """What search.py says of the terminal while the tool runs there, and of other ones."""
        live = [{"terminal": "t1", "pid": self.pid, "label": self.labels[LABEL], **pane}, *others]
        done = subprocess.run([sys.executable, "-ISB", self.f.script.with_name("search.py"), json.dumps({"op": "identify", "live": live})],
                              env=self.f.env, capture_output=True, check=True)
        return json.loads(done.stdout)["live"]


def saved(t, name, typed=b"message\n"):
    """A session with messages, and the label that Spaces then writes. Returns the command for a loss."""
    found = {}

    def look():
        by_hand = {"pid": t.pid, "tool": name.partition("-")[0], "cwd": str(t.f.project)}
        same, other = (f"{name}:{sid}:7" for sid in (t.told()[-1]["session"], uuid4()))
        ended = {**by_hand, "pid": 999_999, "label": ""}
        here, *rest = t.identify({"label": same}, {"label": other}, ended, {**by_hand, "label": ""}, by_hand)
        found.update(here)
        # Only an old label of the same session goes. A session that the user typed gets one, if the caller asks for it.
        assert [pane.get("label") for pane in rest] == ["", other, "", found["label"], None], rest
        changed, = t.identify(pid=os.getpid())
        assert changed["profile"] == "" and changed["label"] == t.labels[LABEL], "Another program is in front"

    last, command = t.start(name, typed=typed, look=look)
    assert (found["profile"], found["id"]) == (name, last["session"]), found
    assert found["label"] == f"{name}:{last['session']}:{last['pid']}", found
    t.labels[LABEL] = found["label"]
    return last, command


def waits_for_a_proof(t, name):
    """A new session of all tools but Claude Code has no ID before its first message. A look then leaves the label."""
    found = {}
    last, _ = t.start(name, look=lambda: found.update(t.identify()[0]))
    assert found["profile"] == "" and found["label"] == f"{name}::{last['pid']}", found


def comes_back(t, name, typed=b"message\n"):
    last, command = saved(t, name, typed)
    assert command == ["/usr/bin/python3", "-ISB", str(t.f.script), "restore", name, str(last["pid"])], command
    # The Core can start it in any folder.
    now, again = t.start(name, *command[3:], cwd="/")
    assert now["args"][-2:] == [RESUME[name.partition("-")[0]], last["session"]] and now["session"] == last["session"]
    assert now["cwd"] == now["pwd"] == last["cwd"] == str(t.f.project) and now["config"] == last["config"]
    assert t.labels[LABEL] == f"{name}:{now['session']}:{now['pid']}" and again[4:] == [name, str(now["pid"])]
    # The process of that command is not the one of the label now.
    t.refuses("Workbench cannot tell which one it was.", *command[3:])


def says_why(t, name):
    last, command = saved(t, name)
    restore, sid, label = command[3:], last["session"], t.labels[LABEL]
    for wrong in "", f"{name}::{last['pid']}", f"claude-other:{sid}:{last['pid']}", f"{name}:{sid}:1":
        t.labels[LABEL] = wrong
        t.refuses("Workbench cannot tell which one it was.", *restore)
    t.labels[LABEL] = label
    t.changes = {"parent": "t9"}
    t.refuses("Workbench cannot tell which one it was.", *restore)
    t.changes = {}
    t.others = [{"address": "t2", "labels": {}}, {"address": "t3", "labels": {LABEL: f"{name}:{sid}:7"}}]
    t.refuses("Another terminal had it too.", *restore)
    t.others = []
    t.refuses("You had begun to type.", *restore, typed=b"half a line")
    t.on_label = lambda: t.type(b"half a line")
    t.refuses("You had begun to type.", *restore, late=True)
    t.on_label = lambda: None
    t.labels[LABEL] = label

    (log,) = t.f.accounts.glob(f"{name}/.claude/projects/*/{sid}.jsonl")
    record = log.parents[2] / f"sessions/{os.getpid()}.json"
    record.write_text(json.dumps({"pid": os.getpid(), "sessionId": sid}))
    t.refuses("Another program has it open, or Workbench cannot read it.", *restore)
    record.unlink()
    log.rename(log.with_suffix(".old"))
    t.refuses("Another program has it open, or Workbench cannot read it.", *restore)
    log.with_suffix(".old").rename(log)

    moved = t.f.project.rename(t.f.home / "moved")
    t.refuses(f"Its folder {t.f.project} is gone. Make it again first.", *restore, cwd="/")
    t.f.project.symlink_to(moved)
    t.refuses(f"Its folder {t.f.project} is gone. Make it again first.", *restore, cwd="/")
    t.f.project.unlink()
    moved.rename(t.f.project)

    ready = t.f.accounts / name / ".ready"
    ready.rename(ready.with_name("old"))
    t.refuses(f"Sign in to {name} in Accounts.", *restore)
    ready.with_name("old").rename(ready)
    account = ready.parent.rename(t.f.home / "account")
    t.refuses(f"There is no account {name}.", *restore)
    account.rename(ready.parent)

    # Another computer has accounts of its own, so a label there says nothing of this session.
    t.others = [{"address": "box/t3", "labels": {LABEL: f"{name}:{sid}:7"}}]
    assert t.start(name, *restore)[0]["session"] == sid
    t.others = []


def only_a_kept_terminal(t, name):
    for wrong in {"keep": False}, {"parent": "t9"}, {"pid": 1}:
        t.changes = wrong
        t.only_starts(name)
    t.changes = {}
    (t.folder / "link").symlink_to(t.server_address)
    (t.folder / "up").symlink_to("..")
    for path in "missing", "link", "up/core/hc.sock":
        t.only_starts(name, HC_TERMINAL_SOCKET=str(t.folder / path))
    t.folder.chmod(0o755)
    t.only_starts(name)
    t.folder.chmod(0o700)
    shown, told = t.run("start", name, OSC7577_TOKEN="", HC_TERMINAL_SOCKET="/missing")
    assert told and "\033]7577" not in shown


def check(f):
    lsof = shutil.which("lsof", path="/usr/sbin:/usr/bin")
    (f.tools / "lsof").symlink_to(lsof)
    shutil.copyfile(SCRIPT.with_name("search.py"), f.script.with_name("search.py"))
    f.project = f.project.rename(f.home / "project '$(touch BAD); &")
    names = "claude-trial", "codex-trial", "agy-1", "grok-1"
    for name in names:
        f.add(name)
        tool = f.tools / name.partition("-")[0]
        shutil.copyfile(TOOL, tool)
    own = f.home / "own"
    own.mkdir()
    f.add("codex-own", linked=own)
    with Terminal(f) as t:
        thread = threading.Thread(target=t.serve_forever, args=(0.01,))
        thread.start()
        try:
            for name in (*names, "codex-own"):
                comes_back(t, name)
            comes_back(t, names[0], b"message\n/clear\nmessage\n")
            waits_for_a_proof(t, names[1])
            says_why(t, names[0])
            only_a_kept_terminal(t, names[1])
            # The shell that waits for the tool also waits for it after a loss.
            _, command = t.start(names[0], WORKBENCH_FOREGROUND=str(os.getpid()))
            shell = ["/bin/zsh", "-dfim", str(f.script.with_name("foreground.zsh")), "/usr/bin/python3", "restore", names[0]]
            assert command[:-1] == shell, command
        finally:
            t.shutdown()
            thread.join()
    assert not list(f.home.rglob("BAD"))
