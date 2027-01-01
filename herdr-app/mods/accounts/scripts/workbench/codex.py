"""What only Codex needs: where it keeps the login, its plugin and its rules."""

import json
import os
from contextlib import suppress
from pathlib import Path

from .codex_config import top_strings
from .root import ROOT, check_writable


def check_storage(config):
    # With another storage, all accounts would share the login in the system keyring.
    data = record_of_tool(config / "config.toml")
    if data is None or top_strings(data).get("cli_auth_credentials_store") != "file":
        raise ValueError("Codex must use file storage for credentials")


def record_of_tool(path):
    """A file that the user or the tool made, so its mode can be any. The caller checked its folder for links."""
    try:
        return path.read_bytes()
    except FileNotFoundError:
        return None


def link_plugin(account, check):
    """Codex loads a plugin only from its own home. The link does nothing in a session that Workbench did not start."""
    link, target = account.config / "plugins/cache/workbench", ROOT / "setup/codex"
    try:
        found = Path(os.readlink(link))
    except FileNotFoundError:
        found = None
    except OSError:
        raise ValueError(f"{link} is not a link. Move it away to load the Workbench skills") from None
    if found == target:
        return
    if found and (not found.is_absolute() or found.exists()):
        raise ValueError(f"{link} is a link to another place, such as a second Workbench. "
                         "Move it away to load the Workbench skills")
    check_writable(link.parent)
    if not check:
        if found:  # A removed install left it.
            link.unlink(missing_ok=True)
        link.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with suppress(FileExistsError):  # Another session can start at the same time.
            link.symlink_to(target)


def rules_args(account, parts):
    """An option replaces the value of config.toml, so keep the text of the user."""
    rules = "\n\n".join(filter(None, parts))
    if not rules:
        return []
    own = top_strings(record_of_tool(account.config / "config.toml") or b"").get("developer_instructions", "").strip()
    if own and own not in rules:
        rules = f"{own}\n\n{rules}"
    # A JSON string is also a TOML string.
    return ["-c", f"developer_instructions={json.dumps(rules, ensure_ascii=False)}"]


def session_args(options):
    args = ["--no-daemon"] if os.environ.get("HERDR_ENV") or os.environ.get("HC_TERMINAL_ID") else []
    # A saved session can override the approval setting in config.toml. The options of the user can set it too.
    return args if options else [*args, "--ask-for-approval=on-request"]
