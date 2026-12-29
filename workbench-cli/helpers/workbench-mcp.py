"""List and change the MCP servers of each account and of a repository, for the Connections panel.

usage: workbench-mcp.py list FOLDER
       workbench-mcp.py services FOLDER
       workbench-mcp.py check ACCOUNT FOLDER
       workbench-mcp.py icons HOST...
       workbench-mcp.py change ACCOUNT FOLDER remove|on|off|logout NAME [SCOPE [FILE]]
       workbench-mcp.py change ACCOUNT FOLDER add NAME SCOPE TARGET
       workbench-mcp.py terminal ACCOUNT FOLDER login NAME [SCOPE [FILE]]
       workbench-mcp.py terminal ACCOUNT FOLDER add NAME SCOPE TARGET

`list` reads files only: it starts no server and calls no tool of a provider. `check` runs the
health check of the tool, which can start the servers. `icons` asks the website of each host for
its icon, without a sign-in, a cookie or the rest of the address, and keeps it. No output has a header, a token, a value
of a variable or an argument that could be one. So the error text of a tool never shows either.
"""

import configparser
import fnmatch
import functools
import hashlib
import http.client
import ipaddress
import json
import os
import re
import runpy
import shlex
import shutil
import signal
import socket
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SHARED = runpy.run_path(str(Path(__file__).with_name("workbench-sources.py")))
table, parents, short = (SHARED[name] for name in ("table", "parents", "short"))

TOOLS = {"claude": "Claude Code", "codex": "Codex", "agy": "Antigravity", "grok": "Grok"}
# All four tools accept a name like this.
NAME = re.compile(r"[A-Za-z_][A-Za-z0-9_-]{0,63}")
RUNNERS = {"npx", "bunx", "pnpx", "pnpm", "yarn", "bun", "npm", "uvx", "uv", "pipx"}
RUNS = {"-y", "--yes", "-q", "--quiet", "--bun", "dlx", "x", "exec", "run", "tool"}
KEYS = ("headers", "http_headers", "env_http_headers", "bearer_token_env_var", "bearer_token_file", "headers_helper", "headersHelper",
        "http_headers_helper", "authProviderType")
NO_SIGN_OUT = {
    "agy": "Antigravity signs in and out only in its /mcp screen.",
    "grok": "Grok has no command that signs out. See its /mcps screen.",
}
PLUGIN = "It is part of a plugin. Change the plugin instead."
MANAGED = "chezmoi manages this server. An edit here would not last, so change its source."
WAITS = "Waits for your approval in a session"
CLAUDE_SWITCH = "Claude Code turns a server on or off only in its /mcp screen."
NO_COMMAND = {
    "codex": "Codex has no command for the servers of a repository. Edit the file.",
    "cursor": "Cursor has no account here. Edit the file.",
    "agy": "Antigravity has no command for the servers of a repository. Edit the file.",
}


class Failed(Exception):
    pass


# What a file with an odd shape can raise. It stops only its own account or file.
ODD = (AttributeError, KeyError, OSError, RecursionError, TypeError, ValueError)


# ---- Files -----------------------------------------------------------------------
# A repository can come from anyone, so a file of it can be huge, a link to a device or without permission.

LARGE = 1 << 22
DIGITS = re.compile(r"(?<!\d)\d{4000}")  # Python 3.9 needs minutes for a number like this


def is_file(path):
    """None if a folder above it is closed. Python raises an error for that."""
    try:
        return stat.S_ISREG(os.stat(path).st_mode)
    except PermissionError:
        return None
    except (OSError, ValueError):
        return False


def text(path):
    """The words of a file, "" if there is none, or None if it cannot be read."""
    try:
        info = os.stat(path)
        if not stat.S_ISREG(info.st_mode) or info.st_size > LARGE:
            return None
        words = Path(path).read_text(encoding="utf-8", errors="replace")
    except (FileNotFoundError, NotADirectoryError):
        return ""
    except (OSError, ValueError):
        return None
    return None if DIGITS.search(words) else words


@functools.cache
def data(path):
    """A JSON or TOML file, {} if there is none, or None if it cannot be read.

    Many servers and accounts need the same file, so a list reads it only once. A caller must not change the result."""
    words = text(path)
    if not words:
        return None if words is None else {}
    try:
        found = json.loads(words) if path.suffix == ".json" else SHARED["toml"](path, words)
    except (OSError, RecursionError, ValueError):
        return None
    return found if isinstance(found, dict) else None


def jsonc(path):
    """The same for JSON with comments and with commas at the end, as Cursor and Wrangler allow."""
    # A comment or string that does not close goes to the end, so that the time stays linear.
    words = re.sub(r'("(?:\\.|[^"\\])*(?:"|\\?\Z))|//[^\n]*|/\*.*?(?:\*/|\Z)', lambda found: found[1] or "", text(path) or "", flags=re.DOTALL)
    try:
        found = json.loads(re.sub(r'("(?:\\.|[^"\\])*(?:"|\\?\Z))|,(?=\s*[}\]])', lambda found: found[1] or "", words, flags=re.DOTALL))
    except (ValueError, RecursionError):
        return None
    return found if isinstance(found, dict) else None


def no_read(path, name=""):
    """What to say of a file for which `data` gives None."""
    try:
        large = os.stat(path).st_size > LARGE
    except (OSError, ValueError):
        large = False
    return f"Workbench cannot read {name or short(path)}{', because it is larger than 4 MB' if large else ''}."


def cursor(path):
    found = data(path)
    return jsonc(path) if found is None else found


# ---- What a row can show ---------------------------------------------------------


def plain(words):
    """Without the characters that a screen does not show, or that a terminal acts on."""
    return "".join("\ufffd" if unicodedata.category(letter) in ("Cc", "Cf", "Cs", "Zl", "Zp") else letter for letter in words)


def clean(words, most=80):
    """A name in one line, without a part that could be a key."""
    line = next((line.strip() for line in words.splitlines() if line.strip()), "")
    line = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", line)
    return re.sub(r"(?=\S*\d)(?=\S*[A-Za-z])[A-Za-z0-9_+/=-]{20,}", "…", line)[:most]


SECRET = re.compile(r"key|token|secret|pass|\bpwd\b|credential|auth(?!or\b)|bearer|signature|\b(sig|pat|code)\b", re.IGNORECASE)
PREFIX = re.compile(r"\b(sk|pk|rk|ghp|gho|ghs|glpat|github_pat|xox[a-z])[-_][A-Za-z0-9]")


