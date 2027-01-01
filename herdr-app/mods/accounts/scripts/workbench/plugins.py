"""Install the plugins of a new Claude account. Its settings can turn one on, but Claude Code loads only installed ones."""

import subprocess
import sys

from .environment import environment
from .helper import CLAUDE_USAGE
from .records import parse_json
from .tools import find


def wanted(config):
    try:
        plugins = parse_json((config / "settings.json").read_text("utf-8"))["enabledPlugins"]
        return [name for name, on in plugins.items() if on is not False and not name.endswith("@builtin")]
    except (OSError, ValueError, OverflowError, RecursionError, KeyError, TypeError, AttributeError):
        return []


def install(account):
    """False if one of them is not installed. The account works without them, so that only warns."""
    names = wanted(account.config)
    if not names:
        return True
    print("Installing the plugins of your settings. The account already works if you stop this.", flush=True)
    env = {**environment(account), "PWD": str(account.home), "CLAUDE_CODE_SYNC_PLUGIN_INSTALL": "1"}
    program = find("claude", env.get("PATH", ""))

    def run(*args):
        return subprocess.run([program, *args], cwd=account.home, env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False).returncode == 0

    # Adds the marketplaces that the settings name. /usage asks no model.
    run(*CLAUDE_USAGE, "user")
    failed = [name for name in names if not run("plugin", "install", name, "--scope", "user")]
    for name in failed:
        print(f"Could not install {name}. Try it with /plugin in a session.", file=sys.stderr)
    return not failed
