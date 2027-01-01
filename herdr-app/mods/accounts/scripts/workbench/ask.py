"""Ask the tool of an account for its login or its usage, with the login of the account and outside any project."""

from contextlib import suppress

from .environment import environment


def limits_env(chosen, check=False):
    """The account keeps the answers of its tool."""
    return {**environment(chosen, check), "PWD": str(chosen.home), "XDG_CACHE_HOME": str(chosen.home / ".cache")}


def login_code(chosen):
    """0 if the account is signed in, 3 if it is not and 2 if the tool does not say. Antigravity has agy.py."""
    from .limits import login

    reply = login(chosen.tool, limits_env(chosen), chosen.home)
    return 2 if reply is None else 3 if reply["state"] == "out" else 0


def refresh_usage(chosen, email=None):
    """All but Claude Code. The answer, or that there was none, is in the account afterwards."""
    from .limits import refresh

    with suppress(OSError, KeyboardInterrupt):
        refresh(chosen.tool, limits_env(chosen), email)


def clear_usage(chosen):
    """The next refresh must not show the usage of the login before."""
    if chosen.tool == "claude":
        stamp_file(chosen).unlink(missing_ok=True)
        return
    from .saved_usage import clear

    try:
        clear(chosen.tool, limits_env(chosen))
    except OSError:
        raise ValueError(f"Cannot clear the usage of the login before in {chosen.name}") from None


def stamp_file(chosen):
    """Its time is that of the last question to Claude Code. The answer is in the state of Claude Code itself."""
    folder = chosen.home / ".cache/workbench"
    if folder.parent.is_symlink() or folder.is_symlink():
        raise OSError(f"Unsafe link at {folder}")
    return folder / chosen.name
