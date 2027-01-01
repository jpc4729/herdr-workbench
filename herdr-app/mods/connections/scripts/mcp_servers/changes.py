"""The changes of a server, which the tool of the account makes itself. Nothing runs for one that would not last."""

import json
import re
import shlex
import subprocess
import threading
from pathlib import Path

from workbench import shell
from workbench.tool_files import parents, short
from workbench.tools import NAMES

from .accounts import accounts, mcp, session, stopped, written
from .files import Failed, needed
from .listing import find, listing, loaded
from .managed import managed
from .programs import end, start

# All four tools accept a name like this.
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_-]{0,63}")
SECRET = re.compile(r"key|token|secret|pass|\bpwd\b|credential|auth(?!or\b)|bearer|signature|\b(sig|pat|code)\b", re.IGNORECASE)
PREFIX = re.compile(r"\b(sk|pk|rk|ghp|gho|ghs|glpat|github_pat|xox[a-z])[-_][A-Za-z0-9]")


def has_key(target):
    """Whether a new address or command seems to have a key in it. The form of the panel has the same rules."""
    if PREFIX.search(target) or re.search(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-", target) or any(re.search(r"\d", part) and re.search(r"[A-Za-z]", part) for part in re.findall(r"[A-Za-z0-9+]{16,}", target)):
        return True
    if re.search(r"://[^/?#\s]*@", target) or any(SECRET.search(name) for name in re.findall(r"[?&#]([^=&#\s]+)=", target)):
        return True
    return bool(re.search(r"(^|\s)[\"']?(-H|--header)\b|(^|\s)[\"']?(-e|--env=)?[\"']?[A-Za-z_]\w*=", target) or any(SECRET.search(name) for name in re.findall(r"(?:^|\s)[\"']?--?([\w-]+)", target)))


def codex_write(account, folder, name, on):
    """Set `enabled` with the config method of Codex, which keeps the rest of the file."""
    request = [{"id": 0, "method": "initialize", "params": {"clientInfo": {"name": "herdr-workbench", "version": "1"}}}, {"method": "initialized"},
               {"id": 1, "method": "config/value/write", "params": {"keyPath": f"mcp_servers.{name}.enabled", "value": on, "mergeStrategy": "replace"}}]
    process = start(session("app-server", account), folder, stdin=subprocess.PIPE, stderr=subprocess.DEVNULL)
    limit = threading.Timer(30, end, [process])
    limit.start()
    try:
        for message in request:
            process.stdin.write(json.dumps(message) + "\n")
            process.stdin.flush()
        for line in process.stdout:
            answer = json.loads(line)
            if answer.get("id") == 1:
                if "error" in answer:
                    raise Failed("Codex did not accept the change. A check of this account shows if Codex can read its file.")
                return
        raise Failed("Codex did not answer.")
    except (OSError, ValueError):
        raise Failed("Codex did not answer.") from None
    finally:
        limit.cancel()
        end(process)
        process.wait()


def words_of(target):
    """An address, or a program with its arguments."""
    if has_key(target):
        raise Failed("This seems to have a key in it. Add the server without the key, then put the key in its file.")
    if re.match(r"[A-Za-z][\w+.-]*://", target):
        if re.search(r"\s", target) or not re.match(r"https://[^/?#]|http://(localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?([/?#]|$)", target, re.IGNORECASE):
            raise Failed("Use an https:// address without a space. Only this computer can have http://.")
        scheme, _, rest = target.partition("://")
        return f"{scheme.lower()}://{rest}", []
    try:
        words = shlex.split(target)
    except ValueError:
        raise Failed("A quote in the command does not close.") from None
    if not words or words[0].startswith("-"):
        raise Failed("Give an address that starts with https:// or a command.")
    return "", words


def add_args(tool, name, scope, target):
    url, words = words_of(target)
    scoped = ["--scope", scope] if tool in ("claude", "grok") else []
    if words:
        return ["add", *scoped, name, "--", *words]
    if tool == "codex":
        return ["add", name, "--url", url]
    return ["add", *scoped, "--type" if tool == "agy" else "--transport", "http", name, url]


SCOPES = {"claude": ("user", "local", "project"), "grok": ("user", "project"), "codex": ("user",), "agy": ("user",)}


def plan(account, tool, folder, action, name, scope, place):
    """The arguments of the tool for this change and the folder to run it in, after the checks that the panel also makes."""
    found = listing(folder)
    if action == "add":
        return plan_add(account, tool, folder, found, name, scope, place)
    server = find(found, account, name, scope, place)
    if not server:
        raise Failed(f"{name} is not there any more.")
    if name.startswith("-"):
        raise Failed("A command cannot take a name that starts with -.")
    if reason := server["why"].get("switch" if action in ("on", "off") else action):
        raise Failed(reason)
    where = home_of(server, folder)
    if action == "remove":
        return ["remove", *(["--scope", server["scope"]] if tool in ("claude", "grok") else []), name], where
    if action in ("on", "off"):
        if tool == "codex" and not NAME.fullmatch(name):
            raise Failed("Workbench cannot change a server with this name. Edit the file.")
        return ["enable" if action == "on" else "disable", name], where
    if not server["remote"]:
        raise Failed("A local program has no sign-in.")
    # These commands take only a name, so the tool would choose the server.
    if len({one["link"] for one in loaded(found, account) if one["name"] == name}) > 1:
        raise Failed(f"Two servers of this account have the name {name}, and {NAMES[tool]} would choose one. Remove or rename the other one first.")
    return [action, name], folder if action == "login" else where


def target_file(account, tool, scope, top):
    return written(next(config for entry, _, config in accounts() if entry == account), tool, scope, top)


def plan_add(account, tool, folder, found, name, scope, target):
    if not NAME.fullmatch(name):
        raise Failed("Use up to 64 letters, digits, - or _ for the name. Start with a letter or _.")
    if scope not in SCOPES[tool]:
        raise Failed(f"{NAMES[tool]} has no command that adds a server there.")
    top = parents(folder)[0][0]
    path = target_file(account, tool, scope, top)
    if error := next((entry["error"] for entry in found["accounts"] if entry["id"] == account), ""):
        raise Failed(error)
    needed(path)
    # The same name in another file, such as one above the repository, is no reason to stop.
    if find(found, account, name, scope, str(path)):
        raise Failed(f"{name} already exists there.")
    if stop := managed().file(path):
        raise Failed(stop)
    if source := managed().server(path, "" if scope == "local" else "mcp_servers" if path.suffix == ".toml" else "mcpServers", name)[0]:
        raise Failed(f"chezmoi manages this server. Change it in {short(Path(source))}.")
    # Claude Code and Grok write the file of a repository in the current folder. Claude Code can also keep a `local` server by that folder.
    return add_args(tool, name, scope, target), top if scope in ("project", "local") else folder


def home_of(server, folder):
    """The folder of the file that has the server, because `remove` looks only in its own. A `local` one belongs to the top folder."""
    if server["scope"] == "local":
        return parents(folder)[0][0]
    if server["scope"] != "project":
        return folder
    path = Path(server["source"])
    # .mcp.json is in the folder itself, and the others in a folder such as .grok in it.
    return path.parent if path.name == ".mcp.json" else path.parent.parent


def change(account, tool, folder, action, name, scope, place):
    """Let the tool make the change, and see that it did. `place` is the file of the server, or the target of a new one."""
    args, where = plan(account, tool, folder, action, name, scope, place)
    if action == "add" and tool == "codex" and args[2] == "--url":
        raise Failed("Codex can start a sign-in at once, so it needs a terminal.")
    if tool == "codex" and action in ("on", "off"):
        codex_write(account, folder, name, action == "on")
    else:
        done = mcp(account, where, *args)
        if done.returncode:
            raise stopped(done, account, where, *args)
    if action == "logout":  # no file says if it worked
        return
    # Some tools report success also when they changed nothing.
    file = str(target_file(account, tool, scope, parents(folder)[0][0])) if action == "add" else place
    server = find(listing(folder), account, name, scope, file)
    if not {"add": server, "remove": not server, "on": server and server["on"], "off": server and not server["on"]}[action]:
        raise Failed(f"{NAMES[tool]} reported no error, but the file did not change.")


def terminal(account, tool, folder, action, name, scope, place):
    """Run the tool for the user, who signs in with the browser."""
    try:
        args, where = plan(account, tool, folder, action, name, scope, place)
    except Failed as error:
        input(f"{error}\n\nPress Enter to close.")  # the terminal closes with this program
        return 1
    print(f"{NAMES[tool]}, account {account}: {'sign in to' if action == 'login' else 'add'} {name}\n", flush=True)
    done = subprocess.run(session("mcp", account, *args), cwd=where, check=False, umask=shell.umask)
    if done.returncode:
        more = " If Grok says that its background service keeps the sign-ins, use the /mcps screen in a session." if tool == "grok" else ""
        input(f"\nThis did not finish.{more} Press Enter to close.")
    return done.returncode
