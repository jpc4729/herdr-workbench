#!/usr/bin/env -S python3 -I
"""Run a separate Herdr app and core with the mods and Workbench layout of this checkout.

  start   starts one and prints its RUN folder. It loads the files once: after an edit, start again.
  shot    waits until the window is still, saves it as a PNG and reports load errors.
  exec    runs a command against it, such as: exec RUN herdr-app do layout.show --id panel
  stop    stops it and deletes RUN.

RUN/root/herdr-app is its app home. Each RUN is separate, so several can run at once.
"""

import argparse
import ctypes
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SOURCE = REPO / "herdr-app"
# The settings of the preview only. The installer leaves those of the user alone.
ASSETS = Path(__file__).resolve().parents[1] / "assets"
APP = "/Applications/Herdr.app"
# In a folder of this user, which other users cannot read.
RUNS = Path.home() / ".cache/herdr-workbench"
SESSION = "run"
CALL_SECONDS = 30
START_SECONDS = 30
STILL_SECONDS = 8
STOP_SECONDS = 10
CTL_KERN, KERN_PROCARGS2 = 1, 49


class Failed(Exception):
    pass


def environment(run):
    """Only these variables: the caller's HC_ variables would lead to the user's core."""
    kept = ("USER", "LOGNAME", "PATH")
    return {
        **{name: os.environ[name] for name in kept if name in os.environ},
        "SHELL": "/bin/zsh",
        "LANG": "en_US.UTF-8",
        "HC_SESSION": SESSION,
        **{f"XDG_{name}": str(run / folder) for name, folder in (
            ("STATE_HOME", "state"), ("RUNTIME_DIR", "run"), ("CONFIG_HOME", "config"),
            ("DATA_HOME", "data"), ("CACHE_HOME", "cache"),
        )},
        "HOME": str(run),  # with the app home in it, because `fs/promises` of a mod reads nothing outside it
        "TMPDIR": str(run / "tmp"),
        "WORKBENCH_ROOT": str(run / "root"),
        "HERDR_APP_HOME": str(run / "root/herdr-app"),
        "HERDR_APP_NO_UPDATE": "1",
        "HERDR_APP_NO_SOUND": "1",
        "HERDR_TELEMETRY": "0",
        "DO_NOT_TRACK": "1",
    }


def call(run, *command, check=True):
    done = subprocess.run(
        command, env=environment(run), cwd=run, capture_output=True, text=True, timeout=CALL_SECONDS, check=False,
    )
    if check and done.returncode:
        raise Failed(f"{command[0]} {command[1]}: {(done.stderr or done.stdout).strip()}")
    return done


def variables(pid):
    """The environment that a process started with. `ps -E` would mix it with the arguments."""
    libc = ctypes.CDLL(None, use_errno=True)
    query, size = (ctypes.c_int * 3)(CTL_KERN, KERN_PROCARGS2, pid), ctypes.c_size_t(1 << 20)
    buffer = ctypes.create_string_buffer(size.value)
    if libc.sysctl(query, 3, buffer, ctypes.byref(size), None, 0):
        return []
    count = int.from_bytes(buffer.raw[:4], sys.byteorder)
    # The path of the program, padding, the arguments, then the variables.
    _, _, rest = buffer.raw[4:size.value].partition(b"\0")
    return rest.lstrip(b"\0").split(b"\0")[count:]


def owned(run):
    """{pid: start time} of the processes that use this state folder, and their children."""
    listed = subprocess.run(
        ["ps", "-U", str(os.getuid()), "-o", "pid=,ppid=,lstart="],
        capture_output=True, text=True, timeout=CALL_SECONDS, check=True,
    ).stdout
    rows = [line.split(None, 2) for line in listed.splitlines()]
    mark = f"XDG_STATE_HOME={run / 'state'}".encode()
    found = {pid for pid, _, _ in rows if mark in variables(int(pid))}
    # launchd starts the core without these variables, but the core holds its lock.
    if (lock := run / "state/herdr-core" / SESSION / "core.lock").exists():
        found |= set(subprocess.run(
            ["lsof", "-a", "-c", "herdr-core", "-t", lock], capture_output=True, text=True, timeout=CALL_SECONDS, check=False,
        ).stdout.split())
    while more := {pid for pid, parent, _ in rows if parent in found} - found:
        found |= more
    return {int(pid): start for pid, _, start in rows if pid in found}