def has_key(target):
    """Whether a new address or command seems to have a key in it. The form of the panel has the same rules."""
    if PREFIX.search(target) or re.search(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-", target) or any(re.search(r"\d", part) and re.search(r"[A-Za-z]", part) for part in re.findall(r"[A-Za-z0-9+]{16,}", target)):
        return True
    if re.search(r"://[^/?#\s]*@", target) or any(SECRET.search(name) for name in re.findall(r"[?&#]([^=&#\s]+)=", target)):
        return True
    return bool(re.search(r"(^|\s)[\"']?(-H|--header)\b|(^|\s)[\"']?(-e|--env=)?[\"']?[A-Za-z_]\w*=", target) or any(SECRET.search(name) for name in re.findall(r"(?:^|\s)[\"']?--?([\w-]+)", target)))


def is_ip(host):
    try:
        return bool(ipaddress.ip_address(host))
    except ValueError:
        return False


def address(url):
    """The host and the plain parts of the path. Some services put the key in the path."""
    try:
        parts = urlsplit(url)
        host, port = parts.hostname, parts.port
    except ValueError:
        return "an address that is not valid"
    if not host or "$" in host:
        return "an address from a variable"
    # In an address with a mistake, a password can be where the host should be.
    if not (HOST.fullmatch(host) or host == "localhost" or is_ip(host)):
        return "an address on your network"
    host = f"[{host}]" if ":" in host else host
    path = [part if re.fullmatch(r"[a-z][a-z._-]{0,23}|v\d{1,2}", part) else "…" for part in parts.path.split("/") if part]
    return "/".join([f"{host}:{port}" if port else host, *path])


def command(spec):
    """The program, and the package if a runner such as npx starts it. No other argument."""
    program = spec.get("command")
    args = spec.get("args")
    if isinstance(program, list):  # one list for both
        program, args = (program or [""])[0], program[1:]
    # Claude Code can save a whole command line here. Only its first word is the program, unless a file has this whole name.
    program = str(program or "")
    program = os.path.basename(program if program.startswith("/") and is_file(program) else next(iter(program.split()), ""))
    if not re.fullmatch(r"[\w.@+-]{1,64}", program):
        return "a program"
    if program in RUNNERS:
        for arg in args if isinstance(args, list) else ():
            if not isinstance(arg, str):
                break
            if arg in RUNS:
                continue
            if re.fullmatch(r"(@[a-z0-9][\w.-]{0,40}/)?[a-z][a-z0-9._-]{0,60}(@[\w.^~-]{1,20})?", arg):
                return f"{program} {arg}"
            break
    return program


def link(spec):
    return next((spec[key] for key in ("url", "serverUrl", "httpUrl") if isinstance(spec.get(key), str)), "")


def version(spec):
    """A short number that changes with each option. It is too short to find an option from it."""
    return hashlib.sha256(json.dumps(spec, sort_keys=True, default=str).encode(errors="replace")).hexdigest()[:8]


def servers(value, key):
    found = table(value, key)
    return {plain(str(name)): spec for name, spec in found.items() if isinstance(spec, dict)}


# ---- The icon of a website -------------------------------------------------------
# The panel has the logos of well-known services. This gets the icon of another one, only with a check.

HOST = re.compile(r"(?=.{4,250}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]")  # with .png, a longer one is no file name
ICONS = "data/workbench-connections"  # in the app home, because the app draws only the pictures in it
SERVICE = {"api", "app", "docs", "gateway", "mcp", "remote", "server", "sse", "www"}
# Below these, each name belongs to another customer.
HOSTING = re.compile(r"(co|com|net|org|ac|gov|edu)\.[a-z]{2}|(fly|pages|workers|deno|lovable)\.dev|(vercel|netlify|(up\.)?railway|web|run|replit|ngrok|ngrok-free|streamlit|zeabur)\.app|(onrender|herokuapp|amazonaws)\.com|(github|gitlab)\.io|trycloudflare\.com|supabase\.co|hf\.space|azurewebsites\.net")
# A connector has no address here, so these names give the website of a service that has no logo in the panel.
SITES = {
    r"amplitude\b": "amplitude.com", r"clinical ?trials\b": "clinicaltrials.gov", r"crunchbase\b": "crunchbase.com", r"fireflies\b": "fireflies.ai", r"gamma\b": "gamma.app",
    r"jotform\b": "jotform.com", r"monday\b": "monday.com", r"superwall\b": "superwall.com", r"ticket ?tailor\b": "tickettailor.com", r"typeform\b": "typeform.com", r"zoominfo\b": "zoominfo.com",
}
PICTURES = (b"\x89PNG\r\n\x1a\n", b"\x00\x00\x01\x00")  # PNG and ICO, which can have a PNG in it
WIDE = 2048  # a small file can have a picture that needs gigabytes
MOST = 512 * 1024
PATIENCE = 12  # seconds for one answer with its redirects
ALL = 60  # seconds for all icons. A website can send its headers without an end
NO_ANSWER = (OSError, ValueError, http.client.HTTPException)
ICON_SIZE = 28  # the pixels of an icon of 14 on a sharp screen


def saved_icon(url):
    """The saved icon of the host, relative to the app home, or ""."""
    try:
        host = urlsplit(url).hostname or ""
    except ValueError:
        return ""
    path = f"{ICONS}/{host}.png"
    return path if HOST.fullmatch(host) and (ROOT / "herdr-app" / path).is_file() else ""


def website(host):
    """mcp.acme.com belongs to acme.com. Another first part, such as a customer of a shared domain, stays."""
    parts = host.split(".")
    while len(parts) > 2 and parts[0] in SERVICE and not HOSTING.fullmatch(".".join(parts[1:])):
        parts = parts[1:]
    return ".".join(parts)


def public(host):
    """Whether each address of the host is on the internet, and not on this computer or its network."""
    found = {entry[4][0].partition("%")[0] for entry in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)}
    return bool(found) and all(ipaddress.ip_address(entry).is_global for entry in found)


def ours(url, site):
    """Whether an address is HTTPS on the website or a part of it. An icon elsewhere would tell a third party."""
    parts = urlsplit(url)
    host = parts.hostname or ""
    return parts.scheme == "https" and parts.port in (None, 443) and (host == site or host.endswith(f".{site}")) and public(host)


class Stay(urllib.request.HTTPRedirectHandler):
    """Python reads the whole body of a redirect before it follows it, with no limit. So read_url follows it."""

    def redirect_request(self, *_args):
        return None


class Links(HTMLParser):
    """The icons that a page names. The large ones for a phone come first."""

    def __init__(self):
        super().__init__()
        self.found = []

    def handle_starttag(self, tag, attrs):
        named = dict(attrs)
        kinds = (named.get("rel") or "").lower().split()
        if tag == "link" and named.get("href") and ("icon" in kinds or "apple-touch-icon" in kinds):
            self.found.append((0 if "apple-touch-icon" in kinds else 1, named["href"]))


