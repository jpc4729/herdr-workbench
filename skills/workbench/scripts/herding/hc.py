"""Each call to hc, with a time limit."""

import fcntl
import json
import os
import subprocess as sp
from contextlib import contextmanager
from pathlib import Path

from .failure import UNCERTAIN, fail

# The time that each hc call can take, beyond its own wait. Tests set HERD_HC_SECONDS.
HC_SECONDS = 30
# The hc version covered by tests/skills/workbench/hc.py.
HC_TESTED = "0.1.23"


def shared_config():
    # Workbench sets the first one for its agents and the second one for a main session.
    names = ("WORKBENCH_HERD_CONFIG", "WORKBENCH_MAIN_CONFIG", "XDG_CONFIG_HOME")
    config = next(filter(None, map(os.environ.get, names)), None)
    if not config or not Path(config).is_absolute():
        fail("start this session from Workbench, or set XDG_CONFIG_HOME to the config folder of the install")
    path = Path(config)
    if path.resolve() != path:
        fail("the Workbench config directory cannot contain links")
    return path


def hc_env():
    # Only hc uses the core's templates and socket. The provider keeps its own homes.
    if not {"WORKBENCH_HERD_CONFIG", "WORKBENCH_MAIN_CONFIG"} & os.environ.keys():
        return None
    config = shared_config()
    return {
        **os.environ,
        "XDG_CONFIG_HOME": str(config),
        "XDG_STATE_HOME": os.environ.get("WORKBENCH_HERD_STATE", str(config.parent / "state")),
    }


class HcTimeout(ValueError):
    """hc gave no answer in time. It can have done the request."""


def seconds(variable, default):
    """A time limit, which a test can set in the environment."""
    fixed = os.environ.get(variable)
    return int(fixed) if fixed else default


def hc(*args, extra_seconds=0):
    """Run hc with a time limit. A call that waits, such as hc wait, adds its wait."""
    limit = seconds("HERD_HC_SECONDS", HC_SECONDS) + extra_seconds
    try:
        return sp.run(
            ["hc", *args], env=hc_env(), check=False, capture_output=True, text=True, timeout=limit
        )
    except sp.TimeoutExpired:
        raise HcTimeout(f"hc {args[0]} gave no answer in {limit} s") from None


def said(done):
    return (done.stderr.strip() or done.stdout.strip())[:1000]


class Refused(ValueError):
    """hc rejected the request before delivery."""


class SnapshotError(ValueError):
    """hc events did not return a valid terminal snapshot."""


def hc_json(*args, check=True, extra_seconds=0):
    done = hc(*args, extra_seconds=extra_seconds)
    if done.returncode < 0:
        raise ValueError(f"hc {args[0]} stopped by signal {-done.returncode}")
    if check and done.returncode != 0:
        raise Refused(f"hc {args[0]} failed: {said(done)}")
    try:
        result = json.loads(done.stdout)
    except ValueError:
        raise ValueError(f"hc {args[0]} gave no JSON: {said(done)}")
    if isinstance(result, dict):
        return result
    raise ValueError(f"hc {args[0]} gave no JSON object: {said(done)}")


def hc_untested():
    """The version of this hc when the contract check did not run on it, else None."""
    version = hc("--version").stdout.strip().removeprefix("hc").strip()
    return None if version == HC_TESTED else version or "unknown"


def untested_step(version):
    if not version:
        return ""
    return (
        f" Workbench was tested with hc {HC_TESTED}, and this is hc {version}. If a"
        " herd.py result does not agree with `hc ls --all`, stop and tell the user."
    )


def record_after_hc(record):
    """Run a record step after hc can have changed a terminal."""
    try:
        record()
    except (OSError, ValueError) as error:
        fail(
            f"herd.py did not record the change after the hc request: {error}",
            UNCERTAIN,
            "unknown",
        )


def deliver(command, args, record, on_refused=None, on_uncertain=None):
    """Send hc a request that changes a terminal.

    hc can deliver a request and then fail to reply, so `record` runs unless
    hc refused the request. Only a refused request runs `on_refused`. After a
    reply that confirms nothing, `on_uncertain` runs in place of `record`.
    """
    try:
        result = hc_json(command, *args)
        if command == "run" and not result.get("address"):
            raise ValueError(f"hc run gave no address: {result}")
    except (OSError, Refused) as error:
        if on_refused:
            on_refused(error)
        fail(str(error))
    except ValueError as error:
        record_after_hc(on_uncertain or record)
        fail(f"{error}. Read the terminal before retrying.", UNCERTAIN, "unknown")
    record_after_hc(record)
    return result


@contextmanager
def directory(path, parent=None):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


@contextmanager
def terminal_lock():
    # All coordinators share this directory, even with separate skill copies.
    with directory(shared_config()) as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def lock_folder():
    """All workers share the core config even with different HOME and TMPDIR."""
    folder = shared_config() / "herdr-core/locks"
    if folder.resolve() != folder:
        fail(f"expected a lock directory without links: {folder}")
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    return folder
