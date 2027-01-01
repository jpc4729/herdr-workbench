"""The rules, skills and options of a session, which the Sources mod builds in <root>/setup."""

import fcntl
import os
import sys
from collections import namedtuple
from contextlib import contextmanager

from .records import CONTROL, Fields, info, locked, open_record, parse_json, private_dir, read_json, settings_json
from .root import APP, ROOT

BUILDER = APP / "mods/workbench-sources/scripts/sources.py"
LOCK = ROOT / ".setup-lock"
FOLDER = ROOT / "setup"
Setup = namedtuple("Setup", "args needs env settings options rules")
Rules = namedtuple("Rules", "args env text skills")
NO_SETUP = Setup([], [], {}, {}, [], Rules([], {}, "", ""))


def strings(items):
    return isinstance(items, list) and all(isinstance(item, str) and "\0" not in item for item in items)


def variables(items):
    return isinstance(items, dict) and strings(list(items.values()))


def read_setup(path):
    start = read_json(path)
    rules = start["rules"]
    if not isinstance(rules, Fields) or start.repeated or rules.repeated:
        raise TypeError
    found = Setup(start["args"], start["needs"], start.get("env", {}), start.get("settings", {}), start.get("options", []),
                  Rules(rules["args"], rules["env"], rules.get("text", ""), rules.get("skills", "")))
    if (not all(map(strings, (found.args, found.needs, found.options, found.rules.args)))
            or not variables(found.env) or not variables(found.rules.env)
            or not isinstance(found.settings, dict) or not strings([found.rules.text, found.rules.skills])):
        raise TypeError
    return found


def existing(tool):
    """Read only a complete, private setup. Path would strip a trailing slash or /. from an unusable name."""
    try:
        private_dir(FOLDER)
        found = read_setup(FOLDER / f"{tool}.json")
    except (TypeError, KeyError, ValueError, OSError, RecursionError):
        raise ValueError(f"Rebuild the Workbench setup. Its part for {tool} is missing or invalid") from None
    for path in found.needs:
        if not os.path.isfile(path):
            raise FileNotFoundError(f"Rebuild the Workbench setup. {path} is missing")
    return found


def current_setup(tool):
    from session_parts.current import current

    if info(FOLDER):
        private_dir(FOLDER)
        if current() and info(FOLDER / "manifest.json") and info(FOLDER / f"{tool}.json"):
            try:
                return existing(tool)
            except FileNotFoundError:
                pass  # A generated file went missing.
    return None


@contextmanager
def setup(tool, check=False):
    """Hold the lock through exec. A check builds nothing. A shared reader must let go before it asks for an exclusive lock."""
    with open_record(LOCK) as lock:
        if lock:
            fcntl.flock(lock, fcntl.LOCK_SH)
        if not info(BUILDER):
            if any(APP.glob(".pack-????????/.workbench-pack")):
                raise ValueError("An update of Workbench did not finish. Run scripts/pack-layout again")
            yield NO_SETUP
            return
        if not (BUILDER.parent / "session_parts/current.py").is_file():
            raise ValueError("The Workbench Sources mod is incomplete")
        if str(BUILDER.parent) not in sys.path:
            sys.path.append(str(BUILDER.parent))
        if lock and (found := current_setup(tool)):
            yield found
            return
        if check:
            from session_parts.build import build
            from session_parts.profile import choices

            options = build(None, choices())
            yield NO_SETUP._replace(options=options.get(tool, []))
            return

    with locked(LOCK):
        # A second start can have built it while this one waited.
        found = current_setup(tool)
        if not found:
            from session_parts.build import replace
            from session_parts.profile import choices

            replace(choices(), False)
            found = existing(tool)
        yield found


def add_setup(env, account, found, *, worker=False, check=False):
    """The arguments before the options. Only a main session gets the rules: the brief of a worker has what it needs."""
    if found is NO_SETUP:
        return []
    args = list(found.args)
    env.update(found.env)
    # Codex loads a plugin only from its own home, and nothing writes in a folder of the user. There, the rules name the skills.
    if account.tool == "codex" and not account.linked:
        from .codex import link_plugin

        link_plugin(account, check)
    if not worker:
        args += found.rules.args
        env.update(found.rules.env)
        if account.tool == "codex":
            from .codex import rules_args

            args += rules_args(account, [found.rules.text, found.rules.skills if account.linked else ""])
    from session_parts.files import CONFIG, SOURCES

    programs = SOURCES / "bin"
    env["WORKBENCH_HERD_STATE"] = os.environ.get("XDG_STATE_HOME") or str(APP.parent.parent / ".local/state")
    env["WORKBENCH_HERD_CONFIG" if worker else "WORKBENCH_MAIN_CONFIG"] = str(CONFIG)
    # The tool has the user's own config folder, so tell hc which Core runs this terminal.
    if "HC_TERMINAL_SOCKET" in os.environ:
        env["HC_SOCKET"] = os.environ["HC_TERMINAL_SOCKET"]
    if os.pathsep in str(programs):
        raise ValueError("Cannot add the Workbench folder to PATH")
    env["PATH"] = str(programs) + os.pathsep + os.environ["PATH"]
    return args


def own_options(home, defaults):
    """The options that the user wants for each session of this account, else those of the profile."""
    own = read_json(home / "options.json", defaults)
    if not strings(own) or any(not arg or CONTROL.search(arg) for arg in own):
        raise ValueError("Invalid list of options in options.json")
    return own


def with_settings(args, settings):
    # Claude Code reads only the last --settings. A file or the user's own keys win.
    if not settings:
        return args
    if "--settings" in args:
        i = len(args) - args[::-1].index("--settings")
        if i < len(args):
            try:
                own = parse_json(args[i])
            except (ValueError, OverflowError, RecursionError):
                return args
            if isinstance(own, dict):
                args[i] = settings_json({**settings, **own})
            return args
    return ["--settings", settings_json(settings), *args]