def read_url(url, site):
    end = time.monotonic() + PATIENCE
    for _ in range(5):
        if not ours(url, site):
            return b""
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Accept": "text/html,image/*;q=0.9"})
        try:
            with urllib.request.build_opener(Stay()).open(request, timeout=6) as answer:
                found = b""
                while len(found) <= MOST and time.monotonic() < end and (part := answer.read1(MOST)):
                    found += part
                return found if time.monotonic() < end else b""
        except urllib.error.HTTPError as error:
            error.close()
            if error.code not in (301, 302, 303, 307, 308) or not error.headers.get("Location") or time.monotonic() > end:
                return b""
            url = urljoin(url, error.headers["Location"])
    return b""


def picture(found, path):
    """Save a picture as a small PNG. An SVG from a website can have a program in it, so it does not count."""
    sizes = [struct.unpack(">II", size) for size in re.findall(rb"IHDR(.{8})", found, re.DOTALL)]
    if not found.startswith(PICTURES) or len(found) > MOST or any(max(size) > WIDE for size in sizes):
        return False
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=path.parent, prefix=".") as folder:
        source, small = Path(folder) / "source", Path(folder) / "small.png"
        source.write_bytes(found)
        if shutil.which("sips"):
            size = str(ICON_SIZE)
            run(["sips", "-s", "format", "png", "--resampleHeightWidth", size, size, str(source), "--out", str(small)], timeout=10)
        elif found.startswith(PICTURES[0]):
            small = source
        if not small.is_file() or not small.read_bytes().startswith(PICTURES[0]):
            return False
        small.replace(path)
    return True


def icon(host):
    """Get and save the icon of a host. A website without one, or an error, gives ""."""
    site, path = website(host), ROOT / "herdr-app" / ICONS / f"{host}.png"
    home_page = f"https://{site}/"
    links = Links()
    try:
        links.feed(read_url(home_page, site).decode("utf-8", "replace"))
    except (*NO_ANSWER, NotImplementedError, AssertionError):  # the last two are from a page that the parser cannot read
        pass
    for _, link_ in [*sorted(links.found, key=lambda entry: entry[0])[:4], (2, "/favicon.ico")]:
        try:
            if picture(read_url(urljoin(home_page, link_), site), path):
                return f"{ICONS}/{host}.png"
        except NO_ANSWER:  # the next one can still work
            pass
    return ""


def icons(hosts):
    signal.alarm(ALL)  # it ends the program, and the saved icons stay
    with ThreadPoolExecutor(4) as pool:
        return dict(zip(hosts, pool.map(icon, hosts)))


# ---- The source in chezmoi -------------------------------------------------------


class Managed:
    """Which files, and which servers in a file, come from a chezmoi source.

    A source can also own only some keys of a file that a tool rewrites. It then lists them in
    `overlays/managed.json`: {"managedApps": [{"source": "overlays/a.json", "target": ".tool/a.json"}]}.
    With `"follows": ".tool/b.json"`, the next apply also copies on and off from the servers of that file.
    If any of this cannot be read, no change is possible: it could be one that the next apply undoes.
    """

    def __init__(self):
        self.files, self.overlays, self.read, self.broken = {}, [], {}, ""
        broken = "Workbench cannot read what chezmoi manages, so it changes no server. Run chezmoi managed to see why."
        if not shutil.which("chezmoi"):
            if any((Path.home() / place).exists() for place in (".config/chezmoi", ".local/share/chezmoi")):
                self.broken = "Workbench does not find chezmoi, which manages files here, so it changes no server."
            return
        source = run(["chezmoi", "source-path"], timeout=10)
        folder = Path(source.stdout.strip() or "/")
        if source.returncode == 0 and not folder.is_dir():
            if (Path.home() / ".config/chezmoi").exists():
                self.broken = f"Workbench does not find the source of chezmoi in {short(folder)}, so it changes no server."
            return  # chezmoi is installed but not in use
        found = run(["chezmoi", "managed", "--include=files,symlinks", "--path-style=all", "--format=json"], timeout=10)
        try:
            entries = json.loads(found.stdout or "{}")
            # An apply writes a create_ file only once, so an edit of it lasts.
            self.files = {entry["absolute"]: entry["sourceAbsolute"] for entry in entries.values() if not os.path.basename(entry["sourceAbsolute"]).startswith("create_")}
            for app in data(folder / "overlays/managed.json").get("managedApps", []):
                self.overlays.append((app["target"] + "", folder / app["source"], app.get("follows", "") + ""))
        except (ValueError, AttributeError, KeyError, TypeError):
            self.broken = broken
        if source.returncode or found.returncode:
            self.broken = broken

    def whole(self, path):
        return self.files.get(str(path)) or self.files.get(os.path.realpath(path)) or ""

    def parts(self, path):
        """The overlays of this file: the source, what it sets, and the file that it follows."""
        for place in dict.fromkeys((Path(path), Path(os.path.realpath(path)))):
            if place.is_relative_to(Path.home()):
                target = str(place.relative_to(Path.home()))
                for pattern, source, follows in self.overlays:
                    if fnmatch.fnmatchcase(target, pattern) and target.count("/") == pattern.count("/"):
                        if source not in self.read:
                            self.read[source] = overlay(source)
                        yield source, self.read[source], follows

    def file(self, path):
        """Why nothing can be added to this file, or ""."""
        if self.broken:
            return self.broken
        if whole := self.whole(path):
            return f"chezmoi manages this file. Add the server in {short(Path(whole))}."
        return next((unread(source) for source, options, _ in self.parts(path) if options is None), "")

    def server(self, path, key, name):
        """The source of this server, or "", and why it cannot change here."""
        if self.broken:
            return "", {"remove": self.broken, "switch": self.broken}
        if whole := self.whole(path):
            return whole, {"remove": MANAGED, "switch": MANAGED}
        managed, why = "", {}
        for source, options, follows in self.parts(path):
            if options is None:
                return "", {"remove": unread(source), "switch": unread(source)}
            if name in table(options, key):
                managed, why["remove"] = str(source), "chezmoi manages this server and would add it again. Remove it from its source."
                if {"enabled", "disabled"} & set(table(options, key, name)):
                    why["switch"] = MANAGED
            leader = data(Path.home() / follows) if follows else {}
            if leader is None:
                why["switch"] = f"Workbench cannot read ~/{follows}, from which chezmoi copies on and off."
            elif name in table(leader, key):
                why["switch"] = f"chezmoi copies on and off from ~/{follows}. Change the server there."
        return managed, why

    def grok_switch(self, path):
        """Grok turns off each server, also one of another file, with a list in its own config. Why that cannot change, or ""."""
        if self.broken or self.whole(path):
            return self.broken or f"chezmoi manages {short(path)}, where Grok turns servers on and off. Change it in {short(Path(self.whole(path)))}."
        for source, options, _ in self.parts(path):
            if options is None or "disabled_mcp_servers" in options:
                return unread(source) if options is None else f"chezmoi manages the list of servers that are off. Change it in {short(source)}."
        return ""


def unread(source):
    return f"Workbench cannot read {short(source)}, which manages parts of this file, so it changes nothing here."


def overlay(source):
    if not source.is_file():
        return None
    if source.suffix in (".json", ".toml"):
        return data(source)
    # Such as codex.toml.in, which has only placeholders in strings.
    try:
        return SHARED["toml"](source, source.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


# ---- Programs --------------------------------------------------------------------


def end(process):
    """Stop a program with all that it started, such as the servers of a check."""
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except OSError:  # all have ended
        pass


def run(argv, folder=None, *, timeout):
    """The finished program. `own` says why it did not run to its end."""
    name = os.path.basename(argv[0])

    def result(code, said="", wrong="", own=""):
        done = subprocess.CompletedProcess(argv, code, said, wrong)
        done.own = own
        return done

    try:
        process = subprocess.Popen(argv, cwd=folder, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace", start_new_session=True)
    except (OSError, ValueError):  # ValueError: an argument that no program can take
        return result(127, own=f"{name} does not run here.")
    try:
        said = process.communicate(timeout=timeout)
        return result(process.returncode, *said)
    except subprocess.TimeoutExpired:
        ended = process.poll()
        end(process)
        try:
            said = process.communicate(timeout=5)
        except subprocess.TimeoutExpired as late:
            said = ((late.stdout or b"").decode(errors="replace"), "")
        # A server that the program left behind can hold its output, although it finished.
        return result(ended, *said) if ended is not None else result(124, own=f"{name} did not answer in {timeout} seconds.")


PLAIN = re.compile(r"[\w@%+=:,./-]+", re.ASCII)


def quoted(path):
    """A path that a shell takes only as a path."""
    return short(path) if PLAIN.fullmatch(short(path).removeprefix("~/")) else shlex.quote(str(path))


def stopped(done, account, folder, *words):
    """The error of a tool. Its own text can quote the config, with the keys in it. So this gives the command, if each word is safe to copy."""
    tool = account.split("-", 1)[0]
    if done.own:
        return Failed(done.own.replace("workbench", TOOLS[tool], 1))
    said = f"{TOOLS[tool]} stopped with an error."
    if not all(PLAIN.fullmatch(word) for word in words):
        return Failed(said)
    place = f"go to {quoted(Path(folder))} in a terminal and " if plain(str(folder)) == str(folder) else ""
    return Failed(f"{said} To read it, {place}run: {quoted(ROOT / 'bin/workbench')} --account-helper {account} mcp {' '.join(words)}")


def helper(account, *args):
    return [str(ROOT / "bin/workbench"), "--account-helper", account, *args]


def accounts():
    """The accounts that can start a session: ID, tool and tool folder."""
    done = run([str(ROOT / "bin/workbench"), "--recovery-accounts"], timeout=20)
    if done.returncode:
        raise Failed("Workbench could not list the accounts. Open Accounts to see them.")
    rows = [line.split("\t") for line in done.stdout.splitlines()]
    return [(row[0], row[0].split("-", 1)[0], Path(row[1])) for row in rows if len(row) == 2 and row[0].split("-", 1)[0] in TOOLS]


# ---- The accounts ----------------------------------------------------------------


MANY = 100  # servers in one file of a repository


class Reader:
    def __init__(self, folder):
        self.folder = folder
        self.chain, self.repo = parents(folder)
        self.top = self.chain[0]
        self.main = main_checkout(self.top) if self.repo else folder
        self.managed = Managed()
        self.keychain, self.stores = {}, {}
        self.links = {"": 0}

    def server(self, name, spec, path, key, where, **more):
        url = link(spec)
        remote = bool(url) or "url" in spec or "serverUrl" in spec
        managed, why = self.managed.server(path, key, name)
        found = {
            "name": name, "remote": remote, "target": address(url) if remote else command(spec), "icon": saved_icon(url) if remote else "",
            "source": str(path), "shown": short(Path(path)), "where": where, "version": version(spec),
            "managed": managed, "on": True, "note": "", "scope": "",
            # The shown address leaves parts out, such as the project. This number is the same only for the same whole address.
            "link": self.links.setdefault(url, len(self.links)),
            # none: a local program. key: a header or a variable of the file. The rest is what the tool saved.
            "auth": "none" if not remote else "key" if any(spec.get(key) for key in KEYS) else "unknown",
        }
        return {**found, **more, "why": {**why, **more.get("why", {})}}

    def claude(self, config):
        path = claude_state(config)
        state = data(path)
        if state is None:
            raise Failed(no_read(path))
        settings = data(config / "settings.json") or {}
        project = {}
        for place in dict.fromkeys((self.main, self.top)):
            project = {**table(state, "projects", str(place)), **project}
        waits = data(config / "mcp-needs-auth-cache.json") or {}
        off = strings(project.get("disabledMcpServers"))
        found = []

        def add(name, spec, source, where, key="mcpServers", **more):
            entry = self.server(name, spec, source, key, where, **more)
            entry["why"]["switch"] = CLAUDE_SWITCH
            if name in off:
                entry.update(on=False, note="Off in this repository")
            if entry["auth"] == "unknown" and name in waits:
                entry["auth"] = "needed"
            if blocked := refused(settings, name, spec):
                entry.update(on=False, note=blocked)
            found.append(entry)

        for name, spec in servers(project, "mcpServers").items():
            add(name, spec, path, "Only this repository", key="", scope="local")  # an overlay owns only the servers at the top
        for name, spec in servers(state, "mcpServers").items():
            add(name, spec, path, "All repositories", scope="user")
        installed = table(data(config / "plugins/installed_plugins.json"), "plugins")
        for plugin, on in table(settings, "enabledPlugins").items():
            entry = installed.get(plugin)
            if on and isinstance(entry, list) and entry and isinstance(entry[0], dict) and entry[0].get("installPath"):
                for name, spec, source in plugin_servers(Path(entry[0]["installPath"]), ".claude-plugin"):
                    add(f"plugin:{plugin.split('@')[0]}:{name}", spec, source, f"Plugin {plugin}", why={"remove": PLUGIN})
        for name in dict.fromkeys(name if name.startswith("claude.ai ") else f"claude.ai {name}" for name in strings(state.get("claudeAiMcpEverConnected"))):
            site = next((site for known, site in SITES.items() if re.match(known, name[len("claude.ai "):], re.IGNORECASE)), "")
            entry = self.server(name, {"url": "https://claude.ai"}, path, "", "Connector of claude.ai", managed="", site=site, icon=saved_icon(f"https://{site}/") if site else "")
            entry["why"] = {"switch": CLAUDE_SWITCH, "remove": "You can remove a connector only at claude.ai.", "logout": "You can sign out of a connector only at claude.ai."}
            if name in off:
                entry.update(on=False, note="Off in this repository")
            if name in waits:
                entry["auth"] = "needed"
            found.append(entry)
        return found

    def codex(self, config):
        path = config / "config.toml"
        options = data(path)
        if options is None:
            raise Failed(no_read(path))
        self.stores[config] = options.get("mcp_oauth_credentials_store")
        found = []
        for name, spec in servers(options, "mcp_servers").items():
            found.append(self.codex_server(config, name, spec, path, "All repositories", scope="user"))
        for plugin, choice in table(options, "plugins").items():
            if not table(choice).get("enabled"):
                continue
            short_name, _, market = plugin.partition("@")
            versions = sorted((config / "plugins/cache" / market / short_name).glob("*/"), key=lambda entry: entry.stat().st_mtime) if market else []
            for name, spec, source in plugin_servers(versions[-1], ".codex-plugin") if versions else ():
                spec = {**spec, **table(choice, "mcp_servers", name)}
                why = {"remove": PLUGIN, "switch": PLUGIN}
                found.append(self.codex_server(config, name, spec, source, f"Plugin {plugin}", why=why))
        return found

    def codex_server(self, config, name, spec, path, where, **more):
        entry = self.server(name, spec, path, "mcp_servers", where, **more)
        entry["on"] = spec.get("enabled") is not False
        if entry["auth"] == "unknown":
            entry.update(self.codex_login(config, name, link(spec)))
        return entry

    def codex_login(self, config, name, url):
        """Whether Codex saved a sign-in, and whether its accounts share it. This asks only for the entry, never for its secret.

        The Keychain entry has the name and address of the server, but not the account."""
        words = json.dumps({"type": "http", "url": url, "headers": {}}, separators=(",", ":"), ensure_ascii=False)
        key = f"{name}|" + hashlib.sha256(words.encode(errors="replace")).hexdigest()[:16]
        if key in (data(config / ".credentials.json") or {}):
            return {"auth": "saved"}
        if sys.platform != "darwin" or self.stores.get(config) == "file":
            return {}
        if key not in self.keychain:
            self.keychain[key] = run(["security", "find-generic-password", "-s", "Codex MCP Credentials", "-a", key], timeout=5).returncode == 0
        return {"shared": True, **({"auth": "saved"} if self.keychain[key] else {})}

    def agy(self, config):
        path = config / "config/mcp_config.json"
        options = data(path)
        if options is None:
            raise Failed(no_read(path))
        entries = [(name, spec, path, "All repositories", {}) for name, spec in servers(options, "mcpServers").items()]
        for plugin in SHARED["listed"](config / "config/plugins", "*/"):
            for name, spec in servers(data(plugin / "mcp_config.json"), "mcpServers").items():
                entries.append((name, spec, plugin / "mcp_config.json", f"Plugin {plugin.name}", {"remove": PLUGIN, "switch": PLUGIN}))
        return [self.agy_server(config, *entry, scope="user") for entry in entries]

    def agy_server(self, config, name, spec, path, where, why, **more):
        entry = self.server(name, spec, path, "mcpServers", where, why={**why, "login": NO_SIGN_OUT["agy"], "logout": NO_SIGN_OUT["agy"]}, **more)
        entry["on"] = not spec.get("disabled")
        if entry["auth"] == "unknown":
            saved = [data(config / place / "mcp_oauth_tokens.json") or {} for place in ("antigravity-cli", "antigravity")]
            entry["auth"] = "saved" if any(link(spec) in tokens for tokens in saved) else "unknown"
        return entry

    def grok(self, config):
        path = config / "config.toml"
        options = data(path)
        if options is None:
            raise Failed(no_read(path))
        entries = [(name, spec, path, "mcp_servers", "All repositories", "user") for name, spec in servers(options, "mcp_servers").items()]
        for vendor, place in (("claude", ".claude.json"), ("cursor", ".cursor/mcp.json")):
            if table(options, "compat", vendor).get("mcps", True):
                known = {entry[0] for entry in entries}
                entries += [(name, spec, Path.home() / place, "mcpServers", f"From {TOOLS.get(vendor, 'Cursor')}", "")
                            for name, spec in servers(cursor(Path.home() / place), "mcpServers").items() if name not in known]
        return [self.grok_server(path, options, name, spec, source, key, where, scope=scope) for name, spec, source, key, where, scope in entries]

    def grok_server(self, config, options, name, spec, path, key, where, **more):
        entry = self.server(name, spec, path, key, where, why={"logout": NO_SIGN_OUT["grok"]}, **more)
        if switch := self.managed.grok_switch(config):
            entry["why"]["switch"] = switch
        entry["on"] = spec.get("enabled") is not False and name not in strings(options.get("disabled_mcp_servers"))
        if not entry["scope"]:
            entry["why"]["remove"] = f"{short(path)} belongs to another tool. Remove the server there."
        return entry

    # ---- The repository ----------------------------------------------------------

    def repository(self, homes):
        """The servers of each file, with what each account makes of them."""
        files = []
        for name, reader, key in ((".mcp.json", "claude", "mcpServers"), (".cursor/mcp.json", "cursor", "mcpServers"), (".codex/config.toml", "codex", "mcp_servers"),
                                  (".grok/config.toml", "grok", "mcp_servers"), (".agents/mcp_config.json", "agy", "mcpServers")):
            # Claude Code also reads the folders above the repository.
            for place in (*reversed(self.top.parents), *self.chain) if reader == "claude" else self.chain:
                path = place / name
                there = is_file(path)
                if path in (Path.home() / ".cursor/mcp.json", Path.home() / ".codex/config.toml", Path.home() / ".grok/config.toml") or there is False:
                    continue
                options = None if there is None else cursor(path) if reader == "cursor" else data(path)
                inside = path.is_relative_to(self.top)
                entry = {"file": str(path.relative_to(self.top)) if inside else short(path), "path": str(path), "tool": TOOLS.get(reader, "Cursor"), "servers": [],
                         "error": "" if options is not None else no_read(path, "this file")}
                files.append(entry)
                if len(table(options, key)) > MANY:
                    entry["error"] = f"This file has more than {MANY} servers, so the others do not show."
                try:
                    entry["servers"] = self.shared(reader, path, key, options, entry["tool"], homes if inside else [home for home in homes if home[1] == "claude"])
                except ODD:
                    entry["error"] = "Workbench cannot read the servers in this file. It has an unknown form."
        return files

    def shared(self, reader, path, key, options, tool_name, homes):
        found = []
        for name, spec in list(servers(options, key).items())[:MANY]:
            item = self.server(name, spec, path, key, tool_name, scope="project")
            if reader in NO_COMMAND and not item["managed"]:
                item["why"]["remove"] = NO_COMMAND[reader]
            item["uses"] = [use for account, tool, config in homes if (use := self.use(reader, account, tool, config, name, spec, item))]
            found.append(item)
        return found

    def use(self, reader, account, tool, config, name, spec, item):
        """How an account loads this server: {account, on, note, auth, why}, or None."""
        entry = {"account": account, "on": True, "note": "", "auth": item["auth"], "why": {}}
        if tool == "claude" and reader == "claude":
            entry["why"]["switch"] = CLAUDE_SWITCH
            state = data(claude_state(config)) or {}
            entry.update(self.approval(config, state, name))
            if entry["auth"] == "unknown" and name in (data(config / "mcp-needs-auth-cache.json") or {}):
                entry["auth"] = "needed"
            if blocked := refused(data(config / "settings.json") or {}, name, spec):
                entry.update(on=False, note=blocked)
            if not entry["on"]:
                entry["why"]["login"] = "Approve the server in a session first." if entry["note"] == WAITS else entry["note"] + "."
            return entry
        if tool == "codex" and reader == "codex":
            options = data(config / "config.toml") or {}
            entry["on"] = spec.get("enabled") is not False
            entry["why"]["switch"] = NO_COMMAND["codex"]
            self.stores[config] = options.get("mcp_oauth_credentials_store")
            if not any(table(options, "projects", str(place)).get("trust_level") == "trusted" for place in (self.top, self.main)):
                entry.update(on=False, note="Codex ignores it until you trust this folder")
                entry["why"]["login"] = entry["note"] + "."
            elif entry["auth"] == "unknown":
                entry.update(self.codex_login(config, name, link(spec)))
            return entry
        if tool == "agy" and reader == "agy":
            found = self.agy_server(config, name, spec, Path(item["source"]), "", {})
            return {**entry, "on": found["on"], "auth": found["auth"], "why": {"switch": NO_COMMAND["agy"], "login": NO_SIGN_OUT["agy"], "logout": NO_SIGN_OUT["agy"]}}
        if tool == "grok" and reader in ("grok", "claude", "cursor"):
            options = data(config / "config.toml") or {}
            if reader == "cursor" and not table(options, "compat", "cursor").get("mcps", True):
                return None
            found = self.grok_server(config / "config.toml", options, name, spec, Path(item["source"]), "", "", scope="project")
            entry.update(on=found["on"], why=found["why"])
            if reader != "grok":  # its `remove` would take the server of this name from .grok/config.toml
                entry["why"]["remove"] = f"{Path(item['source']).name} belongs to another tool. Remove the server there."
            if not self.grok_trusts(config, options):
                entry.update(on=False, note="Grok ignores it until you trust this folder")
                entry["why"].update(switch=entry["note"] + ".", login=entry["note"] + ".")
            return entry
        return None

    def grok_trusts(self, config, options):
        """Grok keeps its trust by the main checkout. A folder above or below it does not count."""
        folders = table(data(config / "trusted_folders.toml"), "folders", str(self.main))
        return folders.get("trusted") is True or table(options, "folder_trust").get("enabled") is False

    def approval(self, config, state, name):
        """Claude Code asks once for each server of a .mcp.json, unless a settings file answers.

        Until the user trusts the repository, only the settings of the user can answer yes."""
        project = {}
        for place in dict.fromkeys((self.main, self.top)):
            project = {**table(state, "projects", str(place)), **project}
        user = data(config / "settings.json") or {}
        paths = dict.fromkeys((self.folder / ".claude/settings.json", *(place / ".claude/settings.local.json" for place in (self.folder, self.top, self.main))))
        files = [user, project, *(data(path) or {} for path in paths)]
        if name in strings(project.get("disabledMcpServers")):
            return {"on": False, "note": "Off in this repository"}
        if any(name in strings(file.get("disabledMcpjsonServers")) for file in files):
            return {"on": False, "note": "Rejected"}
        # The trust of a worktree is that of its main checkout.
        trusted = files if table(state, "projects", str(self.main)).get("hasTrustDialogAccepted") is True else [user]
        if any(name in strings(file.get("enabledMcpjsonServers")) or file.get("enableAllProjectMcpServers") is True for file in trusted):
            return {"on": True, "note": ""}
        return {"on": False, "note": WAITS}


