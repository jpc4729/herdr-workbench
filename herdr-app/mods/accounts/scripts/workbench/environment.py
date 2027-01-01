"""The environment of a tool, without the login of another account or the paths of the window."""

import os
import re
from pathlib import Path

from .records import CONTROL, private_dir
from .root import APP, ROOT
from .sharpen import FOLDER
from .tools import TOOLS

PROVIDER = ("AGY_", "ANTHROPIC_", "ANTIGRAVITY_", "CLAUDE", "CODEX_", "GEMINI_",
            "GROK_", "HERD_", "OPENAI_", "WORKBENCH_", "XAI_")


def linked_parent(path):
    # Keep internal slashes verbatim. Only trim
    # redundant separators and dot components around the final folder.
    def trim(value):
        value = value.rstrip("/")
        while value.endswith("/."):
            value = value[:-2].rstrip("/")
        return value or "/"

    return trim(os.path.dirname(trim(path)))


def environment(account, check=False):
    """A check does not make the temporary folder of the account."""
    config, linked, env = account.config, account.linked, {}
    window = tuple(ROOT / part for part in ("cache", "config", "data", "state"))
    for key, value in os.environ.items():
        if key.startswith(PROVIDER) or key in ("GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS") or CONTROL.search(key):
            continue
        # A shell may have derived other paths from the separate window's XDG folders.
        if value.startswith("/"):
            path = Path(value)
            folder = key.startswith("XDG_") or key in ("TEMP", "TMP", "TMPDIR")
            derived = not key.startswith("HC_") and any(path.is_relative_to(p) for p in window)
            if derived or (folder and path.is_relative_to(ROOT)):
                value = os.environ.get("WORKBENCH_USER_" + key)
                if value is None:
                    continue
        env[key] = value

    if linked and config.name:
        env["HOME"] = linked_parent(linked)
    # The Keychain entry of the default folder of Claude Code requires this variable to be absent.
    if account.tool != "claude" or not linked or config.name != ".claude":
        env[TOOLS[account.tool].variable] = linked or str(config)
    if account.tool == "agy" and not linked:
        env.update(private_home(account.home, check))
    env["HERDR_APP_HOME"] = str(APP)
    env["PWD"] = os.getcwd()
    return env


def private_home(home, check):
    """Only its own HOME separates a second Antigravity login."""
    tmp = home / "tmp"
    if not check:
        private_dir(tmp, create=True)
    folders = {"HOME": home, "XDG_CONFIG_HOME": home / ".config", "XDG_CACHE_HOME": home / ".cache",
               "XDG_DATA_HOME": home / ".local/share", "XDG_STATE_HOME": home / ".local/state",
               "XDG_RUNTIME_DIR": tmp, "TMPDIR": tmp, "TMP": tmp, "TEMP": tmp}
    return {**{key: str(path) for key, path in folders.items()}, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE": "1"}


def add_draft_editor(env, tool):
    """Sharpen gets the text of the input box through the editor of the tool. The user's own one stays beside it."""
    editor, first = FOLDER / "workbench-editor", TOOLS[tool].editor
    if not editor.is_file():
        return
    for key in ("VISUAL", "EDITOR"):
        old = "WORKBENCH_USER_" + key
        own = os.environ.get(key)
        if os.path.basename(own or "") == editor.name:  # this start is in such a session
            own = os.environ.get(old)
        elif key != first:
            continue
        if own is not None:
            env[old] = own
    env[first] = str(editor)
    # The tools split the value at a space. Then they get only the name, and its folder is first on the PATH.
    if re.search(r"""[\s'"\\$`]""", str(editor)):
        env[first] = editor.name
        env["PATH"] = f"{FOLDER}{os.pathsep}{env['PATH']}"
