"""What the Python tests share: a temporary install with the real launcher, its accounts, and fake programs.

A test imports it after `sys.path.append(<the folder of this file>)`, because -I leaves that folder out.
"""

import os
import shlex
import shutil
import sys
from pathlib import Path

CLI = Path(__file__).resolve().parents[2]
# The Python of Xcode has no compiled standard library and cannot save one, so without a cache each start takes 0.1 s more.
CACHED = ["-X", f"pycache_prefix={CLI / 'target/python-cache'}"]
PYTHON = [sys.executable, "-I", *CACHED]


def program(path, code):
    """Make a program from Python code. The shell starts it, so a path can have spaces, and Python skips that line."""
    words = " ".join(f'"{word}"' for word in ("exec", *PYTHON, "$0", "$@"))
    path.write_text(f"#!/bin/sh\n{words}\n{code}")
    path.chmod(0o700)
    return path


def starts(path, *command):
    """Make a program that starts this command, with the arguments of the program after it."""
    path.write_text(f'#!/bin/sh\nexec {shlex.join(map(str, command))} "$@"\n')
    path.chmod(0o700)
    return path


def python3(folder):
    """Put this Python on the PATH, for the helpers that the launcher starts."""
    starts(folder / "python3", sys.executable, *CACHED)


def account(root, name):
    """Make a connected account and give the folder of its tool."""
    tool = name.partition("-")[0]
    home = root / "accounts" / name
    config = home / (".gemini" if tool == "agy" else "." + tool)
    config.mkdir(parents=True, exist_ok=True)
    (root / ".workbench-root").touch(mode=0o600)
    (home / ".ready").write_text("agy@example.com" if tool == "agy" else "")
    if tool in ("codex", "grok"):
        (config / "auth.json").write_text("{}")
    if tool == "codex":
        (config / "config.toml").write_text('cli_auth_credentials_store = "file"\n')
    return config


def launcher(bin_dir):
    """Put the launcher and its Rust program in this folder."""
    bin_dir.mkdir(parents=True, exist_ok=True)
    Path(shutil.copy(CLI.parent / "bin/workbench", bin_dir)).chmod(0o700)
    core = CLI / "target/release/workbench"
    try:
        # Not a symlink: Linux would follow it to the helpers of the checkout. Not a copy: macOS checks each new one.
        os.link(core, bin_dir / "workbench-core")
    except OSError:
        shutil.copy(core, bin_dir / "workbench-core")


def install(root, *accounts):
    """Make an install with these accounts and give its bin folder."""
    os.umask(0o077)
    launcher(root / "bin")
    (root / ".workbench-root").touch()
    for name in accounts:
        account(root, name)
    return root / "bin"