def claude_state(config):
    """Claude Code keeps the state of its default folder beside it."""
    beside = config.name == ".claude" and ROOT / "accounts" not in config.parents
    return config.with_name(".claude.json") if beside else config / ".claude.json"


def strings(value):
    return [entry for entry in value if isinstance(entry, str)] if isinstance(value, list) else []


def refused(settings, name, spec):
    """Why the user's deniedMcpServers or allowedMcpServers setting of Claude Code stops this server, or ""."""

    def rules(key):
        found = settings.get(key)
        return [rule for rule in found if isinstance(rule, dict)] if isinstance(found, list) else []

    def halves(url):
        found = re.match(r"([A-Za-z][\w+.-]*://[^/?#]*)(.*)", url, re.DOTALL)
        return (found[1].lower(), found[2]) if found else ("", url)

    def reaches(rule):
        """A rule without a path is for each path of the host. The query of the address does not count, unless the rule has one."""
        (host, path), (rule_host, rule_path) = halves(link(spec)), halves(rule)
        if not rule_path:
            return fnmatch.fnmatchcase(host, rule_host)
        return any(fnmatch.fnmatchcase(host + (part or "/"), rule_host + rule_path) for part in (path, path.partition("?")[0]))

    def fits(rule, part):
        if part == "serverUrl":
            return isinstance(rule.get(part), str) and bool(link(spec)) and reaches(rule[part])
        return part in rule and rule[part] == (name if part == "serverName" else [spec.get("command"), *strings(spec.get("args"))])

    if any(fits(rule, part) for rule in rules("deniedMcpServers") for part in ("serverName", "serverUrl", "serverCommand")):
        return "Blocked by deniedMcpServers in your settings"
    if isinstance(settings.get("allowedMcpServers"), list):
        # One rule for a command or an address makes the names count no more for that kind.
        allowed, part = rules("allowedMcpServers"), "serverUrl" if link(spec) else "serverCommand"
        part = part if any(part in rule for rule in allowed) else "serverName"
        if not any(fits(rule, part) for rule in allowed):
            return "Not in allowedMcpServers in your settings"
    return ""


