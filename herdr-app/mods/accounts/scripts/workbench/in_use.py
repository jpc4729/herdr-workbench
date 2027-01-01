"""Who has an account open, so that a removal takes nothing away from a program that runs."""

import os
import signal
import subprocess
import sys
import time
from collections import namedtuple
from contextlib import suppress

from .environment import environment
from .started import running
from .tools import TOOLS, find

# The process IDs of the Codex servers of the account, which a removal stops, and the programs that the user must close.
InUse = namedtuple("InUse", "servers users")
DAEMON = "claude daemon"


def in_use(found):
    """Claude Code keeps no file open. It names its process in sessions/, but only after the questions of a first
    start, and a tool that starts now has nothing open yet. So a tool with the folder in its environment counts too,
    and each session that Workbench started, because a tool can run in another program, such as node.
    """
    real, programs, opened = open_files(found.home)
    own = str(os.getpid())
    named = {path.stem for path in found.config.glob("sessions/*.json")} if found.tool == "claude" else set()
    tools = {pid for pid, program in programs.items() if found.tool in program}
    recorded = sessions_of(found.name)
    servers, users = [], []
    homes = (str(found.home), real)
    configured = [f" {TOOLS[found.tool].variable}={home}/{found.config.name} " for home in homes]
    for pid, command in commands({own} | opened | tools | recorded | named & programs.keys()):
        if pid == own:
            continue
        # Only the start of the path of a program, one of these folders, can have a space.
        for folder in (*homes, os.environ["HOME"]):
            command = command[len(folder):] if command.startswith(f"{folder}/") else command
        program, _, rest = command.partition(" ")
        if programs.get(pid, "").startswith(f"{real}/.codex/packages/") and rest.startswith("app-server "):
            servers.append(int(pid))
        elif pid in recorded:
            users.append({"name": found.tool, "pid": int(pid)})
        elif (pid in opened or pid in named and (pid in tools or "claude" in program)
              or pid in tools and any(text in f"{command} " for text in configured)):
            name = program.rpartition("/")[2]
            users.append({"name": DAEMON if f"{name} {rest} ".startswith(f"{DAEMON} ") else name, "pid": int(pid)})
    return InUse(servers, users)


def sessions_of(name):
    try:
        return {str(pid) for pid, (known, _) in running().items() if known[0] == name}
    except OSError:
        raise cannot_tell("ps") from None


def open_files(home):
    """The path of the folder as the system says it, the program of each process of the user, and those with a file there.

    One list of all open files takes a fraction of a second, whatever the size of the account.
    """
    # This process has the folder open too. A list without it proves nothing, and its line has the path in the spelling
    # of the others, which can differ from that of the caller in capitals.
    fd = os.open(home, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        listing = output("lsof", "-nPw", "-u", str(os.geteuid()), "-Ffn")
    finally:
        os.close(fd)
    rows, pid, descriptor = [], "", ""
    for line in listing.split("\n"):
        kind, value = line[:1], line[1:]
        if kind == "p":
            pid = value
        elif kind == "f":
            descriptor = value
        elif kind == "n":
            rows.append((pid, descriptor, value))
    real = next((name for *place, name in rows if place == [str(os.getpid()), str(fd)]), None)
    if not real:
        raise cannot_tell("lsof")
    programs = {}
    for pid, descriptor, name in rows:
        if descriptor == "txt":
            programs.setdefault(pid, name)
    return real, programs, {pid for pid, _, name in rows if f"{name}/".startswith(f"{real}/")}


def commands(pids):
    """The command and the environment of each process, as one text. One that ended is not there."""
    rows = [line.strip().partition(" ") for line in output("ps", "eww", "-o", "pid=,command=", "-p", ",".join(pids)).split("\n")]
    if str(os.getpid()) not in [pid for pid, _, _ in rows]:
        raise cannot_tell("ps")
    return [(pid, command.strip()) for pid, _, command in rows if pid in pids]


def output(program, *args):
    # Without a UTF-8 locale, both write a letter outside ASCII as a code.
    env = {**os.environ, "LC_ALL": "en_US.UTF-8" if sys.platform == "darwin" else "C.UTF-8"}
    try:
        return subprocess.run([program, *args], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, check=False).stdout.decode(errors="replace")
    except OSError:
        raise cannot_tell(program) from None


def cannot_tell(program):
    return ValueError(f"Cannot tell if the account is in use, because {program} is missing or failed")


def check_unused(found, servers=True):
    """Refuse an account that is open. `servers` is false before a removal stops its Codex servers."""
    used = in_use(found)
    if used.users:
        names = ", ".join("{name} (pid {pid})".format(**user) for user in used.users)
        # No window has the service of Claude Code for sessions in the background.
        way = f"Run claude daemon stop --any in a session of {found.name}" if DAEMON in names else "Close it"
        raise ValueError(f"{found.name} is open in {names}. {way}, then try again")
    if used.servers and servers:
        raise ValueError(f"{found.name} is open in its background server. Close it, then try again")
    return used


def release(found):
    """Leave no program in the account, or say which one is there."""
    if check_unused(found, servers=False).servers:
        stop_servers(found)
    # A session that started just before needs a moment to show.
    time.sleep(1)
    check_unused(found)


def stop_servers(found):
    env = environment(found)
    if subprocess.run([find("codex", env.get("PATH", "")), "app-server", "daemon", "stop"], env=env, stdin=subprocess.DEVNULL,
                      stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False).returncode:
        raise ValueError(f"Cannot stop the background server of {found.name}")
    # That leaves its updater, which can take a few seconds to cancel an update. Ask again who runs, because the ID of
    # a process that ended can belong to another one.
    left = in_use(found).servers
    for pid in left:
        with suppress(ProcessLookupError):
            os.kill(pid, signal.SIGTERM)
    end = time.monotonic() + 10
    while any(map(runs, left)) and time.monotonic() < end:
        time.sleep(0.2)


def runs(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True
