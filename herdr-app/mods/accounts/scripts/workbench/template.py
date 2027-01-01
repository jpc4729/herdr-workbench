"""The settings that a new account can start with: the files in accounts/<tool> of the user's profile.

The account gets copies, because its folder has no links.
"""

import os
import stat
import sys
from collections import namedtuple
from pathlib import Path

from .codex_config import top_strings
from .questions import ask
from .records import info, parse_json
from .root import chosen_folder

# Two accounts with one login would sign each other out.
LOGINS = {".credentials.json", "auth.json", "auth-xai-subscription-token.json", "mcp_credentials.json",
          "antigravity-oauth-token", "mcp_oauth_tokens.json", "mcp-oauth-tokens.json", "mcp-oauth-tokens-v2.json",
          "oauth_creds.json", "gemini-credentials.json"}
# Claude Code takes these from its settings before the login of the account.
CLAUDE_KEYS = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN")
CODEX_STORE = "cli_auth_credentials_store"
CODEX_CONFIG = f'{CODEX_STORE} = "file"\n'.encode()

# `path` is the place in the folder of the tool.
File = namedtuple("File", "path content program")


def choose(tool):
    """The files that the new account gets, or none for the defaults of the tool.

    It asks before the account exists, so a mistake in a file leaves nothing behind. Without files it asks nothing.
    """
    profile = chosen_folder("profile")
    if profile and not profile.is_dir():
        raise ValueError(f"The profile folder {profile} in setup.json does not exist")
    folder = profile / "accounts" / tool if profile else None
    if not folder or not info(folder):
        return []
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError(f"{folder} must be a folder, not a link")
    found = sorted(read(folder, folder), key=lambda file: file.path)
    if not found:
        return []
    names = ", ".join(str(file.path) for file in found)
    if tool == "codex":
        found = keep_codex_login(found, folder)
    elif tool == "claude":
        refuse_claude_login(found, folder)
    print(f"Which settings does this new {tool} account start with?\n  1  Yours: {names}\n     from {folder}\n"
          f"  2  Vanilla: the defaults of {tool}", file=sys.stderr)
    while True:
        answer = ask("Type 1 or 2: ")
        if answer is None:
            raise ValueError("Cancelled, and no account was made")
        if answer in ("1", "2"):
            return found if answer == "1" else []


def read(folder, top):
    try:
        entries = list(folder.iterdir())
    except OSError as error:
        raise ValueError(f"Cannot read {folder}: {error.strerror}") from None
    for path in entries:
        if path.name == ".DS_Store":
            continue
        if path.is_dir() and not path.is_symlink():
            yield from read(path, top)
        else:
            yield read_file(path, path.relative_to(top))


def read_file(path, place):
    """A file can be a link, such as one to the user's dotfiles. A link to a folder could bring in a whole history."""
    try:
        data = path.stat()
        if not stat.S_ISREG(data.st_mode):
            raise ValueError(f"{path} must be a file or a link to a file")
        content = path.read_bytes()
    except OSError as error:
        raise ValueError(f"Cannot read {path}: {error.strerror}") from None
    # macOS ignores capitals in a name.
    names = {path.name.lower(), path.resolve().name.lower()}
    if names & LOGINS:
        raise ValueError(f"{path} is a login. Take it out, because each account needs its own")
    # Claude Code keeps who is signed in beside its settings.
    if ".claude.json" in names and not only_settings(content):
        raise ValueError(f"{path} must be JSON with only settings, and no oauthAccount or primaryApiKey")
    return File(place, with_home(content), bool(data.st_mode & stat.S_IXUSR))


def json_value(content):
    """An error never has a part of the file, which can hold a secret."""
    try:
        return parse_json(content.decode("utf-8-sig"))
    except (ValueError, OverflowError, RecursionError):
        raise ValueError("Invalid JSON") from None


def only_settings(content):
    try:
        state = json_value(content)
    except ValueError:
        return False
    return not isinstance(state, dict) or not {"oauthAccount", "primaryApiKey"} & state.keys()


def with_home(content):
    """Some settings take only an absolute path, which differs on each computer."""
    try:
        return content.decode().replace("@HOME@", os.environ["HOME"]).encode()
    except UnicodeDecodeError:
        return content


def refuse_claude_login(found, folder):
    for file in found:
        if str(file.path).lower() != "settings.json":
            continue
        shown = folder / file.path
        try:
            settings = json_value(file.content)
        except ValueError:
            raise ValueError(f"{shown} is not valid JSON") from None
        env = settings.get("env") if isinstance(settings, dict) else None
        for key in CLAUDE_KEYS:
            if isinstance(env, dict) and key in env:
                raise ValueError(f"{shown} sets {key} in env. Take it out, because each account needs its own login")


def keep_codex_login(found, folder):
    """Codex can save its login in a Keychain item that all its accounts share."""
    place = Path("config.toml")
    file = next((file for file in found if file.path == place), File(place, b"", False))
    try:
        store = top_strings(file.content).get(CODEX_STORE)
    except ValueError:
        raise ValueError(f"{folder / place} is not valid TOML") from None
    if store == "file":
        return found
    # First, because a line after a [table] belongs to that table. A byte order mark is valid only before it.
    content = CODEX_CONFIG + file.content.decode("utf-8-sig").encode()
    try:
        top_strings(content)
    except ValueError:  # The file has the key already.
        raise ValueError(f'{folder / place} must set {CODEX_STORE} to "file", or leave it out') from None
    return [*(other for other in found if other is not file), file._replace(content=content)]