def plugin_servers(folder, manifest):
    """The servers of an installed plugin: name, options and file."""
    path = folder / ".mcp.json"
    inline = (data(folder / manifest / "plugin.json") or {}).get("mcpServers")
    if isinstance(inline, dict):
        return [(name, spec, folder / manifest / "plugin.json") for name, spec in servers({"all": inline}, "all").items()]
    if isinstance(inline, str):
        path = folder / inline
    if folder.resolve() not in path.resolve().parents:
        return []
    found = data(path) or {}
    return [(name, spec, path) for name, spec in (servers(found, "mcpServers") if "mcpServers" in found else servers({"all": found}, "all")).items()]


def main_checkout(top):
    """The main checkout of a worktree, by which Claude Code and Codex know the repository."""
    link_file = top / ".git"
    if not link_file.is_file():
        return top
    try:
        folder = (top / link_file.read_text(encoding="utf-8").partition("gitdir:")[2].strip()).resolve()
        common = (folder / (folder / "commondir").read_text(encoding="utf-8").strip()).resolve()
    except (OSError, ValueError, RuntimeError):  # a NUL character, or in old Python a link to itself
        return top
    return common.parent if common.name == ".git" else top


def written(config, tool, scope, top):
    """The file to which a tool adds a server."""
    if scope == "project":
        return top / (".mcp.json" if tool == "claude" else ".grok/config.toml")
    return {"claude": claude_state(config), "codex": config / "config.toml", "agy": config / "config/mcp_config.json", "grok": config / "config.toml"}[tool]


