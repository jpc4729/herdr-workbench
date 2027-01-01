"""What a row can show of a server, and whether the form can add that to another account. No key can be in it."""

import hashlib
import ipaddress
import json
import os
import re
import unicodedata
from urllib.parse import urlsplit

from workbench.root import APP

from .files import is_file

RUNNERS = {"npx", "bunx", "pnpx", "pnpm", "yarn", "bun", "npm", "uvx", "uv", "pipx"}
ALONE = {"npx", "bunx", "pnpx", "uvx"}  # the others need a word before the package, such as `dlx`
RUNS = {"-y", "--yes", "-q", "--quiet", "--bun", "dlx", "x", "exec", "run", "tool"}
HOST = re.compile(r"(?=.{4,250}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]")  # with .png, a longer one is no file name
ICONS = "data/workbench-connections"  # in the app home, because the app draws only the pictures in it


def plain(words):
    """Without the characters that a screen does not show, or that a terminal acts on."""
    return "".join("\ufffd" if unicodedata.category(letter) in ("Cc", "Cf", "Cs", "Zl", "Zp") else letter for letter in words)


def clean(words, most=80):
    """A name in one line, without a part that could be a key."""
    line = next((line.strip() for line in words.splitlines() if line.strip()), "")
    line = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", line)
    return re.sub(r"(?=\S*\d)(?=\S*[A-Za-z])[A-Za-z0-9_+/=-]{20,}", "…", line)[:most]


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
        return "an address that is not valid", False
    if not host or "$" in host:
        return "an address from a variable", False
    # In an address with a mistake, a password can be where the host should be.
    if not (HOST.fullmatch(host) or host == "localhost" or is_ip(host)):
        return "an address on your network", False
    host = f"[{host}]" if ":" in host else host
    path = [part if re.fullmatch(r"[a-z][a-z._-]{0,23}|v\d{1,2}", part) else "…" for part in parts.path.split("/") if part]
    return "/".join([f"{host}:{port}" if port else host, *path]), "…" not in path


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
        return "a program", False
    if program in RUNNERS:
        for arg in args if isinstance(args, list) else ():
            if not isinstance(arg, str):
                break
            if arg in RUNS:
                continue
            if re.fullmatch(r"(@[a-z0-9][\w.-]{0,40}/)?[a-z][a-z0-9._-]{0,60}(@[\w.^~-]{1,20})?", arg):
                return f"{program} {arg}", program in ALONE
            break
    return program, False


def link(spec):
    return next((spec[key] for key in ("url", "serverUrl", "httpUrl") if isinstance(spec.get(key), str)), "")


def version(spec):
    """A short number that changes with each option. It is too short to find an option from it."""
    return hashlib.sha256(json.dumps(spec, sort_keys=True, default=str).encode(errors="replace")).hexdigest()[:8]


def saved_icon(url):
    """The saved icon of the host, relative to the app home, or ""."""
    try:
        host = urlsplit(url).hostname or ""
    except ValueError:
        return ""
    path = f"{ICONS}/{host}.png"
    return path if HOST.fullmatch(host) and (APP / path).is_file() else ""