def stop(run):
    ours = owned(run)
    if ours:
        call(run, "hc", "server", "stop", check=False)
    for number in (signal.SIGTERM, signal.SIGKILL):
        # A shell of macOS hides its variables, so keep what the first list found.
        ours = {**remaining(ours), **owned(run)}
        for pid in ours:
            try:
                os.kill(pid, number)
            except ProcessLookupError:
                pass
        deadline = time.monotonic() + STOP_SECONDS
        while ours and time.monotonic() < deadline:
            time.sleep(0.2)
            ours = remaining(ours)
    if ours:
        raise Failed(f"still running, so {run} is kept: {sorted(ours)}")
    run_folder(str(run))
    shutil.rmtree(run)


def remaining(processes):
    """The processes that still run. The start time rules out a reused process ID."""
    if not processes:
        return {}
    listed = subprocess.run(
        ["ps", "-o", "pid=,lstart=", "-p", ",".join(map(str, processes))],
        capture_output=True, text=True, timeout=CALL_SECONDS, check=False,
    ).stdout
    now = {int(pid): start for pid, start in (line.split(None, 1) for line in listed.splitlines())}
    return {pid: start for pid, start in processes.items() if now.get(pid) == start}


# Use exactly the packaged files, including shared modules and local imports.
# This stages no existing settings, credentials, history or provider homes.
STAGE = r"""
set -euo pipefail
source ./package.sh
stage_file() {
    local src=$1 dest="$WORKBENCH_ROOT/$2"
    # Bash 3.2 does not stop at a test that fails.
    [[ -f "$src" && ! -L "$src" ]] || { echo "not a regular file: $src" >&2; exit 1; }
    mkdir -p "${dest%/*}"
    if [[ $src == *.js ]]; then package_js "$src" > "$dest"; else cp "$src" "$dest"; fi
}
"$1" stage_file
"""


def prepare(run, mods, light, size, no_cli=False):
    home = Path(environment(run)["HERDR_APP_HOME"])
    for folder in ("state", "run", "config", "data", "cache", "work", "tmp"):
        (run / folder).mkdir(mode=0o700)
    root = home.parent
    (home / "layouts").mkdir(mode=0o700, parents=True)
    (root / ".workbench-root").touch(mode=0o600)
    (root / "bin").mkdir(mode=0o700)
    for name, binary in () if no_cli else (("workbench-core", "workbench"), ("workbench-search", "workbench-search"), ("workbench-render", "workbench-render")):
        shutil.copy(REPO / "workbench-cli/target/release" / binary, root / "bin" / name)
    # Resolve overrides before packaging. One changed module can have many consumers.
    with tempfile.TemporaryDirectory(dir=run) as temp:
        source = Path(temp)
        shutil.copytree(SOURCE, source / "herdr-app", symlinks=True)
        for mod in mods:
            target = source / "herdr-app/mods" / mod.name
            shutil.rmtree(target)
            shutil.copytree(mod, target, symlinks=True)
        shutil.copy(REPO / "LICENSE", source)
        for name in ("package.sh", "bin", "workbench-cli", "skills", "roles", "rules", "herdr-core"):
            (source / name).symlink_to(REPO / name)
        package = "package_app" if no_cli else "package_files"
        subprocess.run(["bash", "-c", STAGE, "preview", package], cwd=source, env=environment(run), check=True, timeout=120)
    settings = json.loads((ASSETS / "settings.json").read_text(encoding="utf-8"))
    settings["updates"] = "off"
    settings["appearance"] = "light" if light else "dark"
    version = call(run, "herdr-app", "--version").stdout.split()[-1]
    # Without the saved welcome and version, the first start covers the window with both.
    for name, value in (
        ("settings", settings),
        ("shared", {"frame.welcomed": "finished"}),
        ("update-notes", {"last_run": version, "presented": []}),
        ("window", {"state": "windowed", "bounds": [80.0, 80.0, *size]}),
    ):
        (home / f"{name}.json").write_text(json.dumps(value), encoding="utf-8")