def listing(folder):
    data.cache_clear()  # the files can be different after a change
    reader, homes = Reader(folder), accounts()
    found = []
    for account, tool, config in homes:
        entry = {"id": account, "tool": tool, "name": TOOLS[tool], "shown": short(config), "servers": [], "error": "", "add": ""}
        try:
            entry["servers"] = getattr(reader, tool)(config)
        except Failed as error:
            entry["error"] = str(error)
        except ODD:
            entry["error"] = "Workbench cannot read the servers of this account. A file of it has an unknown form."
        path = written(config, tool, "user", reader.top)
        entry["add"] = reader.managed.file(path)
        found.append(entry)
    return {"repo": {"root": str(reader.top), "files": reader.repository(homes), "services": services(reader)}, "accounts": found}


# ---- Services that the repository uses through a CLI -----------------------------


def folders(top, repo):
    """The repository and the packages in it, two levels down. Another folder, such as the home, can have private ones."""
    found = [top]
    if not repo:
        return found
    for level in (top, *(top / name for name in ("apps", "packages", "services", "workers", "sites"))):
        found += [path for path in SHARED["listed"](level, "*/") if not path.name.startswith(".") and path.name != "node_modules" and not path.is_symlink()]
    return list(dict.fromkeys(found))


def ini(path, section):
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    try:
        words = "\n".join(line for line in (text(path) or "")[:65536].splitlines() if len(line) < 1000)  # old Python needs much time for long lines
        parser.read_string(words if words.lstrip().startswith("[") else f"[{section}]\n{words}")
        return {key.removeprefix("defaults."): value.strip("\"'") for key, value in parser.items(section)}
    except (configparser.Error, ValueError):
        return {}


def word(value):
    """A name from a file, if it reads like one."""
    return value if isinstance(value, str) and re.fullmatch(r"[\w@][\w .@/-]{0,80}", value) else ""


def services(reader):
    found = []

    def add(kind, name, project, path, note=""):
        shown = str(path.relative_to(reader.top)) if path.is_relative_to(reader.top) else short(path)
        found.append({"id": kind, "name": name, "project": project, "source": str(path), "shown": shown, "note": note})

    for folder in folders(reader.top, reader.repo):
        try:
            linked(folder, add)
        except ODD:  # this folder only
            pass
    projects = table(data(Path.home() / ".railway/config.json"), "projects")
    for place, project in projects.items():
        if isinstance(project, dict) and (Path(place) == reader.top or reader.top in Path(place).parents):
            add("railway", "Railway", word(project.get("name")) or word(project.get("project")), Path.home() / ".railway/config.json")
    return found


