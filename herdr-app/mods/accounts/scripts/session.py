"""Start Claude Code in the caller's folder, or list the accounts it can use.

python3 -ISB session.py profiles | start ACCOUNT | resume ACCOUNT UUID
Herdr alone uses restore ACCOUNT UUID PID after a lost direct start.
"""

import fcntl
import json
import math
import os
import re
import stat
import sys
import time
from contextlib import ExitStack, contextmanager, suppress
from pathlib import Path

# A terminal can inherit the environment of a different Workbench.
APP = Path(__file__).parents[3]
ROOT = APP.parent.parent / ".local/share/herdr-workbench" if APP.parts[-2:] == (".config", "herdr-app") else APP.parent
FOREGROUND = str(Path(__file__).with_name("foreground.zsh"))
ACCOUNTS = ROOT / "accounts"
PROVIDER = ("AGY_", "ANTHROPIC_", "ANTIGRAVITY_", "CLAUDE", "CODEX_", "GEMINI_",
            "GROK_", "HERD_", "OPENAI_", "WORKBENCH_", "XAI_")
LSOF = "/usr/sbin/lsof" if sys.platform == "darwin" else "/usr/bin/lsof"
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]")
UUID = re.compile(r"[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
ACCOUNT = re.compile(r"claude-[a-z0-9][a-z0-9_-]{0,31}")
CLAIM = re.compile(rb"([0-9]{10}) ([0-9a-f]{64})(?: ([0-9]{10}))?")


def info(path):
    try:
        return path.lstat()
    except FileNotFoundError:
        return None


def private_dir(path, create=False):
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    data = path.lstat()
    if data.st_uid != os.geteuid() or data.st_mode != (stat.S_IFDIR | 0o700):
        raise ValueError(f"{path} must be your own directory with mode 0700")


def check_record(data, path, *, provider_cache=False):
    # Claude can create its cache with group and other read bits in its private directory.
    mode = data.st_mode & ~0o044 if provider_cache else data.st_mode
    if data.st_uid != os.geteuid() or data.st_nlink != 1 or mode != (stat.S_IFREG | 0o600):
        raise ValueError(f"Invalid Workbench record at {path}")


@contextmanager
def open_record(path, *, provider_cache=False):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        yield None
        return
    with os.fdopen(fd, "rb") as file:
        check_record(os.fstat(fd), path, provider_cache=provider_cache)
        yield file


def record(path, size=-1):
    with open_record(path) as file:
        return file.read(size) if file else None


class Fields(dict):
    # Only the typed setup and rules records reject duplicate fields. A user's
    # settings and environment are maps, where the last value wins.
    def __init__(self, pairs):
        super().__init__(pairs)
        self.repeated = pairs if len(self) != len(pairs) else None


def check_json(value, depth=0):
    # Python's decoder accepts invalid Unicode and non-finite numbers, including
    # overflow such as 1e999. Check nested settings before merging them into argv.
    if depth >= 127 and isinstance(value, (list, dict)):  # serde_json's nesting limit
        raise ValueError
    if isinstance(value, Fields):
        # Check even a value that another entry replaces.
        for key, item in value.repeated or value.items():
            key.encode()
            check_json(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            check_json(item, depth + 1)
    elif isinstance(value, str):
        value.encode()
    elif isinstance(value, (float, int)) and not math.isfinite(value):
        raise ValueError


def parse_json(text):
    value = json.loads(text, object_pairs_hook=Fields)
    check_json(value)
    return value


def read_json(path, default=None):
    data = record(path)
    if data is None:
        return default
    try:
        return parse_json(data.decode())
    except (ValueError, OverflowError, RecursionError):
        raise ValueError(f"Invalid JSON in {path.name}") from None


def check_root():
    home = Path(os.environ.get("HOME", ""))
    for path in (ROOT, home):
        if not path.is_absolute() or ".." in path.parts or CONTROL.search(str(path)):
            raise ValueError("Invalid home or Workbench root")
    providers = (".claude", ".codex", ".agy", ".gemini", ".grok")
    if any(part.lower().partition("-")[0] in providers for part in ROOT.parts) or any(
        ROOT.is_relative_to(os.environ[key]) for key in ("CLAUDE_CONFIG_DIR", "CODEX_HOME", "GEMINI_HOME", "GROK_HOME")
        if key in os.environ
    ):
        raise ValueError("The Workbench root must be outside provider homes")
    if any(path.is_symlink() for path in (*reversed(ROOT.parents), ROOT, ROOT / "bin", ROOT / "herdr-app")):
        raise ValueError("Invalid link in the Workbench root")
    if home.is_relative_to(ROOT) or home.samefile(ROOT):
        raise ValueError("Use a dedicated Workbench root")
    private_dir(ROOT)
    marker = record(ROOT / ".workbench-root", 1)
    if marker is None:
        receipt = record(ROOT / "bin/.workbench-install")
        if not receipt or not re.match(r"herdr-workbench v1(?:\r?\n|\Z)", receipt.decode()):
            raise ValueError("Missing Workbench root marker")
    elif marker:
        raise ValueError("Invalid Workbench root marker")
    settings = read_json(ROOT / "setup.json")
    if isinstance(settings, dict) and "projects" in settings:
        path = settings["projects"]
        if not isinstance(path, str) or not path.startswith("/") or CONTROL.search(path):
            raise ValueError("Invalid project folder in setup.json")
    if info(ROOT / "tmp"):
        private_dir(ROOT / "tmp")
    if info(ACCOUNTS):
        private_dir(ACCOUNTS)


def config_folder(home):
    linked = record(home / ".linked")
    if linked is not None:
        # A linked folder belongs to the user. Never inspect or write its contents.
        spelling = linked.decode().rstrip("\n")
        path = Path(spelling)
        if not path.is_absolute() or ".." in path.parts or CONTROL.search(str(path)):
            raise ValueError("Invalid Claude folder")
        data = path.lstat()
        if not stat.S_ISDIR(data.st_mode) or data.st_uid != os.geteuid() or data.st_mode & 0o022:
            raise ValueError("Only you may write to the linked Claude folder")
        return path, spelling

    config = home / ".claude"
    private_dir(config)
    for folder in (home, config):
        with os.scandir(folder) as entries:
            for entry in entries:
                data = entry.stat(follow_symlinks=False)
                if stat.S_ISLNK(data.st_mode) or (stat.S_ISREG(data.st_mode) and data.st_nlink != 1):
                    raise ValueError(f"Unsafe link in {folder}")
    for name in (".local/share", ".local/state", ".cache/workbench", ".cache/workbench-limits"):
        if (home / name).is_symlink():
            raise ValueError("Unsafe account directory")
    return config, None


@contextmanager
def account(name):
    if not ACCOUNT.fullmatch(name):
        raise ValueError("Invalid Claude account ID")
    home = ACCOUNTS / name
    private_dir(home)
    fd = os.open(home, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        except BlockingIOError:
            raise ValueError("Finish signing in or removing this account first") from None
        if info(home / ".removed") or info(home / ".removing"):
            raise ValueError(f"{name} was removed or is being removed")
        if info(home / ".pending") or record(home / ".ready", 1) != b"":
            raise ValueError(f"Sign in to {name} in Accounts")
        if info(home / "tmp"):
            private_dir(home / "tmp")
        yield config_folder(home)
    finally:
        os.close(fd)


def order(name):
    suffix = name.partition("-")[2]
    if suffix == "default":
        return 0, ""
    if suffix.isdigit() and not suffix.startswith("0") and int(suffix) <= 0xffffffff:
        return int(suffix), ""
    return 1 << 32, suffix


def cached_limits(config):
    # Never probe Claude or inspect a linked home. A previous login's reading
    # must not choose the account for this one.
    try:
        with open_record(config / ".claude.json", provider_cache=True) as file:
            if not file:
                return {}
            state = parse_json(file.read().decode())
        user = state["oauthAccount"]["accountUuid"]
        cache = state["cachedUsageUtilization"]
        if isinstance(user, str) and user and isinstance(cache, dict) and cache.get("accountUuid") in (None, user):
            limits = cache["utilization"]
            if isinstance(limits, dict):
                return limits
    except (KeyError, TypeError, ValueError, OSError, RecursionError, OverflowError):
        pass
    return {}


def window(value, now):
    # As in workbench-usage.zsh, an expired Claude reading counts as 0%.
    if not isinstance(value, dict) or type(value.get("utilization")) not in (int, float):
        return -1, None
    percent = max(0, min(100, int(value["utilization"])))
    reset = value.get("resets_at")
    if isinstance(reset, str) and reset.endswith(("Z", "+00:00")):
        from datetime import datetime

        try:
            utc = re.sub(r"([.][0-9]+)?(Z|\+00:00)$", "+00:00", reset)
            left = int(datetime.fromisoformat(utc).timestamp()) - now
            return (percent, left) if left > 0 else (0, None)
        except (ValueError, OverflowError, OSError):
            pass
    return percent, None


def span(left):
    if left is None:
        return "-"
    if left < 3600:
        return f"{left // 60}m"
    days, hours = divmod(left // 3600, 24)
    if not days:
        return f"{hours}h"
    return f"{days}d {hours}h" if hours else f"{days}d"


def profiles():
    if not info(ACCOUNTS):
        return
    rows = []
    now = int(time.time())
    for name in sorted(filter(ACCOUNT.fullmatch, os.listdir(ACCOUNTS)), key=order):
        try:
            with account(name) as (config, linked):
                limits = {} if linked else cached_limits(config)
        except (OSError, ValueError):
            continue
        five = window(limits.get("five_hour"), now)
        week = window(limits.get("seven_day"), now)
        # The week wins a tie for the reset. Prefer known usage, then account order.
        used, left = week if week[0] >= five[0] else five
        hours = f"{five[0]}%" if five[0] >= 0 else "-"
        days = f"{week[0]}%" if week[0] >= 0 else "-"
        rows.append((used if used >= 0 else math.inf, f"{name}\t{name}\tclaude\t{hours}\t{days}\t{span(left)}"))
    picked = min(rows, key=lambda row: row[0], default=None)
    for row in rows:
        print(f"{row[1]}\t{int(row == picked)}")


def linked_parent(path):
    # Keep internal slashes verbatim, as Rust's Path::parent does. Only trim
    # redundant separators and dot components around the final folder.
    def trim(value):
        value = value.rstrip("/")
        while value.endswith("/."):
            value = value[:-2].rstrip("/")
        return value or "/"

    return trim(os.path.dirname(trim(path)))


def environment(config, linked):
    env = {}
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
    # The Keychain entry of the default folder requires this variable to be absent.
    if not linked or config.name != ".claude":
        env["CLAUDE_CONFIG_DIR"] = linked or str(config)
    env["HERDR_APP_HOME"] = str(APP)
    env["PWD"] = os.getcwd()
    editor = ROOT / "bin/workbench-editor"
    if editor.is_file():
        for key in ("VISUAL", "EDITOR"):
            old = "WORKBENCH_USER_" + key
            own = os.environ.get(key)
            if own in (str(editor), editor.name):
                own = os.environ.get(old)
            elif key != "VISUAL":
                continue
            if own is not None:
                env[old] = own
        env["VISUAL"] = editor.name if re.search(r"""[\s'"\\$`]""", str(editor)) else str(editor)
    return env


def settings_json(settings):
    # Preserve UTF-8 so that large settings fit in argv as they do with serde_json.
    return json.dumps(settings, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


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


def strings(items):
    return isinstance(items, list) and all(isinstance(item, str) and "\0" not in item for item in items)


def options(home, defaults):
    own = read_json(home / "options.json", defaults)
    if not strings(own) or any(not arg or CONTROL.search(arg) for arg in own):
        raise ValueError("Invalid list of options in options.json")
    return own


def setup(env, home, lock):
    # The builder swaps the whole setup. Wait through that gap, up to exec.
    if lock:
        fcntl.flock(lock, fcntl.LOCK_SH)
    folder = ROOT / "setup"
    if not lock and not info(folder) and not info(ROOT / "bin/workbench-setup.py"):
        return options(home, [])
    try:
        private_dir(folder)
        start = read_json(folder / "claude.json")
        rules = start["rules"]
        if not isinstance(rules, Fields) or start.repeated or rules.repeated or not isinstance(rules.get("text", ""), str):
            raise TypeError
        needs = start["needs"]
        defaults = start.get("options", [])
        settings = start.get("settings", {})
        lists = (start["args"], rules["args"], needs, defaults, start.get("themes", []))
        if not isinstance(settings, dict) or not all(map(strings, lists)):
            raise TypeError
        for values in (start.get("env", {}), rules["env"]):
            if not isinstance(values, dict) or any(not isinstance(v, str) for v in values.values()):
                raise TypeError
            env.update(values)
        # Path would silently strip a trailing slash or /. from an unusable name.
        if any(not os.path.isfile(path) for path in needs):
            raise ValueError
    except (TypeError, KeyError, ValueError, OSError, RecursionError):
        raise ValueError("Rebuild the Workbench setup. Claude settings or required files are missing or invalid") from None
    env["WORKBENCH_MAIN_CONFIG"] = str(ROOT / "config")
    # As in load_setup, these inherited values take precedence over both maps.
    if "HC_TERMINAL_SOCKET" in os.environ:
        env["HC_SOCKET"] = os.environ["HC_TERMINAL_SOCKET"]
    env["PATH"] = str(ROOT / "bin") + os.pathsep + os.environ["PATH"]
    return start["args"] + rules["args"] + with_settings(options(home, defaults), settings)


def state_folder(name):
    folder = ROOT
    for part in ("state", "workbench", name):
        folder /= part
        private_dir(folder, create=True)
    return folder


def record_start(name):
    path = state_folder("started") / str(os.getpid())
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, "wb") as file:
        check_record(os.fstat(fd), path)
        file.truncate()
        file.write(f"{name} main\n".encode())


HANDOFF_FILE = re.compile(r"account|(?:handoff|transcript|session-[1-9][0-9]*(?:-all)?)\.md")


def expire_handoff(path, cutoff):
    private_dir(path)
    fd = os.open(path, os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Creating a marker already changes the directory's mtime. Put its
        # original Unix time in the name so both launchers can retry at once.
        names = set(os.listdir(fd))
        marker = next((name for name in names if name.startswith(".expiring-")), None)
        if marker:
            stamp = marker.removeprefix(".expiring-")
            if not re.fullmatch(r"0|[1-9][0-9]*", stamp):
                return
            data = os.stat(marker, dir_fd=fd, follow_symlinks=False)
            check_record(data, path / marker)
            if data.st_size:
                return
            modified = int(stamp)
            names.remove(marker)
        else:
            modified = os.fstat(fd).st_mtime
        if not 0 <= modified < cutoff:
            return
        finished = marker and names <= {"account"}
        if not finished and not {"account", "handoff.md"} <= names:
            return
        if not all(map(HANDOFF_FILE.fullmatch, names)):
            return
        # Check every file before removing any. Never descend into a link or an unknown folder.
        for name in names:
            check_record(os.stat(name, dir_fd=fd, follow_symlinks=False), path / name)
        # An interrupted sweep must leave the copies identifiable for both
        # another sweep and account removal.
        if not marker:
            marker = f".expiring-{int(modified)}"
            os.close(os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=fd))
        for name in names - {"account", "handoff.md"}:
            os.unlink(name, dir_fd=fd)
        for name in ("handoff.md", "account", marker):
            if name in names or name == marker:
                os.unlink(name, dir_fd=fd)
        path.rmdir()
    finally:
        os.close(fd)


def sweep_handoffs():
    """Expire only the temporary copies from workbench-handoff.py, as handoffs.rs does."""
    folder = ROOT / "state/workbench/handoffs"
    cutoff = time.time() - 7 * 24 * 3600
    with suppress(OSError, ValueError):
        private_dir(folder)
        for path in folder.iterdir():
            if UUID.fullmatch(path.name):
                with suppress(OSError, ValueError):  # Another start can remove the same copy.
                    expire_handoff(path, cutoff)


def provider(search):
    for folder in search.split(os.pathsep):
        program = os.path.join(folder, "claude")
        if folder and os.path.isfile(program) and os.access(program, os.X_OK):
            return program
    raise ValueError("Install claude and put it on PATH before starting")


def local_terminal():
    # Spaces and Zsh still own recovery on existing and partial installs.
    return (os.environ.get("OSC7577_TOKEN") and os.environ.get("HC_SCOPE")
            and os.environ.get("HC_TERMINAL_ID") and os.path.isabs(os.environ.get("HC_TERMINAL_SOCKET", ""))
            and os.isatty(0) and os.isatty(1) and os.getuid() == os.geteuid()
            and os.getpgrp() == os.getpid() and os.tcgetpgrp(1) == os.getpid()
            and os.path.samestat(os.fstat(0), os.fstat(1))
            and not any(os.environ.get(k) for k in ("SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY", "TMUX", "HERDR_ENV", "HERDR_PANE_ID"))
            and not any(info(ROOT / "bin" / file) for file in ("workbench", "workbench-core", "workbench-recovery.py")))


def kept_terminal(args, previous, command):
    # Never append a session ID to a custom command, prompt or continuation.
    terminal = os.environ.get("HC_TERMINAL_ID", "")
    if not local_terminal() or not re.fullmatch("t[a-z0-9]+", terminal):
        return None
    pairs = {"--agents", "--plugin-dir", "--append-system-prompt-file", "--settings",
             "--permission-mode", "--model", "--effort"}
    if len(args) % 2 or any(k not in pairs or not v or v.startswith("-") for k, v in zip(args[::2], args[1::2])):
        return None
    return root_terminal(Path(os.environ["HC_TERMINAL_SOCKET"]), terminal, previous, command)


def foreground_parent(root):
    # The waiting shell must be the only process between us and the Core root.
    if os.getppid() == root:
        return sys.argv[1] == "retire"
    import subprocess

    parent = os.getppid()
    if os.environ.get("WORKBENCH_FOREGROUND") != str(parent) or os.getpgid(parent) != parent:
        return False
    try:
        result = subprocess.run(["/bin/ps", "-p", str(parent), "-o", "ppid=", "-o", "uid=", "-o", "comm="],
                                stdin=subprocess.DEVNULL, capture_output=True, timeout=1, check=False,
                                env={"PATH": os.defpath})
    except subprocess.TimeoutExpired:
        return False
    return (not result.returncode and not result.stderr and os.getppid() == parent
            and result.stdout.split() == [str(root).encode(), str(os.geteuid()).encode(), b"/bin/zsh"])


def root_terminal(endpoint, terminal, previous, command):
    # Children also lead a Unix session. Ask only the Core that supplied
    # this terminal, never a default socket or a client that could start one.
    import socket

    private_dir(endpoint.parent)
    data = endpoint.lstat()
    if not stat.S_ISSOCK(data.st_mode) or data.st_uid != os.geteuid() or endpoint.resolve() != endpoint:
        raise ValueError
    pid = os.getpid()
    request = {"jsonrpc": "2.0", "id": pid, "method": "terminal.get", "params": {"terminal": terminal}}
    with socket.socket(socket.AF_UNIX) as connection:
        connection.settimeout(0.5)
        connection.connect(str(endpoint))
        connection.sendall((json.dumps(request) + "\n").encode())
        with connection.makefile("rb") as stream:
            line = stream.readline(1024 * 1024)
    if not line.endswith(b"\n") or not os.path.samestat(data, endpoint.lstat()):
        raise ValueError
    reply = provider_row(line)
    row = reply.get("result")
    if (reply.get("jsonrpc") != "2.0" or reply.get("id") != pid or "error" in reply
            or not isinstance(row, Fields) or row.repeated or row.get("address") != terminal
            or row.get("machine") not in (None, "") or row["parent"] is not None or row.get("keep") is not True
            or row.get("state") != "live" or type(row.get("pid")) is not int or row["pid"] != os.getsid(0)
            or type(row.get("created_ms")) is not int or row["created_ms"] <= 0):
        raise ValueError
    wrapped = row["pid"] != pid
    if wrapped:
        # Desktop's space.new keeps zsh as the terminal root. Verify its
        # foreground job and our waiting shell. Check separate argv entries,
        # never parse a shell command or infer an account from its text.
        labels, argv = row["labels"], row["argv"]
        if (not foreground_parent(row["pid"]) or not isinstance(labels, Fields) or labels.repeated
                or any(not isinstance(labels.get(k), str) or not labels[k] for k in ("herdr.space", "herdr.tab"))
                or not strings(argv)):
            raise ValueError
        if previous:
            # Core presents the replacement login shell, hiding the private
            # restore command. The original terminal's claim must also match.
            if argv != ["/bin/zsh", "-l"]:
                raise ValueError
        elif argv[:2] != ["/bin/zsh", "-lic"] or argv[3:] != ["/bin/zsh", "/bin/zsh", "-dfim", FOREGROUND, "python3", *command]:
            raise ValueError
    return (str(endpoint), terminal, row["created_ms"]), wrapped


def provider_row(data):
    value = parse_json(data.decode())
    if not isinstance(value, Fields) or value.repeated:
        raise ValueError
    return value


def login_identity(config):
    # As in Account::who, one user can have a personal and a team account.
    # Only their IDs enter the digest. Refuse an unknown or changed sign-in.
    with open_record(config / ".claude.json", provider_cache=True) as file:
        if not file:
            raise ValueError
        login = provider_row(file.read())["oauthAccount"]
    if not isinstance(login, Fields) or login.repeated:
        raise ValueError
    user, team = login.get("accountUuid"), login.get("organizationUuid", "")
    if not isinstance(user, str) or not user or not isinstance(team, str):
        raise ValueError
    return user, team


def check_cache_dir(path):
    data = path.lstat()
    if not stat.S_ISDIR(data.st_mode) or data.st_uid != os.geteuid() or data.st_mode & 0o022:
        raise ValueError


def check_session(config, key, pid):
    # The process can switch chats without changing PID. A launch argument
    # alone cannot prove which conversation was still active on hangup.
    cwd = os.getcwd()
    sessions = config / "sessions"
    check_cache_dir(sessions)

    def read_session(path):
        with open_record(path, provider_cache=True) as file:
            if not file or os.fstat(file.fileno()).st_size > 16384:
                raise ValueError
            return provider_row(file.read(16385))

    old = read_session(sessions / f"{pid}.json")
    if (type(old.get("pid")) is not int or old["pid"] != pid or old.get("sessionId") != key or old.get("cwd") != cwd
            or old.get("kind", "interactive") != "interactive" or old.get("entrypoint", "cli") != "cli"):
        raise ValueError
    for path in sessions.iterdir():
        if path.suffix != ".json" or not path.stem.isdecimal() or not 0 < int(path.stem) < 2**31:
            continue
        try:
            os.kill(int(path.stem), 0)
        except (ProcessLookupError, PermissionError):
            # A stale PID may now belong to a different user.
            continue
        if read_session(path)["sessionId"] == key:
            raise ValueError


def saved_prompt(content):
    if isinstance(content, str):
        return bool(content.strip())
    # Match the text blocks understood by the saved-session reader.
    return isinstance(content, list) and any(
        isinstance(block, Fields) and not block.repeated
        and block.get("type") in ("text", "Text", "input_text", "output_text")
        and isinstance(block.get("text"), str) and block["text"].strip()
        for block in content
    )


def check_history(config, key):
    import subprocess

    cwd = os.getcwd()
    # Check the transcript itself, without following project links or taking a
    # title, a snapshot or an empty file as evidence of a saved conversation.
    projects = config / "projects"
    check_cache_dir(projects)
    matches = []
    for folder in projects.iterdir():
        entry = folder.lstat()
        if stat.S_ISLNK(entry.st_mode) or entry.st_uid != os.geteuid() or entry.st_mode & 0o022:
            raise ValueError
        path = folder / f"{key}.jsonl"
        if stat.S_ISDIR(entry.st_mode) and info(path):
            matches.append(path)
    (path,) = matches
    if path.is_symlink() or path.resolve() != path:
        raise ValueError
    with open_record(path, provider_cache=True) as file:
        if not file:
            raise ValueError
        before = os.fstat(file.fileno())
        remaining = 1024 * 1024
        while remaining:
            line = file.readline(remaining)
            if not line:
                raise ValueError
            remaining -= len(line)
            row = provider_row(line)
            if (row.get("sessionId", key) != key or row.get("cwd", cwd) != cwd
                    or row.get("entrypoint", "cli") != "cli" or row.get("isSidechain")):
                raise ValueError
            if row.get("type") == "user" and not row.get("isMeta"):
                message = row.get("message")
                if (row.get("cwd") == cwd and row.get("sessionId") == key and isinstance(message, Fields)
                        and not message.repeated and message.get("role") == "user" and saved_prompt(message.get("content"))):
                    break
                raise ValueError
        else:
            raise ValueError

    # Claude may also be open outside Herdr. As in workbench-recovery.py,
    # only an unambiguous "no open files" is safe.
    try:
        result = subprocess.run([LSOF, "-nP", "-t", "--", path], stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=2, check=False, env={"PATH": os.defpath})
    except subprocess.TimeoutExpired:
        raise ValueError from None
    after = path.lstat()
    check_record(after, path, provider_cache=True)
    if (result.returncode != 1 or result.stdout or result.stderr or not os.path.samestat(before, after)
            or before.st_ctime_ns != after.st_ctime_ns or path.resolve() != path):
        raise ValueError


def check_input():
    # Like the shell hook, never pass a partial line to an automatically
    # resumed agent. Canonical mode hides it from select until Return.
    import select
    import termios

    try:
        original = termios.tcgetattr(0)
        probe = original.copy()
        probe[3] &= ~termios.ICANON
        try:
            termios.tcsetattr(0, termios.TCSANOW, probe)
            if select.select([0], [], [], 0)[0]:
                raise ValueError
        finally:
            termios.tcsetattr(0, termios.TCSANOW, original)
    except termios.error:
        raise ValueError from None


def resume_frame(name=None, key=None, owner=None, *, wrapped=False):
    import base64
    import hashlib

    def encode(value):
        if CONTROL.search(value):
            raise ValueError
        return base64.b64encode(value.encode()).decode("ascii")

    # Herdr Core resume/protocol.rs: the terminal receives only Base64 fields,
    # a decimal PID and timestamp, and the MAC. Never send a shell command.
    pid = owner or os.getpid()
    fields = "clear=1"
    if name:
        argv = ["/bin/zsh", "-dfim", FOREGROUND, sys.executable] if wrapped else [sys.executable, "-ISB", __file__]
        argv.extend(["restore", name, key, str(pid)])
        fields = f"argv={','.join(map(encode, argv))}:cwd={encode(os.getcwd())}"
    body = f"pid={pid}:time={int(time.time())}:{fields}"
    mac = hashlib.sha256(f"{body}:{os.environ['OSC7577_TOKEN']}".encode()).hexdigest()
    frame = f"\033]7577;{body}:mac={mac}\007".encode("ascii")
    if len(frame) > 8192:
        raise ValueError
    return frame


@contextmanager
def claim_file(path, create=False):
    flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
    fd = os.open(path, flags | os.O_CREAT if create else flags, 0o600)
    with os.fdopen(fd, "r+b") as file:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        data = os.fstat(fd)
        check_record(data, path)
        if not os.path.samestat(data, path.lstat()):
            raise ValueError
        yield file


def expire_claims(current):
    # A terminal loss or a direct exec can leave a claim behind. Check
    # week-old claims on fresh starts. Give a newly observed dead
    # process another week, even if it had been running for months.
    cutoff = time.time() - 7 * 24 * 3600
    with suppress(OSError):
        for path in current.parent.iterdir():
            if (path == current or not re.fullmatch("[0-9a-f]{64}", path.name)
                    or path.lstat().st_mtime >= cutoff):
                continue
            with suppress(OSError, ValueError, OverflowError), claim_file(path) as file:
                match = CLAIM.fullmatch(file.read(87))
                if not match:
                    continue
                pid = int(match[1])
                if not pid:
                    if os.fstat(file.fileno()).st_mtime < cutoff:
                        path.unlink()
                    continue
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    file.seek(0)
                    file.write(b"0000000000")


def cancel_claim(slot, file, owner=None):
    with suppress(OSError, ValueError):
        os.write(1, resume_frame(owner=owner))
    with suppress(OSError):
        if os.path.samestat(os.fstat(file.fileno()), slot.lstat()):
            slot.unlink()


def digest(values):
    import hashlib

    return hashlib.sha256(settings_json(values).encode()).hexdigest().encode()


def retire(args):
    # If the terminal itself disappeared, keep its claim for Core recovery.
    if os.getpgrp() != os.getpid() or os.getppid() != os.getsid(0):
        return
    with suppress(OSError, ValueError, KeyError, OverflowError, RuntimeError):
        terminal = kept_terminal([], args[0] == "restore", args)
        if not terminal or not terminal[1]:
            return
        slot = state_folder("kept") / digest(terminal[0]).decode("ascii")
        with claim_file(slot) as file:
            marker = CLAIM.fullmatch(file.read(87))
            if marker and marker[3] and int(marker[3]) == os.getpid():
                owner = int(marker[1])
                if 0 < owner < 2**31:
                    try:
                        os.kill(owner, 0)
                    except ProcessLookupError:
                        cancel_claim(slot, file, owner)


def register(config, program, terminal, key, previous, cleanup):
    # One digest per terminal. Rotate it before exec, so a concurrent replay
    # cannot pass in the gap before Claude writes its new PID record.
    location, wrapped = terminal
    ready = (config.parent / ".ready").lstat()
    folder = os.stat(".")
    login = login_identity(config)
    identity = [str(config), config.stat().st_ino, ready.st_ino, ready.st_ctime_ns, login,
                os.getcwd(), folder.st_dev, folder.st_ino, os.path.realpath(program), key, wrapped]
    frame = resume_frame(config.parent.name, key, wrapped=wrapped)
    slot = state_folder("kept") / digest(location).decode("ascii")
    if not previous:
        expire_claims(slot)
    file = cleanup.enter_context(claim_file(slot, create=not previous))
    record = file.read(87)
    marker = CLAIM.fullmatch(record)
    if record and not marker:
        raise ValueError
    if previous:
        if (not marker or bool(marker[3]) != wrapped or int(marker[1]) != previous
                or marker[2] != digest([*identity, previous, int(marker[3] or 0)])):
            raise ValueError
        check_history(config, key)
        check_session(config, key, previous)
        if login_identity(config) != login:
            raise ValueError
        check_input()
    file.seek(0)
    pid = os.getpid()
    waiter = os.getppid() if wrapped else 0
    file.write(f"{pid:010} ".encode() + digest([*identity, pid, waiter]))
    if waiter:
        file.write(f" {waiter:010}".encode())
    file.truncate()
    file.flush()
    cleanup.callback(cancel_claim, slot, file)
    if os.write(1, frame) != len(frame):
        raise ValueError


def keep(config, program, env, args, key, previous, cleanup):
    try:
        terminal = kept_terminal(args, previous, sys.argv[1:])
        if (not terminal or not os.path.isabs(program) or not os.access(LSOF, os.X_OK)
                or env.get("CLAUDE_CONFIG_DIR") != str(config)):
            if previous:
                raise ValueError
            return
        if not previous:
            from uuid import uuid4

            key = str(uuid4())
        register(config, program, terminal, key, previous, cleanup)
        env.pop("OSC7577_TOKEN", None)
        env.pop("WORKBENCH_FOREGROUND", None)
        if not previous:
            args.extend(["--session-id", key])
    except (OSError, ValueError, KeyError, OverflowError, RuntimeError):
        cleanup.close()
        if previous:
            raise ValueError("Cannot verify this Claude session for recovery") from None


def launch(name, resume, previous=None):
    # Match the exact spelling also on a case-insensitive filesystem.
    if name not in os.listdir(ACCOUNTS):
        raise ValueError("No such Claude account")
    # Like Account::launch, check the user's PATH before adding Workbench's bin.
    provider(os.environ.get("PATH", ""))
    if os.pathsep in str(ROOT):
        raise ValueError("Cannot add the Workbench folder to PATH")
    with account(name) as (config, linked), open_record(ROOT / ".setup-lock") as lock:
        env = environment(config, linked)
        args = setup(env, ACCOUNTS / name, lock)
        program = provider(env.get("PATH", ""))
        if previous and linked:
            raise ValueError("Cannot recover a linked account")
        with ExitStack() as cleanup:
            if not linked and (previous or not resume):
                keep(config, program, env, args, resume, previous, cleanup)
            if resume:
                args.extend(["--resume", resume])
            record_start(name)
            sweep_handoffs()
            os.execve(program, ["claude", *args], env)


def main(args):
    os.umask(0o077)
    if args == ["profiles"] and not info(ROOT):
        return
    check_root()
    if len(args) >= 4 and args[0] == "retire" and re.fullmatch("[0-9]{1,3}", args[1]):
        retire(args[2:])
        sys.exit(int(args[1]))
    if args == ["profiles"]:
        profiles()
    elif len(args) == 2 and args[0] == "start":
        launch(args[1], None)
    elif len(args) == 3 and args[0] == "resume" and UUID.fullmatch(args[2]):
        launch(args[1], args[2])
    elif (len(args) == 4 and args[0] == "restore" and UUID.fullmatch(args[2])
          and re.fullmatch("[1-9][0-9]{0,9}", args[3]) and int(args[3]) < 2**31):
        launch(args[1], args[2], int(args[3]))
    else:
        raise ValueError("Expected profiles, start ACCOUNT or resume ACCOUNT UUID")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (UnicodeError, RecursionError):
        sys.exit("workbench: Invalid account record")
    except (OSError, ValueError) as error:
        sys.exit(f"workbench: {error}")