def start(mods, light, size, no_cli=False):
    for mod in mods:
        if not (SOURCE / "mods" / mod.name).is_dir() or not (mod / "mod.json").is_file():
            raise Failed(f"{mod}: give a mod folder with the name of the mod in {SOURCE / 'mods'} that it replaces")
    RUNS.mkdir(mode=0o700, parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(dir=RUNS.resolve(), prefix="run-"))
    (run / ".preview").touch(mode=0o600)
    try:
        prepare(run, mods, light, size, no_cli)
        # -g keeps the focus where it is.
        call(run, "open", "-n", "-g", "-a", APP)
        deadline = time.monotonic() + START_SECONDS
        while call(run, "herdr-app", "status", check=False).returncode:
            if time.monotonic() > deadline:
                raise Failed("the app did not start")
            time.sleep(0.25)
        layouts = Path(environment(run)["HERDR_APP_HOME"]) / "layouts"
        built = call(run, "jq", "-se", "-f", SOURCE / "layouts/workbench.jq", layouts / "main.json")
        (layouts / "workbench.json").write_text(built.stdout, encoding="utf-8")
        deadline = time.monotonic() + 5
        while call(run, "herdr-app", "do", "layout.switch", '{"name":"workbench"}', check=False).returncode:
            if time.monotonic() > deadline:
                raise Failed("could not open the Workbench layout")
            time.sleep(0.25)
        call(run, "herdr-app", "do", "space.new", "--name", "work", "--folder", str(run / "work"))
    except BaseException:
        stop(run)
        raise
    print(run)


def shot(run, file):
    """Save the frame when two in a row are the same, or the last one when something keeps moving."""
    file.parent.mkdir(parents=True, exist_ok=True)
    deadline, last = time.monotonic() + STILL_SECONDS, None
    while True:
        done = call(run, "herdr-app", "shot", str(file), check=False)
        frame = None if done.returncode else file.read_bytes()
        if frame and frame == last:
            break
        if time.monotonic() > deadline:
            if not frame:
                raise Failed(done.stderr.strip() or done.stdout.strip())
            break
        last = frame
        time.sleep(0.7)
    print(file)
    if errors := json.loads(call(run, "herdr-app", "status").stdout)["errors"]:
        raise Failed(f"the window reports errors: {json.dumps(errors)}")


def run_folder(text):
    run = Path(text).resolve()
    marker = run / ".preview"
    if (run.parent != RUNS.resolve() or not run.name.startswith("run-") or not run.is_dir()
            or not marker.is_file() or marker.is_symlink() or Path(text).is_symlink()):
        raise argparse.ArgumentTypeError(f"{text} is not a folder that `start` printed")
    return run


def window_size(text):
    if not (match := re.fullmatch(r"(\d+)x(\d+)", text)):
        raise argparse.ArgumentTypeError("give WIDTHxHEIGHT, such as 700x900")
    return [float(side) for side in match.groups()]


def main():
    if sys.platform != "darwin":
        raise SystemExit("The optional Herdr preview requires macOS.")
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    one = commands.add_parser("start")
    one.add_argument("--mod", type=lambda text: Path(text).resolve(), action="append", default=[], metavar="DIR",
                     help="use this copy in place of the checkout's mod with the same folder name (repeatable). "
                          "shared modules are packaged after the replacement")
    one.add_argument("--no-cli", action="store_true", help="stage only the layout, themes and mods, without the launcher or Rust programs")
    one.add_argument("--light", action="store_true", help="light appearance (default: dark)")
    one.add_argument("--size", type=window_size, default=[1400.0, 900.0], metavar="WxH", help="default: 1400x900")
    for name in ("shot", "exec", "stop"):
        one = commands.add_parser(name)
        one.add_argument("run", type=run_folder, metavar="RUN")
        if name == "shot":
            one.add_argument("file", type=lambda text: Path(text).resolve(), metavar="FILE.png")
        if name == "exec":
            one.add_argument("argv", nargs=argparse.REMAINDER, metavar="COMMAND")
    args = parser.parse_args()
    # A tool that times out sends SIGTERM: clean up then too.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    try:
        if args.command == "start":
            start(args.mod, args.light, args.size, args.no_cli)
        elif args.command == "shot":
            shot(args.run, args.file)
        elif args.command == "stop":
            stop(args.run)
        elif not args.argv:
            parser.error("exec needs a command")
        else:
            return subprocess.run(args.argv, cwd=args.run / "work", env=environment(args.run), check=False).returncode
    except subprocess.CalledProcessError as error:
        print(f"{error}: {error.stderr}", file=sys.stderr)
        return 1
    except (Failed, OSError, shutil.Error, subprocess.TimeoutExpired) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