def linked(folder, add):
    """The projects that the files of one folder name."""
    project, several = folder / ".vercel/project.json", folder / ".vercel/repo.json"
    if is_file(project):
        options = data(project) or {}
        add("vercel", "Vercel", word(options.get("projectName")) or word(options.get("projectId")), project)
    elif is_file(several):
        for entry in (data(several) or {}).get("projects") or ():
            add("vercel", "Vercel", word(entry.get("name")) or word(entry.get("id")), several)
    elif is_file(folder / "vercel.json"):
        add("vercel", "Vercel", "", folder / "vercel.json", "Not linked. Run vercel link.")
    if path := next(filter(is_file, (folder / ".sentryclirc", folder / "sentry.properties")), None):
        options = ini(path, "defaults")
        add("sentry", "Sentry", "/".join(filter(None, (word(options.get("org")), word(options.get("project"))))), path)
    if path := next(filter(is_file, (folder / "wrangler.jsonc", folder / "wrangler.json", folder / "wrangler.toml")), None):
        options = (data(path) if path.suffix == ".toml" else jsonc(path)) or {}
        add("cloudflare", "Cloudflare", word(options.get("name")), path)
    path = folder / "supabase/config.toml"
    if is_file(path):
        # A reference has exactly 20 small letters. Another text could be a key, such as through a link to a private file.
        said = (text(folder / "supabase/.temp/project-ref") or "").strip()
        reference = said if re.fullmatch(r"[a-z]{20}", said) else ""
        add("supabase", "Supabase", reference, path, "" if reference else "Not linked. Run supabase link.")


WHO = {
    "vercel": ["vercel", "whoami", "--json"],
    "sentry": ["sentry", "auth", "whoami", "--json"],
    "cloudflare": ["wrangler", "whoami", "--json"],
    "railway": ["railway", "whoami", "--json"],
    # It has no command that names the account.
    "supabase": ["supabase", "projects", "list", "--output", "json"],
}


def who(kind):
    """The account of a service CLI, in words. It runs in the home folder, where no repository can change the CLI."""
    argv = WHO[kind]
    if not shutil.which(argv[0]):
        return {"account": "", "note": f"{argv[0]} is not installed"}
    done = run(argv, Path.home(), timeout=30)
    try:
        found = json.loads(done.stdout)
    except ValueError:
        found = None
    if done.returncode == 0 and isinstance(found, dict) and found.get("loggedIn") is not False:
        user = found.get("user") if isinstance(found.get("user"), dict) else found
        name = next((user[key] for key in ("email", "username", "name") if isinstance(user.get(key), str) and user[key]), "")
        team = found["team"].get("slug") if isinstance(found.get("team"), dict) else ""
        return {"account": " · ".join(filter(None, (clean(name), word(team)))) or "Signed in", "note": ""}
    if done.returncode == 0 and found is not None and not isinstance(found, dict):
        return {"account": "Signed in", "note": ""}
    said = done.stdout + done.stderr
    if isinstance(found, dict) or re.search(r"(?i)not (logged|authenticated|signed)|unauthori[sz]ed|log ?in|access token", said):
        return {"account": "", "note": "Not signed in"}
    return {"account": "", "note": done.own.partition(" in ")[0].rstrip(".") or f"{argv[0]} stopped with an error"}


# ---- Checks and changes ----------------------------------------------------------


STATES = (("connected", r"Connected\b"), ("needed", r"Needs authentication"), ("failed", r"Failed to connect|Connection error"), ("pending", r"Pending approval"),
          ("rejected", r"Rejected"), ("off", r"Disabled"), ("unchecked", r"Not checked"))


def loaded(found, account):
    """All servers that an account can load here, from its own files and from those of the repository."""
    own = [server for entry in found["accounts"] if entry["id"] == account for server in entry["servers"]]
    return own + [server for file in found["repo"]["files"] for server in file["servers"] if any(use["account"] == account for use in server["uses"])]


def check(account, tool, folder):
    """The state of each server by the tool's own check: {name: state}."""
    names = Counter(server["name"] for server in loaded(listing(folder), account))
    states = CHECKS[tool](account, folder, names)
    # The answer has only names, so it cannot say which of two servers with one name it means.
    return {name: state for name, state in states.items() if names[name] < 2}


def claude_check(account, folder, names):
    done = run(helper(account, "mcp", "list"), folder, timeout=90)
    found, known, lines = {}, sorted(names, key=len, reverse=True), Counter()
    for line in map(plain, done.stdout.splitlines()):
        # A name of a repository can have ": " and the words of a state in it, so the longest name counts.
        name = next((name for name in known if line.startswith(f"{name}: ")), "")
        lines[name] += 1
        # An argument can have the words of a state too, so the last one in the line counts.
        states = [(match.start(), code) for code, pattern in STATES for match in re.finditer(rf" - \W{{0,4}}(?:{pattern})", line[len(name) + 2:])]
        if name and states:
            found[name] = max(states)[1]
    if done.returncode or (not found and names and "No MCP servers" not in done.stdout):
        raise stopped(done, account, folder, "list")
    # The list does not have all names of a very long file, so another line can begin with this name.
    return {name: code for name, code in found.items() if lines[name] == 1}


def codex_check(account, folder, _names):
    done = run(helper(account, "mcp", "list", "--json"), folder, timeout=90)
    codes = {"o_auth": "saved", "oauth": "saved", "not_logged_in": "needed", "bearer_token": "key", "unsupported": "none"}
    states = {}
    try:
        for row in json.loads(done.stdout):
            code = codes.get(row.get("auth_status"), "unknown")
            # Codex asks only if the address has a sign-in. It does not count a key in another header.
            if code == "needed" and any(table(row, "transport").get(part) for part in KEYS):
                code = "unknown"
            states[row["name"]] = code if row.get("enabled") else "off"
    except (ValueError, KeyError, TypeError, AttributeError):
        raise stopped(done, account, folder, "list", "--json") from None
    return states


def grok_check(account, folder, _names):
    done = run(helper(account, "mcp", "doctor", "--json"), folder, timeout=90)
    try:
        return {row["name"]: grok_state(row) for row in json.loads(done.stdout)["servers"]}
    except (ValueError, KeyError, TypeError, AttributeError):
        raise stopped(done, account, folder, "doctor") from None


def agy_check(_account, _folder, _names):
    raise Failed("Antigravity has no command that checks a connection.")


CHECKS = {"claude": claude_check, "codex": codex_check, "grok": grok_check, "agy": agy_check}


def grok_state(row):
    labels = {entry.get("label", ""): entry.get("passed") for entry in row.get("checks", []) if isinstance(entry, dict)}
    for label, code in (("disabled in config", "off"), ("folder untrusted", "untrusted"), ("needs sign-in", "needed")):
        if labels.get(label) is False:
            return code
    # An empty list of tools is no failure of the connection.
    return "connected" if row.get("healthy") or labels.get("handshake OK") else "failed"


def codex_write(account, folder, name, on):
    """Set `enabled` with the config method of Codex, which keeps the rest of the file."""
    request = [{"id": 0, "method": "initialize", "params": {"clientInfo": {"name": "herdr-workbench", "version": "1"}}}, {"method": "initialized"},
               {"id": 1, "method": "config/value/write", "params": {"keyPath": f"mcp_servers.{name}.enabled", "value": on, "mergeStrategy": "replace"}}]
    process = subprocess.Popen(helper(account, "app-server"), cwd=folder, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, start_new_session=True)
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
    if tool == "claude":
        return ["add", "--scope", scope, "--transport", "http", name, url] if url else ["add", "--scope", scope, name, "--", *words]
    if tool == "codex":
        return ["add", name, "--url", url] if url else ["add", name, "--", *words]
    if tool == "grok":
        return ["add", "--scope", scope, "--transport", "http", name, url] if url else ["add", "--scope", scope, name, "--", *words]
    return ["add", "--type", "http", name, url] if url else ["add", name, "--", *words]


