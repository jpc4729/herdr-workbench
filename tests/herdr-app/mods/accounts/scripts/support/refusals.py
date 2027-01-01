"""What no program may start: how to break a home with one account of each tool, and the commands that must refuse it."""

import os
import shutil
from contextlib import contextmanager

from home import EMAIL, FOLDERS, SESSION, SIGNED_IN

STARTS = [("start",), ("resume", SESSION), ("herd", "task"), ("check-start",)]
# What uses the login of Antigravity, which can change under the account.
LOGINS = [*STARTS, ("ready",), ("status",), ("refresh",), ("sharpen", "--models")]
EVERY = [*STARTS, ("ready",), ("status",), ("refresh",), ("sharpen", "--models"), ("mcp", "list")]


@contextmanager
def broken(f, change, tool):
    """The home after a change, which is undone at the end."""
    folder = f.home.parent
    saved = folder.with_name(folder.name + "-saved")
    shutil.copytree(folder, saved, symlinks=True)
    try:
        change(f, f.accounts / f"{tool}-default")
        yield
    finally:
        shutil.rmtree(folder)
        saved.rename(folder)


def linked_to(target):
    def change(f, account):
        shutil.rmtree(account / FOLDERS[account.name.partition("-")[0]])
        (account / ".linked").write_text(target)
    return change


def write(path, text):
    return lambda f, account: (account / path).write_text(text)


def mode(path, bits):
    return lambda f, account: (account / path).chmod(bits)


def link(path, target="/nowhere"):
    def change(f, account):
        path_ = account / path
        path_.parent.mkdir(parents=True, exist_ok=True)
        path_.unlink(missing_ok=True)
        path_.symlink_to(target)
    return change


def hard_link(path):
    return lambda f, account: os.link(account / path, f.home / "second-name")


def remove(path):
    return lambda f, account: (account / path).unlink()


def fifo(path):
    def change(f, account):
        (account / path).unlink()
        os.mkfifo(account / path)
    return change


def says(words, code=0):
    return lambda f, account: f.agy_says(words, code)


def slow(f, account):
    (f.tools / "agy").write_text("#!/bin/sh\nexec /bin/sleep 20\n")


def rename(f, account):
    account.rename(account.with_name(account.name.capitalize()))


def linked_mode(f, account):
    folder = f.home / "own-codex"
    shutil.copytree(account / ".codex", folder)
    folder.chmod(0o777)
    linked_to(str(folder))(f, account)


def without(tool):
    return lambda f, account: (f.tools / tool).unlink()


def plugin(target):
    def change(f, account):
        folder = account / ".codex/plugins/cache"
        folder.mkdir(parents=True)
        if target:
            (folder / "workbench").symlink_to(target if target != "home" else f.home)
        else:
            (folder / "workbench").mkdir()
    return change


def locked_plugins(f, account):
    (account / ".codex/plugins").mkdir(mode=0o500)


def started(change):
    def make(f, account):
        folder = f.root / "state/workbench/started"
        folder.mkdir(parents=True)
        change(folder, f)
    return make


def swapped(folder, f):
    folder.rmdir()
    folder.symlink_to(f.home)


def root_file(name, text, bits=0o600):
    def change(f, account):
        (f.root / name).write_text(text)
        (f.root / name).chmod(bits)
    return change


def missing_need(f, account):
    (f.root / "setup/need.md").unlink()