def find(found, account, name, scope, source=""):
    """The server in a list, or None. Two files can have the same name, so the panel also gives the file."""
    if scope == "project":
        # Grok also loads the files of other tools, so its own file comes first.
        files = sorted(found["repo"]["files"], key=lambda file: file["tool"] != TOOLS[account.split("-", 1)[0]])
        for server in (server for file in files if source in ("", file["path"]) for server in file["servers"] if server["name"] == name):
            for use in server["uses"]:
                if use["account"] == account:
                    return {**server, **use, "why": {**server["why"], **use["why"]}}
        return None
    rows = next((entry["servers"] for entry in found["accounts"] if entry["id"] == account), [])
    return next((server for server in rows if server["name"] == name and scope in ("", server["scope"]) and source in ("", server["source"])), None)


SCOPES = {"claude": ("user", "local", "project"), "grok": ("user", "project"), "codex": ("user",), "agy": ("user",)}


def plan(account, tool, folder, action, rest):
    """The arguments of the tool for this change and the folder to run it in, after the checks that the panel also makes."""
    found = listing(folder)
    if action == "add":
        return plan_add(account, tool, folder, found, *rest)
    name, *place_of = rest
    server = find(found, account, name, *(place_of or [""]))
    if not server:
        raise Failed(f"{name} is not there any more.")
    if name.startswith("-"):
        raise Failed("A command cannot take a name that starts with -.")
    reason = server["why"].get("switch" if action in ("on", "off") else action)
    if reason:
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
        raise Failed(f"Two servers of this account have the name {name}, and {TOOLS[tool]} would choose one. Remove or rename the other one first.")
    return [action, name], folder if action == "login" else where


def target_file(account, tool, scope, top):
    return written(next(config for entry, _, config in accounts() if entry == account), tool, scope, top)


def plan_add(account, tool, folder, found, name, scope, target):
    if not NAME.fullmatch(name):
        raise Failed("Use up to 64 letters, digits, - or _ for the name. Start with a letter or _.")
    if scope not in SCOPES[tool]:
        raise Failed(f"{TOOLS[tool]} has no command that adds a server there.")
    reader = Reader(folder)
    path = target_file(account, tool, scope, reader.top)
    if error := next((entry["error"] for entry in found["accounts"] if entry["id"] == account), ""):
        raise Failed(error)
    if data(path) is None:
        raise Failed(no_read(path))
    # The same name in another file, such as one above the repository, is no reason to stop.
    if find(found, account, name, scope, str(path)):
        raise Failed(f"{name} already exists there.")
    if stop := reader.managed.file(path):
        raise Failed(stop)
    if source := reader.managed.server(path, "" if scope == "local" else "mcp_servers" if path.suffix == ".toml" else "mcpServers", name)[0]:
        raise Failed(f"chezmoi manages this server. Change it in {short(Path(source))}.")
    # Claude Code and Grok write the file of a repository in the current folder. Claude Code can also keep a `local` server by that folder.
    return add_args(tool, name, scope, target), reader.top if scope in ("project", "local") else folder


def home_of(server, folder):
    """The folder of the file that has the server, because `remove` looks only in its own. A `local` one belongs to the top folder."""
    if server["scope"] == "local":
        return parents(folder)[0][0]
    if server["scope"] != "project":
        return folder
    path = Path(server["source"])
    # .mcp.json is in the folder itself, and the others in a folder such as .grok in it.
    return path.parent if path.name == ".mcp.json" else path.parent.parent


def change(account, tool, folder, action, rest):
    args, where = plan(account, tool, folder, action, rest)
    if action == "add" and tool == "codex" and args[2] == "--url":
        raise Failed("Codex can start a sign-in at once, so it needs a terminal.")
    if tool == "codex" and action in ("on", "off"):
        codex_write(account, folder, rest[0], action == "on")
    else:
        done = run(helper(account, "mcp", *args), where, timeout=90)
        if done.returncode:
            raise stopped(done, account, where, *args)
    if action == "logout":  # no file says if it worked
        return
    # Some tools report success also when they changed nothing.
    place = [*rest[:2], str(target_file(account, tool, rest[1], parents(folder)[0][0]))] if action == "add" else rest if len(rest) > 1 else [rest[0], ""]
    server = find(listing(folder), account, *place)
    done = {"add": server, "remove": not server, "on": server and server["on"], "off": server and not server["on"]}[action]
    if not done:
        raise Failed(f"{TOOLS[tool]} reported no error, but the file did not change.")


def terminal(account, tool, folder, action, rest):
    """Run the tool for the user, who signs in with the browser."""
    try:
        args, where = plan(account, tool, folder, action, rest)
    except Failed as error:
        input(f"{error}\n\nPress Enter to close.")  # the terminal closes with this program
        return 1
    print(f"{TOOLS[tool]}, account {account}: {'sign in to' if action == 'login' else 'add'} {rest[0]}\n", flush=True)
    done = subprocess.run(helper(account, "mcp", *args), cwd=where, check=False)
    if done.returncode:
        more = " If Grok says that its background service keeps the sign-ins, use the /mcps screen in a session." if tool == "grok" else ""
        input(f"\nThis did not finish.{more} Press Enter to close.")
    return done.returncode


ACTIONS = {"add": (3,), **dict.fromkeys(("remove", "on", "off", "logout", "login"), (1, 2, 3))}


def main(args):
    usage = __doc__.split("\n\n")[1]
    mode, rest = (args[0], args[1:]) if args else ("", [])
    # A folder can have a character that joins two letters or emoji, but nothing else can.
    paths = {1} if mode in ("list", "services") else {2, 6} if args[3:4] != ["add"] else {2}
    if any(re.search(r"[\x00-\x1f\x7f]", arg) if i in paths else plain(arg) != arg for i, arg in enumerate(args)):
        raise Failed("Control characters are not allowed.")
    if mode in ("list", "services") and len(rest) == 1 and os.path.isabs(rest[0]):
        folder = Path(os.path.realpath(rest[0]))
        if mode == "list":
            return listing(folder)
        return {kind: who(kind) for kind in dict.fromkeys(entry["id"] for entry in services(Reader(folder)))}
    if mode == "icons" and 0 < len(rest) <= 20 and all(HOST.fullmatch(host) for host in rest):
        return icons(rest)
    if mode in ("check", "change", "terminal") and len(rest) >= 2 and os.path.isabs(rest[1]):
        account, folder, tool = rest[0], Path(os.path.realpath(rest[1])), rest[0].split("-", 1)[0]
        if account not in [entry[0] for entry in accounts()]:
            raise Failed(f"{clean(account, 60)} is not connected.")
        if mode == "check" and len(rest) == 2:
            return check(account, tool, folder)
        action, values = (rest[2], rest[3:]) if len(rest) > 3 else ("", [])
        count = ACTIONS.get(action, ())
        allowed = ("login", "add") if mode == "terminal" else ("add", "remove", "on", "off", "logout")
        if action in allowed and len(values) in count:
            if mode == "terminal":
                sys.exit(terminal(account, tool, folder, action, values))
            change(account, tool, folder, action, values)
            return {}
    sys.exit(usage)


if __name__ == "__main__":
    # A file can have half a character, which no output can have.
    sys.stdout.reconfigure(errors="replace")
    try:
        print(json.dumps(main(sys.argv[1:]), ensure_ascii=False))
    except Failed as error:
        sys.exit(str(error))
    except OSError:  # its text could have more than a path
        sys.exit("Workbench cannot read this folder.")