# The tool, the change and the commands.
REFUSALS = [
    # The account.
    *[(tool, change, EVERY) for tool in ("codex", "grok") for change in (
        write(".pending", ""), write(".removed", ""), write(".removing", ""), write(".ready", "x"), remove(".ready"),
        mode(".ready", 0o644), link(".ready"), hard_link(".ready"), mode("", 0o755), link("tmp"),
        remove(f".{tool}/auth.json"), mode(f".{tool}/auth.json", 0o644), link(f".{tool}/auth.json"),
        hard_link(f".{tool}/auth.json"), fifo(f".{tool}/auth.json"), mode(f".{tool}", 0o755), link(f".{tool}/any"),
        link("any"), link(".local/share"), link(".local/state"), link(".cache/workbench"), link(".cache/workbench-limits"),
        write(".linked", "relative"), linked_to("/a\tb"), linked_to("/nowhere"))],
    ("codex", rename, EVERY),
    ("codex", linked_mode, EVERY),
    ("codex", remove(".codex/config.toml"), EVERY),
    *[("codex", write(".codex/config.toml", text), EVERY) for text in (
        "", "secret", 'cli_auth_credentials_store = "keyring"\n', 'cli_auth_credentials_store = "keyring" # "file"\n',
        '[other]\ncli_auth_credentials_store = "file"\n', 'other.cli_auth_credentials_store = "file"\n',
        '# cli_auth_credentials_store = "file"\n', 'a = """\ncli_auth_credentials_store = "file"\n"""\n',
        "a = '''\n''' # '''\ncli_auth_credentials_store = 'auto' # '''\n", 'cli_auth_credentials_store = ["file"]\n',
        'cli_auth_credentials_store = "file"\ncli_auth_credentials_store = "keyring"\n',
        'cli_auth_credentials_store = "file"\n"cli_auth_credentials\\u005fstore" = "keyring"\n',
        'cli_auth_credentials_store = "file" secret\n', 'secret = "\ncli_auth_credentials_store = "file"\n')],
    *[("agy", write(".ready", text), EVERY) for text in ("", "agy", "a@b@c", f"{EMAIL}\n", "a b@c", "a@" + "b" * 16384)],
    # The login of Antigravity.
    *[("agy", says(*words), LOGINS) for words in (
        (SIGNED_IN.replace("agy@", "other@"),), ("Not signed in.", 1), ("Signed in",), (SIGNED_IN, 2), (SIGNED_IN[:-1],),
        (SIGNED_IN.replace("agy@", "agy@@"),), (f"{SIGNED_IN}\n{SIGNED_IN}",), (f"{SIGNED_IN}\n{'.' * 16384}\n",))],
    ("agy", slow, [("ready",)]),
    # The setup and the options.
    # A start makes a file of the setup that is gone, so the check before it does not refuse.
    *[(tool, change, [what for what in STARTS if what != ("check-start",)])
      for tool in FOLDERS for change in (without(tool), missing_need)],
    *[("grok", root_file("setup/grok.json", text), STARTS) for text in ("secret", "{}", '{"args": "secret"}')],
    *[("grok", write("options.json", text), [("start",), ("resume", SESSION), ("check-start",)])
      for text in ("secret", '"secret"', "null", "[1]", '[""]', '["a\\nb"]')],
    *[("codex", plugin(target), STARTS) for target in ("home", "relative", None)],
    ("codex", locked_plugins, STARTS),
    *[("codex", started(change), [("check-start",)]) for change in (lambda folder, f: folder.chmod(0o755), swapped)],
    # The root.
    *[("grok", root_file("setup.json", text), EVERY) for text in ("secret", '{"projects": "secret"}', '{"projects": "/a\\tb"}')],
    ("grok", root_file("setup.json", "{}", 0o644), EVERY),
    ("grok", root_file(".workbench-root", "x"), EVERY),
    ("grok", lambda f, account: f.root.chmod(0o755), EVERY),
    ("grok", lambda f, account: f.accounts.chmod(0o755), EVERY),
    # The actions.
    ("claude", lambda f, account: None, [("read",), ("accounts",), ("export", SESSION), ("app-server",),
                                         ("unknown",), ("status", "x"), ("ready", "x"), ("check-start", "x"), ("mcp",), ("sharpen",)]),
    ("codex", lambda f, account: None, [("resume", "--bad"), ("resume",), ("export", SESSION), ("app-server", "x"), ("exec", "codex"), ("read", "x")]),
    ("grok", lambda f, account: None, [("export", "--bad"), ("export",), ("app-server",)]),
]
