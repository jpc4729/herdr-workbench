"""Smoke-test the standalone workbench command with real fzf and fake agents."""

import errno
import fcntl
import json
import os
import pty
import re
import select
import shlex
import shutil
import signal
import sqlite3
import struct
import subprocess
import sys
import tempfile
import termios
import time
from contextlib import closing
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
HELPERS = REPO / "workbench-cli/helpers"
PARTS = ("accounts", "data", "discovery", "keys", "render", "sessions", "usage")
WORKBENCH = REPO / "bin/workbench"
RENDERER = REPO / "workbench-cli/target/release/workbench-render"
THREAD = "01234567-89ab-7def-8123-456789abcdef"
CONVERSATION = "12345678-89ab-4def-8123-456789abcdef"
CODEX_APPROVAL = "--ask-for-approval=on-request"


def account(used, saved):
    """A logged-in .claude.json with limits at used percent, saved at the time saved."""
    resets = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() + 3600))
    window = {"utilization": used, "resets_at": resets}
    return {
        "oauthAccount": {"accountUuid": "account"},
        "cachedUsageUtilization": {
            "utilization": {"five_hour": window, "seven_day": window},
            "fetchedAtMs": int(saved * 1000),
        },
    }


def transcript(path, cwd, prompt):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {"cwd": str(cwd), "lastPrompt": prompt},
            ensure_ascii=False,
            separators=(",", ":"),
        )
        + "\n",
        encoding="utf-8",
    )


def profile_config(root, name):
    tool = name.split("-")[0]
    folder = root / "accounts" / name
    config = folder / (".gemini" if tool == "agy" else f".{tool}")
    config.mkdir(parents=True, exist_ok=True)
    (root / ".workbench-root").touch(mode=0o600)
    (folder / ".ready").write_text("agy@example.com" if tool == "agy" else "")
    if tool in ("codex", "grok"):
        (config / "auth.json").write_text("{}")
    if tool == "codex":
        (config / "config.toml").write_text('cli_auth_credentials_store = "file"\n')
    return config


def fake(tool, args):
    if tool in ("claude", "codex", "agy", "grok"):
        variables = {"claude": "CLAUDE_CONFIG_DIR", "codex": "CODEX_HOME", "agy": "GEMINI_HOME", "grok": "GROK_HOME"}
        home = Path(os.environ[variables[tool]]).parent
        assert home.parent.name == "accounts" and home.name.startswith(tool + "-")
        assert (Path.home() == home) == (tool == "agy")
    if tool == "hc" and args == ["ls", "--json"]:
        print(os.environ["WORKBENCH_TEST_TERMINALS"])
        return
    if tool == "herdr-app":
        assert os.environ["HERDR_APP_HOME"] == os.environ["WORKBENCH_TEST_APP_HOME"]
    if tool == "herdr-app" and args == ["ls"]:
        print(os.environ["WORKBENCH_TEST_WINDOW"])
        return
    if tool == "herdr":
        if args == ["agent", "list"]:
            print(os.environ["WORKBENCH_TEST_AGENTS"])
            return
        if args[:2] == ["agent", "read"]:
            return
        assert args[:2] == ["agent", "focus"], args
    if tool == "claude" and args[:2] == ["-p", "/usage"]:
        # The limits refresh of workbench: save new limits, as claude does.
        state = Path(os.environ["CLAUDE_CONFIG_DIR"]) / ".claude.json"
        state.write_text(json.dumps(account(90, time.time())))
        return
    if tool == "codex" and args == ["app-server"]:
        second = Path(os.environ["CODEX_HOME"]).parent.name == "codex-1"
        for line in sys.stdin:
            request = json.loads(line)
            if request["method"] == "initialize":
                result = {}
            elif request["method"] == "account/rateLimits/read":
                window = {
                    "windowDurationMins": 300,
                    "usedPercent": 81 if second else 42,
                }
                result = {"rateLimits": {"primary": window}}
            elif request["method"] == "account/read":
                result = {"account": {"email": "codex@example.com", "planType": "pro"}}
            elif request["method"] == "thread/list":
                result = {
                    "data": [
                        {
                            "id": THREAD,
                            "cwd": os.environ["WORKBENCH_TEST_CWD"],
                            "updatedAt": int(time.time()),
                            "name": "Team thread" if second else "Known Codex thread",
                        }
                    ]
                }
            else:
                assert request["method"] == "initialized", request
                continue
            print(json.dumps({"id": request["id"], "result": result}), flush=True)
        return
    if tool == "agy" and args[:2] == ["conversations", "list"]:
        assert args[2:] == ["--limit", "0", "--sort", "age"]
        print("ID SIZE MODIFIED STATUS TITLE")
        print(CONVERSATION, "1.2 MB 2026-12-01 07:00 idle Known agy session")
        return
    if tool == "agy" and args == ["usage", "--json"]:
        bucket = {"id": "gemini-5h", "window": "5h", "remaining_fraction": 0.7}
        data = {"groups": [{"buckets": [bucket]}]}
        command = {"name": "usage", "data": data}
        print(json.dumps({"status": "SUCCESS", "command": command}))
        return
    if tool == "agy" and args == ["login", "--status"]:
        print("Signed in as agy@example.com (Google OAuth).")
        return
    if tool == "shell" and args:
        os.execvp("zsh", ["zsh", "-f", *args])
    assert tool in ("claude", "codex", "agy", "grok", "shell", "herdr", "herdr-app"), (
        tool
    )
    variables = {
        "claude": "CLAUDE_CONFIG_DIR",
        "codex": "CODEX_HOME",
        "agy": "GEMINI_HOME",
        "grok": "GROK_HOME",
    }
    profile = os.environ[variables[tool]] if tool in variables else None
    with open(os.environ["WORKBENCH_TEST_LOG"], "a", encoding="utf-8") as log:
        print(json.dumps([tool, os.getcwd(), profile, *args]), file=log)


def run_picker(
    command,
    env,
    args=(),
    key=b"",
    ready=lambda output: True,
    expected_exit=0,
    cwd=None,
    pointer="▌",
    follow_up=(),
):
    """Send key when fzf is ready, then each follow-up key after its preview appears."""
    pid, tty = pty.fork()
    if not pid:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 150, 0, 0))
        if cwd:
            os.chdir(cwd)
        os.execve(command, ["workbench", *args], env)

    output = b""
    deadline = time.monotonic() + 15
    try:
        while time.monotonic() < deadline:
            if key and pointer.encode() in output and ready(output):
                os.write(tty, key)
                key = b""
            elif not key and follow_up and follow_up[0][0] in output:
                assert not Path(env["WORKBENCH_TEST_LOG"]).exists(), (
                    "workbench launched before Enter"
                )
                os.write(tty, follow_up[0][1])
                follow_up = follow_up[1:]
                output = b""
            if not select.select([tty], [], [], 0.05)[0]:
                continue
            try:
                data = os.read(tty, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break
            if not data:
                break
            output += data
        else:
            os.killpg(pid, signal.SIGKILL)
            raise AssertionError((args, output[-600:].decode(errors="replace")))
    finally:
        os.close(tty)
        _, status = os.waitpid(pid, 0)
    assert (
        not key and not follow_up and os.waitstatus_to_exitcode(status) == expected_exit
    ), (
        args,
        status,
        output[-600:].decode(errors="replace"),
    )


def managed_data(root, env, cwd):
    """Check the same account IDs in the Herdr lists and the fzf feed."""
    home = root / "downloads/managed home"
    (home / ".local/src/personal/private/main").mkdir(parents=True)
    (home / ".claude").mkdir()
    private = root / "downloads/isolated workbench"
    checkout = private / "projects/acme/widgets/main"
    checkout.mkdir(parents=True)
    (private / "tmp").mkdir()
    ids = [
        "claude-default",
        "claude-1",
        "codex-default",
        "codex-1",
        "agy-default",
        "agy-1",
        "grok-default",
    ]
    accounts = private / "accounts"
    for owner, readings in {
        "codex-1": "codex\t42\t-\t-\t-\t1234\n",
        "agy-default": "agy\t31\t-\t-\t-\t1234\nagy-3p\t71\t-\t-\t-\t1234\n",
        "agy-1": "agy\t32\t-\t-\t-\t1234\nagy-3p\t72\t-\t-\t-\t1234\n",
    }.items():
        cache = accounts / owner / ".cache/workbench-limits"
        cache.mkdir(parents=True)
        (cache / "readings").write_text(readings)
    slug = re.sub(r"[^a-zA-Z0-9]", "-", str(cwd))
    for name in ("claude-default", "claude-1", "claude-2"):
        config = accounts / name / ".claude"
        transcript(config / "projects" / slug / "same.jsonl", cwd, name)
        if name in ids:
            (config.parent / ".ready").touch(mode=0o600)
        (config / ".claude.json").write_text(json.dumps(account(24, time.time())))
    # A running session must not hide the same ID owned by a second account.
    active = accounts / "claude-default/.claude/sessions"
    active.mkdir()
    (active / "live.json").write_text(
        json.dumps({"pid": os.getpid(), "sessionId": "same"})
    )
    transcript(home / ".claude/projects" / slug / "private.jsonl", cwd, "Personal")
    (home / ".claude.json").write_text(json.dumps(account(99, time.time())))

    # The Rust launcher scopes each helper. Record every other provider invocation.
    tools = root / "scripts/managed"
    tools.mkdir()
    probe = tools / "workbench"
    probe.write_text(
        "#!/bin/sh\n"
        'if [ "$1" != --account-helper ]; then echo "$0" >> "$WORKBENCH_TEST_LOG"; exit 1; fi\n'
        'cache="$WORKBENCH_ROOT/accounts/$2/.cache/workbench-limits"\n'
        'case "$3" in\n'
        '  sessions) [ "$4" = --exact ] && [ "$5" = "$PWD" ] || exit 1\n'
        '    echo "$2" >> "$WORKBENCH_TEST_LOG.probes"\n'
        '    printf "thread\\t%s\\t1234\\t%s session\\n" "$5" "$2";;\n'
        '  read) cat "$cache/readings";;\n'
        '  accounts) cat "$cache/accounts";;\n'
        '  refresh) echo "$2" >> "$WORKBENCH_TEST_LOG.refresh";;\n'
        "  *) exit 1;;\n"
        "esac\n"
    )
    probe.chmod(0o755)
    for tool in ("claude", "codex", "agy", "grok"):
        (tools / tool).symlink_to(probe)

    def configs(names):
        folders = {name: ".gemini" if name.startswith("agy") else "." + name.split("-")[0] for name in names}
        return "\n".join(str(private / "accounts" / name / folder) for name, folder in folders.items())

    env = {
        **env,
        "HOME": str(home),
        "PATH": f"{tools}:{env['PATH']}",
        "WORKBENCH_ROOT": str(private),
        "WORKBENCH_BIN": str(probe),
        "WORKBENCH_ACCOUNTS": "\n".join(ids),
        "WORKBENCH_CONFIGS": configs(ids),
        "FZF_COLUMNS": "160",
        "FZF_LINES": "50",
    }

    def data(*args, accounts=env["WORKBENCH_ACCOUNTS"], blocked=False):
        child = {**env, "WORKBENCH_ACCOUNTS": accounts}
        child["WORKBENCH_CONFIGS"] = configs((accounts or "").splitlines())
        if accounts is None:
            del child["WORKBENCH_ACCOUNTS"]
            child["TMPDIR"] = str(home / "missing")
        run = subprocess.run(
            ["zsh", "-f", HELPERS / "workbench-data.zsh", *args],
            env=child,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if blocked:
            assert run.returncode == 1, run
            return
        assert run.returncode == 0, run
        assert not run.stderr, run.stderr
        return [row.split("\t") for row in run.stdout.splitlines()]

    for no_accounts in (None, ""):
        assert data("profiles", accounts=no_accounts) == []
        assert data("sessions", accounts=no_accounts) == []
        assert data("repos", accounts=no_accounts) == [
            ["acme/widgets", "widgets", str(checkout), "0"]
        ]
        data("pin", "acme/widgets", accounts=no_accounts)
        assert (private / "pins").read_text() == "acme/widgets\n"
        assert data("pins", accounts=no_accounts) == [
            ["acme/widgets", "widgets", str(checkout), "1"]
        ]
        data("unpin", "acme/widgets", accounts=no_accounts)
    assert data("profiles", accounts="grok-default") == [
        ["grok-default", "grok-default", "grok", "-", "-", "-", "1"]
    ]
    profiles = data("profiles")
    assert [row[0] for row in profiles if row[0]] == ids
    assert [row[:3] for row in profiles[:4]] == [
        [name, name, name.split("-")[0]] for name in ids[:4]
    ]
    assert [row[3] for row in profiles[:4]] == ["24%", "24%", "-", "42%"]
    assert profiles[4:] == [
        ["agy-default", "agy-default · Gemini", "agy", "31%", "-", "-", "0"],
        ["", "Claude/GPT", "agy", "71%", "-", "-", "0"],
        ["agy-1", "agy-1 · Gemini", "agy", "32%", "-", "-", "0"],
        ["", "Claude/GPT", "agy", "72%", "-", "-", "0"],
        ["grok-default", "grok-default", "grok", "-", "-", "-", "0"],
    ], profiles
    assert data("repos") == [["acme/widgets", "widgets", str(checkout), "0"]]
    data("pin", "acme/widgets")
    assert data("repos") == [["acme/widgets", "widgets", str(checkout), "1"]]
    assert (private / "pins").read_text() == "acme/widgets\n"
    assert not Path(env["WORKBENCH_TEST_LOG"]).exists()
    assert not Path(env["WORKBENCH_TEST_LOG"] + ".probes").exists()
    saved = accounts / "claude-1/.claude/projects" / slug / "same.jsonl"
    expected = sorted(
        [
            ("r", str(saved), "claude-1"),
            ("a", "thread", "agy-default"),
            ("a", "thread", "agy-1"),
            ("x", "thread", "codex-default"),
            ("x", "thread", "codex-1"),
        ]
    )
    with saved.open("a") as out:
        print(
            json.dumps(
                {"customTitle": 'José\t"draft"\nin \\notes'}, separators=(",", ":")
            ),
            file=out,
        )
    sessions = data("sessions")
    assert sorted((r[0], r[1], r[3]) for r in sessions) == expected
    assert next(r[6:] for r in sessions if r[0] == "r") == ['José "draft" in \\notes']
    picker = Path(env["TMPDIR"]) / "managed"
    picker.mkdir()
    data("prepare", picker, "here", "", "0", "")
    items = [
        row.split("\t") for row in (picker / "items").read_text().split("\0") if row
    ]
    assert [r[1] for r in items if r[0] == "n"] == ids
    for owner, primary, secondary in (
        ("agy-default", "31%", "71%"),
        ("agy-1", "32%", "72%"),
    ):
        item = next(row[2] for row in items if row[1] == owner)
        gemini, other = item.splitlines()
        assert owner in gemini and primary in gemini
        assert "Claude/GPT" in other and secondary in other
    assert (
        sorted((r[0], r[1], r[4]) for r in items if r[0] in ("r", "x", "a")) == expected
    )
    assert not Path(env["WORKBENCH_TEST_LOG"]).exists()

    def details(kind, owner, lines):
        return subprocess.check_output(
            [
                "zsh",
                "-f",
                "-c",
                'source "$1"; _workbench_key "$2" details "$4" thread "$3" "$5"',
                "zsh",
                HELPERS / "workbench-data.zsh",
                picker,
                checkout,
                kind,
                owner,
            ],
            env={**env, "FZF_PREVIEW_LINES": str(lines)},
            text=True,
        )

    preview = details("x", "codex-1", 30)
    assert preview.count("Claude/GPT") == 2
    assert "codex-1 session" in preview and "codex-default session" not in preview
    assert "acme/widgets/main" in preview and str(private) not in preview
    compact = details("a", "agy-1", 7)
    assert "32%" in compact and "72%" in compact and "71%" not in compact
    assert "Claude/GPT" not in details("a", "agy-1", 6)
    # Tab on a saved Claude session skips other tools in any order.
    (picker / "limits").write_text("claude-default\ncodex-1\nclaude-1\n")
    subprocess.run(
        [
            "zsh",
            "-f",
            "-c",
            'source "$1"; _workbench_cycle "$2" 1 r claude-default',
            "zsh",
            HELPERS / "workbench-data.zsh",
            picker,
        ],
        env=env,
        check=True,
    )
    assert (picker / "fixed").read_text().strip() == "claude-1"
    # Matching transcripts still cannot be resumed over an active session.
    destination = accounts / "claude-default/.claude/projects" / slug / saved.name
    destination.write_bytes(saved.read_bytes())
    data("copy", saved, "claude-default", blocked=True)
    (active / "live.json").unlink()
    data("copy", saved, "claude-default")
    # A deliberate Claude transfer never creates a personal profile.
    source = saved.with_name("transfer.jsonl")
    transcript(source, cwd, "Transfer")
    target = accounts / "claude-default/.claude/projects" / slug / source.name
    data("copy", source, "claude-default")
    assert target.read_bytes() == source.read_bytes()
    assert not (home / ".claude-claude-default").exists()
    data("copy", source, "claude-2", blocked=True)
    data("copy", source, "codex-1", blocked=True)
    target.unlink()
    target.symlink_to(home / ".claude/redirect")
    data("copy", source, "claude-default", blocked=True)
    assert not (home / ".claude/redirect").exists()
    (private / "pins").unlink()
    (private / "pins").symlink_to(home / "personal-pins")
    data("pins", blocked=True)
    data("repos", blocked=True)
    data("pin", "other/repo", blocked=True)
    assert not (home / "personal-pins").exists()
    assert data("accounts", accounts="") == []
    assert data("accounts", "--refresh", accounts="") == []
    assert not Path(env["WORKBENCH_TEST_LOG"] + ".refresh").exists()
    now = int(time.time())
    before = str(now - 60)
    default = accounts / "claude-default/.claude"
    work = accounts / "claude-work/.claude"
    work.mkdir(parents=True)
    for folder, age in ((default, 60), (work, 2 * 86400)):
        info = account(42, now - age)
        info["oauthAccount"].update(
            emailAddress="me@example.com", planDisplayName="Max"
        )
        window = info["cachedUsageUtilization"]["utilization"]
        window["five_hour"] = {"utilization": 12, "resets_at": "2021-01-01T00:00:00Z"}
        window["seven_day"] = {"utilization": 42}
        (folder / ".claude.json").write_text(json.dumps(info))
    # With no session window yet, the week stays in its own column.
    saved_work = (work / ".claude.json").read_text()
    window["five_hour"] = None
    window["seven_day"]["resets_at"] = "2999-01-01T00:00:00Z"
    (work / ".claude.json").write_text(json.dumps(info))
    assert data("profiles", accounts="claude-work")[0][3:5] == ["-", "42%"]
    (work / ".claude.json").write_text(saved_work)
    broken = accounts / "claude-broken/.claude"
    broken.mkdir(parents=True)
    (broken / ".claude.json").write_text("{")
    empty = accounts / "claude-empty/.claude"
    empty.mkdir(parents=True)
    codex = accounts / "codex-1/.codex"
    codex.mkdir()
    (codex / "auth.json").touch()
    (codex.parent / ".cache/workbench-limits/accounts").write_text(
        f"codex\t\tok\tcodex@example.com\tpro\t27\t1\t24\t\t{before}\t{before}\n"
    )
    agy = accounts / "agy-1"
    (agy / ".cache/workbench-limits/accounts").write_text(
        "agy\tGemini\tok\tagy@example.com\t\t\t\t\t\t\t\n"
        "agy\tClaude/GPT\tok\tagy@example.com\t\t\t\t\t\t\t\n"
    )
    grok = accounts / "grok-1/.cache/workbench-limits"
    grok.mkdir(parents=True)
    (grok.parent.parent / ".grok").mkdir()
    (grok.parent.parent / ".grok/auth.json").touch()
    (grok / "accounts").write_text(
        f"grok\t\tok\tgrok@example.com\tUltra\t\t\t38\t1893456000\t{before}\t{before}\n"
    )
    (grok / "readings").write_text(f"grok\t-\t-\t38\t1893456000\t{before}\n")
    assert data("profiles", accounts="grok-1")[0][3:5] == ["-", "38%"]
    owners = (
        "claude-default\nclaude-broken\nclaude-empty\nclaude-work\n"
        "codex-default\ncodex-1\nagy-1\ngrok-default\ngrok-1"
    )
    blank = [""] * 9
    assert data("accounts", accounts=owners) == [
        [
            "claude",
            "claude-default",
            "",
            str(default),
            "ok",
            "me@example.com",
            "Max",
            "0",
            "1609459200",
            "42",
            "",
            before,
            "",
            "claude-work",
        ],
        ["claude", "claude-broken", "", str(broken), "unreadable", *blank],
        ["claude", "claude-empty", "", str(empty), "out", *blank],
        [
            "claude",
            "claude-work",
            "",
            str(work),
            "ok",
            "me@example.com",
            "Max",
            "0",
            "1609459200",
            "42",
            "",
            str(now - 2 * 86400),
            "",
            "claude-default",
        ],
        [
            "codex",
            "codex-default",
            "",
            str(accounts / "codex-default/.codex"),
            "out",
            *blank,
        ],
        [
            "codex",
            "codex-1",
            "",
            str(codex),
            "ok",
            "codex@example.com",
            "pro",
            "",
            "1",
            "24",
            "",
            before,
            before,
            "",
        ],
        [
            "agy",
            "agy-1",
            "Gemini",
            str(agy / ".gemini"),
            "ok",
            "agy@example.com",
            *([""] * 8),
        ],
        [
            "agy",
            "agy-1",
            "Claude/GPT",
            str(agy / ".gemini"),
            "ok",
            "agy@example.com",
            *([""] * 8),
        ],
        [
            "grok",
            "grok-default",
            "",
            str(accounts / "grok-default/.grok"),
            "out",
            *blank,
        ],
        [
            "grok",
            "grok-1",
            "",
            str(grok.parent.parent / ".grok"),
            "ok",
            "grok@example.com",
            "Ultra",
            "",
            "",
            "38",
            "1893456000",
            before,
            before,
            "",
        ],
    ]
    refreshed = data("accounts", "--refresh", accounts=owners)
    probes = Path(env["WORKBENCH_TEST_LOG"] + ".refresh")
    assert sorted(probes.read_text().splitlines()) == ["agy-1", "claude-work"]
    stamp = work.parent / ".cache/workbench/claude-work"
    assert refreshed[3][12] == str(int(stamp.stat().st_mtime))
    assert not (home / ".cache").exists()
    probes.unlink()
    data("accounts", "--refresh", accounts="claude-work")
    assert not probes.exists()
    future = now + 3600
    os.utime(stamp, (future, future))
    (work / ".claude.json").write_text(json.dumps(account(30, future)))
    assert data("accounts", accounts="claude-work")[0][11:13] == ["", ""]
    data("accounts", "--refresh", accounts="claude-work")
    assert probes.read_text().splitlines() == ["claude-work"]
    assert not Path(env["WORKBENCH_TEST_LOG"]).exists()


def test(root):
    os.umask(0o077)
    bin_dir = root / "scripts/bin"
    home = root / "downloads/home"
    # This root is too long for fzf's socket. Only the short fixture refreshes.
    private = root / "downloads" / ("workbench " + "x" * 60)
    checkout = private / "projects/acme/widgets/main"
    nested = checkout / "a folder"
    profile = profile_config(private, "claude-work")
    project = profile / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(checkout))
    tmp = root / "logs" / ("tmp-" + "x" * 104)
    for path in (bin_dir, nested, tmp, home / ".claude"):
        path.mkdir(parents=True, exist_ok=True)
    transcript(project / "claude-id.jsonl", checkout, "Known Claude transcript")
    (profile / ".claude.json").write_text(json.dumps(account(15, time.time())))
    for tool in (
        "awk",
        "bash",
        "cat",
        "chmod",
        "cmp",
        "cp",
        "dirname",
        "env",
        "fzf",
        "git",
        "head",
        "jq",
        "mkdir",
        "mktemp",
        "mv",
        "rg",
        "rm",
        "stty",
        "tail",
        "touch",
        "zsh",
    ):
        command = shutil.which(tool)
        assert command, f"{tool} is needed for this test"
        (bin_dir / tool).symlink_to(command)
    (bin_dir / "python3").symlink_to(sys.executable)
    log = root / "logs/dispatch"
    # The launcher clears the caller's environment for each provider.
    fake_tool = bin_dir / "claude"
    fake_tool.write_text(
        "#!/bin/sh\n"
        f"export WORKBENCH_TEST_LOG={shlex.quote(str(log))}\n"
        f"export WORKBENCH_TEST_CWD={shlex.quote(str(nested))}\n"
        f"exec {shlex.quote(sys.executable)} -I {shlex.quote(str(Path(__file__).resolve()))} "
        '"${0##*/}" "$@"\n'
    )
    fake_tool.chmod(0o755)
    (bin_dir / "shell").symlink_to(fake_tool)
    env = {
        "PATH": str(bin_dir),
        "HOME": str(home),
        "TMPDIR": str(tmp),
        "TERM": "xterm-256color",
        "SHELL": str(bin_dir / "shell"),
        "WORKBENCH_ROOT": str(private),
        "WORKBENCH_LAYOUT": "flat",
        "HERDR_APP_HOME": str(home / "unrelated"),
        "WORKBENCH_TEST_APP_HOME": str(private / "herdr-app"),
        "FZF_DEFAULT_OPTS": "--expect=alt-enter",
        "CLAUDE_CONFIG_DIR": "inherited",
        "CODEX_HOME": str(home / ".codex"),
        "WORKBENCH_TEST_LOG": str(log),
    }
    managed_data(root, env, nested)

    def case(
        want,
        args=(),
        key=b"",
        command=WORKBENCH,
        env=env,
        ready=lambda output: True,
        cwd=None,
        pointer="▌",
        follow_up=(),
    ):
        def loaded(output):
            return not any(Path(env["WORKBENCH_ROOT"]).glob("tmp/*/loading")) and ready(
                output
            )

        run_picker(
            command,
            env,
            args,
            key,
            loaded,
            cwd=cwd,
            pointer=pointer,
            follow_up=follow_up,
        )
        got = (
            [json.loads(line) for line in log.read_text().splitlines()]
            if log.exists()
            else []
        )
        assert got == [want], got
        log.unlink()

    def rows(env, owners="claude-work"):
        """Read the picker rows using only the accounts selected by its launcher."""
        run = subprocess.run(
            [
                "zsh",
                "-f",
                "-c",
                'source "$1"; _workbench_projects; _workbench_rows "$src" flat "" "$dirs[@]"',
                "zsh",
                HELPERS / "workbench-data.zsh",
            ],
            env={
                **env,
                "WORKBENCH_BIN": str(WORKBENCH),
                "WORKBENCH_ACCOUNTS": owners,
                "WORKBENCH_CONFIGS": str(profile_config(Path(env["WORKBENCH_ROOT"]), owners)),
            },
            capture_output=True,
            text=True,
            check=True,
        )
        assert not run.stderr, run.stderr
        return [row.split("\t") for row in run.stdout.split("\0") if row]

    # A running session has no resume row, also beside a sessions file that does
    # not parse, and a pid that is not positive names no running session.
    sessions = profile / "sessions"
    sessions.mkdir()
    (sessions / "0.json").write_text('{"pid": 1, "sessionId": "')
    resume = ["r", str(project / "claude-id.jsonl")]
    for pid, shown in ((os.getpid(), False), (0, True), (-1, True)):
        (sessions / "1.json").write_text(
            json.dumps({"pid": pid, "sessionId": "claude-id"})
        )
        found = resume in [row[:2] for row in rows(env)]
        assert found == shown, (pid, found)
        (sessions / "0.json").unlink(missing_ok=True)
    shutil.rmtree(sessions)

    # Claude replaces each non-ASCII character of the project path with a dash.
    accented = root / "downloads/josé"
    place = accented / "projects/acme/widgets/main"
    place.mkdir(parents=True)
    saved = (
        profile_config(accented, "claude-work")
        / "projects"
        / re.sub(r"[^a-zA-Z0-9]", "-", str(place))
        / "accented.jsonl"
    )
    transcript(saved, place, "Accented path")
    found = rows({**env, "WORKBENCH_ROOT": str(accented), "LANG": "en_US.UTF-8"})
    assert [row[1] for row in found if row[0] == "r"] == [str(saved)], found

    # Enter must follow the displayed choice. Only curl can update the prompt
    # when profile a refreshes from 10% to 90% while the picker is open.
    refreshed = root / "r"
    place = refreshed / "projects/acme/widgets/main"
    place.mkdir(parents=True)
    with_curl = root / "scripts/curl"
    with_curl.mkdir()
    (with_curl / "curl").symlink_to(shutil.which("curl"))
    for path, name in ((bin_dir, "a"), (f"{with_curl}:{bin_dir}", "b")):
        for suffix, used, at in (
            ("a", 10, time.time() - 3600),
            ("b", 50, time.time()),
        ):
            config = profile_config(refreshed, f"claude-{suffix}")
            (config / ".claude.json").write_text(json.dumps(account(used, at)))
        stamp = refreshed / "accounts/claude-a/.cache/workbench/claude-a"
        stamp.unlink(missing_ok=True)
        prompt = f"claude-{name} {10 if name == 'a' else 50}% ❯".encode()
        case(
            ["claude", str(place), str(refreshed / f"accounts/claude-{name}/.claude")],
            key=b"\r",
            env={**env, "PATH": str(path), "WORKBENCH_ROOT": str(refreshed)},
            ready=lambda output, prompt=prompt: (
                any(refreshed.glob("tmp/*/ended")) and prompt in output
            ),
        )

    # --here starts the lowest-usage account or resumes a session with its owner.
    here = root / "here"
    notes = root / "downloads/my notes"
    notes.mkdir(parents=True)
    low = profile_config(here, "claude-low")
    high = profile_config(here, "claude-high")
    for config, used in ((high, 60), (low, 20)):
        (config / ".claude.json").write_text(json.dumps(account(used, time.time())))
    saved = (
        high / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(notes)) / "here-id.jsonl"
    )
    transcript(saved, notes, "Tidy the notes")
    here_env = {**env, "WORKBENCH_ROOT": str(here)}

    # The Herdr app reads these lists and starts a profile without a terminal.
    def direct(*args, env=here_env, cwd=notes, error=None, command=WORKBENCH):
        run = subprocess.run(
            [command, *args],
            env=env,
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        assert run.returncode == (1 if error else 0), run
        assert run.stderr == (f"workbench: {error}\n" if error else ""), run
        return [row.split("\t") for row in run.stdout.splitlines()]

    # An installed copy needs its sibling renderer only for the two pickers.
    copy = root / "scripts/installed"
    copy.mkdir()
    for name in (
        *(f"workbench-{part}.zsh" for part in PARTS),
        "workbench-codex.py",
        "workbench-agy.py",
        "workbench-limits.py",
    ):
        shutil.copy(HELPERS / name, copy / name)
    installed = copy / "workbench"
    shutil.copy(RENDERER.with_name("workbench"), installed)
    renderer = copy / "workbench-render"
    listed = direct("--list", "profiles", command=installed)
    assert [row[:5] + row[6:] for row in listed] == [
        ["claude-high", "claude-high", "claude", "60%", "60%", "0"],
        ["claude-low", "claude-low", "claude", "20%", "20%", "1"],
    ], listed
    assert direct("--list", "repos") == []
    assert direct("--list", "pins") == []

    # Only the first user message identifies a worker. A coordinator can
    # quote the entire task later in the conversation.
    task = "Brief: /b.md. Report: /r.md. Coordinator: t7t. Mode: send. Workbench depth: 1."
    for messages, title in (
        ([task, "Continue"], "worker: Tidy the notes"),
        (["Start", task], "Tidy the notes"),
        (["Brief: /b.md. Workbench depth: 1. Model: default."], "Tidy the notes"),
        (["What is Coordinator: t5. Mode: quiet.?"], "Tidy the notes"),
    ):
        transcript(saved, notes, "Tidy the notes")
        with saved.open("a") as stream:
            for text in messages:
                event = {"type": "user", "message": {"content": text}}
                print(json.dumps(event, separators=(",", ":")), file=stream)
        [row] = direct("--list", "sessions")
        assert row[:4] == ["r", str(saved), "claude", "claude-high"]
        assert row[5:] == [str(notes), title], row
    transcript(saved, notes, "Tidy the notes")

    # These names share one Claude project slug. A full list for one
    # folder must not crowd out the other one or expose misplaced files.
    busy = notes.with_name("my-notes")
    other = notes.with_name("more]notes")
    busy.mkdir()
    other.mkdir()
    for n in range(61):
        transcript(saved.with_name(f"busy-{n}.jsonl"), busy, "Busy")
    transcript(saved.with_name("misplaced.jsonl"), other, "Misplaced")
    folder = high / "projects" / re.sub(r"[^a-zA-Z0-9]", "-", str(other))
    transcript(folder / "more.jsonl", other, "Other")
    batch = direct("--sessions-batch", busy, notes, other, notes)
    assert len(batch) == 32, batch
    assert sum(row[5:] == [str(busy), "Busy"] for row in batch) == 30
    assert [row[5:] for row in batch if row[5] == str(notes)] == [[str(notes), "Tidy the notes"]]
    assert [row[5:] for row in batch if row[5] == str(other)] == [[str(other), "Other"]]
    for bad in ("relative", "/path\tname"):
        direct("--sessions-batch", notes, bad, error="sessions needs absolute folder paths without control characters")

    def change(action, key, **kwargs):
        return direct(f"--{action}", key, env=env, command=installed, **kwargs)

    assert change("pin", "acme/widgets") == [["acme/widgets"]]
    for _ in range(2):
        assert change("pin", "other/repo") == [["acme/widgets"], ["other/repo"]]
    change("pin", "../widgets", error="expected owner/repo")
    assert direct("--list", "repos", env=env, command=installed) == [
        ["acme/widgets", "widgets", str(checkout), "1"]
    ]
    for _ in range(2):
        assert change("unpin", "other/repo") == [["acme/widgets"]]
    assert change("unpin", "acme/widgets") == []
    direct("--here", "--start", "missing", error="invalid account ID")
    assert not log.exists()
    direct("--here", "--start", "claude-high", command=installed)
    assert json.loads(log.read_text()) == ["claude", str(notes), str(high)]
    log.unlink()

    # A missing or failed renderer must not launch a partial selection.
    def blocked_picker(error):
        direct("partial", command=installed, env=env, error=error)
        direct("--here", command=installed, error=error)
        assert not log.exists()

    blocked_picker(f"cannot use {renderer}. Reinstall workbench and workbench-render together.")
    renderer.write_text('#!/bin/sh\nprintf "c\\t.\\tpartial\\t.\\t\\0"\nexit 1\n')
    renderer.chmod(0o755)
    blocked_picker("workbench-render failed to render the list")
    renderer.unlink()
    renderer.symlink_to(RENDERER)

    def on_low(output):
        """The session shows, and the pointer has moved from high to low."""
        selected = output.rsplit("▸".encode(), 1)[-1].split(b"\r", 1)[0]
        return b"Tidy the notes" in output and b"low" in selected

    case(
        ["claude", str(notes), str(high)],
        ("--here", "--account", "claude-high"),
        b"\r",
        env=here_env,
        cwd=notes,
        pointer="▸",
        ready=lambda output: b"Tidy the notes" in output,
    )
    direct("--account", "claude-absent", error="unavailable account claude-absent")
    case(
        ["claude", str(notes), str(low)],
        ("--here",),
        b"\r",
        env=here_env,
        cwd=notes,
        pointer="▸",
        ready=on_low,
    )
    # Down from low passes the Sessions title, which Enter skips, to the session.
    case(
        ["claude", str(notes), str(high), "--resume", "here-id"],
        ("--here",),
        b"\x1b[B\x1b[B\r",
        env=here_env,
        cwd=notes,
        pointer="▸",
        ready=on_low,
    )
    run_picker(
        WORKBENCH,
        here_env,
        ("--here",),
        key=b"\x1b",
        expected_exit=1,
        cwd=notes,
        pointer="▸",
    )
    assert not log.exists()
    # Projects and pins are available before the first account is connected.
    empty = root / "empty"
    first = empty / "projects/other/first/main"
    first.mkdir(parents=True)
    (empty / ".workbench-root").touch(mode=0o600)
    fresh = {**env, "WORKBENCH_ROOT": str(empty)}
    transcript(
        home / ".claude/projects" / saved.parent.name / saved.name, notes, "Private"
    )
    assert direct("--list", "profiles", env=fresh) == []
    assert direct("--list", "sessions", env=fresh) == []
    assert direct("--pin", "other/first", env=fresh) == [["other/first"]]
    assert direct("--list", "repos", env=fresh) == [
        ["other/first", "first", str(first), "1"]
    ]
    assert (empty / "pins").read_text() == "other/first\n"
    # Spaces refreshes only pinned checkouts, even with no agent running.
    projects = empty / "projects"
    (first / ".git").mkdir()
    (first.parent / "feature").mkdir()
    for name in ("feat10", "feat2", "bad\tname", ".hidden"):
        (projects / "acme/widgets" / name).mkdir(parents=True)
    (projects / "acme/unpinned/main").mkdir(parents=True)
    (projects / ".hidden/repo/main").mkdir(parents=True)
    (projects / "acme/.hidden/main").mkdir(parents=True)
    (empty / "outside/repo/main").mkdir(parents=True)
    (projects / "linked").symlink_to(empty / "outside")
    (projects / "acme/link").symlink_to(empty / "outside/repo")
    (projects / "acme/widgets/alias").symlink_to(empty / "outside/repo/main")
    (empty / "pins").write_text(
        "other/first\nacme/gone\n../outside\n.hidden/repo\nacme/.hidden\n"
        "linked/repo\nacme/link\nacme/widgets\nother/first\n"
    )
    account_home = profile_config(empty, "codex-1").parent
    pinned = [
        ["other/first", "first", str(first), "1"],
        ["acme/widgets", "widgets", str(projects / "acme/widgets/feat2"), "1"],
    ]
    assert direct("--list", "pins", env=fresh, command=installed) == pinned
    assert not (account_home / "tmp").exists()
    assert direct("--list", "repos", env=fresh)[:2] == pinned
    projects.rename(empty / "moved")
    projects.symlink_to(empty / "moved")
    assert direct("--list", "pins", env=fresh) == []
    assert not (home / ".local").exists() and not log.exists()

    case(["claude", str(checkout), str(profile)], key=b"\r")
    case(
        ["claude", str(checkout), str(profile), "--resume", "claude-id"],
        ("Known Claude transcript",),
    )
    case(["shell", str(checkout), None], key=b"\x14")
    # The opt-in shell function gets the folder through a new, private file.
    result = private / ".workbench-cd.12345678/folder"
    result.parent.mkdir()
    shell_env = {**env, "WORKBENCH_CD_FILE": str(result), "WORKBENCH_LAYOUT": "tree"}
    run_picker(WORKBENCH, shell_env, key=b"\x14", ready=lambda out: b"widgets" in out)
    assert result.read_text() == str(checkout) and not log.exists()
    result.write_text("keep")
    direct(
        "Known Claude transcript",
        env=shell_env,
        error="cannot save the selected folder",
    )
    assert result.read_text() == "keep"
    result.unlink()
    case(
        ["claude", str(checkout), str(profile), "--resume", "claude-id"],
        ("Known Claude transcript", "--account", "claude-work"),
        env=shell_env,
    )
    assert result.read_text() == str(checkout)

    (bin_dir / "codex").symlink_to(fake_tool)
    primary = profile_config(private, "codex-default")
    # A custom accept binding can end fzf while discovery is still running.
    slow = root / "scripts/slow"
    slow.mkdir()
    delayed = slow / "fzf"
    delayed.write_text(
        '#!/bin/sh\ncase " $* " in *" --layout=reverse "*) ;; *) exit 42 ;; esac\n'
        'export FZF_DEFAULT_COMMAND="$FZF_DEFAULT_COMMAND; exec /bin/sleep 3"\n'
        'exec "$WORKBENCH_TEST_FZF" "$@"\n'
    )
    delayed.chmod(0o755)
    run_picker(
        WORKBENCH,
        {
            **env,
            "PATH": f"{slow}:{bin_dir}",
            "WORKBENCH_TEST_FZF": str(bin_dir / "fzf"),
            "FZF_DEFAULT_OPTS": "--bind=alt-enter:accept",
        },
        key=b"\x1b\r",
        ready=lambda output: b"Loading" in output,
        expected_exit=1,
    )
    assert not log.exists()

    for session, flags in (
        (env, [CODEX_APPROVAL]),
        ({**env, "HERDR_ENV": "1"}, ["--no-daemon", CODEX_APPROVAL]),
    ):
        case(
            ["codex", str(checkout), str(primary), *flags],
            key=b"\x07",
            env=session,
        )
        case(
            ["codex", str(nested), str(primary), *flags, "resume", THREAD],
            ("Known Codex thread",),
            env=session,
        )
    case(["codex", str(checkout), str(primary), CODEX_APPROVAL], key=b"\t\r")

    (bin_dir / "agy").symlink_to(fake_tool)
    agy = profile_config(private, "agy-default")
    case(["agy", str(checkout), str(agy)], key=b"\t\t\r")
    # A saved agy conversation needs a checkout that Git still recognizes.
    (checkout / ".git").mkdir()
    git = bin_dir / "git"
    git.unlink()
    git.write_text("#!/bin/sh\nprintf '# branch.head main\\n'\n")
    git.chmod(0o755)
    state = agy / "antigravity-cli"
    (state / "conversations").mkdir(parents=True)
    (state / "conversations" / f"{CONVERSATION}.db").touch()
    with closing(sqlite3.connect(state / "conversation_summaries.db")) as db:
        db.execute("""CREATE TABLE conversation_summaries (
            conversation_id, title, preview, last_modified_time, workspace_uris,
            status, nesting_depth, parent_conversation_id, not_fully_idle, killed, step_count
        )""")
        db.execute(
            """INSERT INTO conversation_summaries VALUES
               (?, 'Known agy session', '', '2026-12-01T07:00:00Z', ?,
                'CASCADE_RUN_STATUS_IDLE', 0, '', 0, 0, 1)""",
            (CONVERSATION, json.dumps([nested.as_uri()])),
        )
        db.commit()
    case(
        ["agy", str(nested), str(agy), "--conversation", CONVERSATION],
        ("Known agy session",),
        env={**env, "HERDR_ENV": "1"},
    )

    # Identical thread IDs in different accounts retain their owners and labels.
    second = profile_config(private, "codex-1")
    found = rows(env, "codex-default\ncodex-1")
    assert sorted(
        (row[1], row[4], row[10], row[16]) for row in found if row[0] == "x"
    ) == [
        (THREAD, "codex-1", "⬡ Team thread", "codex-1"),
        (THREAD, "codex-default", "⬡ Known Codex thread", "codex-default"),
    ], found
    case(
        ["codex", str(nested), str(primary), CODEX_APPROVAL, "resume", THREAD],
        ("Known Codex thread",),
        env={**env, "CODEX_HOME": str(second)},
    )
    case(
        [
            "codex",
            str(nested),
            str(second),
            "--no-daemon",
            CODEX_APPROVAL,
            "resume",
            THREAD,
        ],
        ("Team thread",),
        env={**env, "HERDR_ENV": "1"},
    )
    desktop = {**env, "HC_TERMINAL_ID": "t1"}
    direct("--here", "--start", "codex-1", env=desktop, cwd=checkout)
    assert json.loads(log.read_text()) == [
        "codex",
        str(checkout),
        str(second),
        "--no-daemon",
        CODEX_APPROVAL,
    ]
    log.unlink()

    (bin_dir / "grok").symlink_to(fake_tool)
    grok = profile_config(private, "grok-default")
    assert [row[0] for row in direct("--list", "profiles", env=env)] == [
        "claude-work",
        "codex-default",
        "codex-1",
        "agy-default",
        "grok-default",
    ]
    case(["grok", str(checkout), str(grok)], key=b"\x1b[Z\r")

    # An update leaves the open picker with its own keys and renderer.
    def update(output):
        (copy / "new").write_text("_workbench_key() { print -r -- abort; }\n")
        (copy / "new").replace(copy / "workbench-data.zsh")
        renderer.unlink()
        return True

    # The tree shows a separate repo row once it has two checkouts.
    (checkout.parent / "feature").mkdir()
    env["WORKBENCH_LAYOUT"] = "tree"
    case(["codex", str(checkout.parent), str(primary), CODEX_APPROVAL], key=b"\x07")

    # Ctrl-O reveals blocked panes before finished ones. Only Enter focuses.
    (bin_dir / "herdr").symlink_to(fake_tool)
    agents = [
        {
            "pane_id": "w1:p1",
            "cwd": str(checkout),
            "agent_status": "done",
            "terminal_title_stripped": "Finished work",
        },
        {
            "pane_id": "w2:p1",
            "cwd": str(nested),
            "agent_status": "blocked",
            "terminal_title_stripped": "Need approval",
        },
    ]
    live = {
        **env,
        "HERDR_ENV": "1",
        "WORKBENCH_TEST_AGENTS": json.dumps({"result": {"agents": agents}}),
    }
    for layout in ("tree", "flat"):
        case(
            ["herdr", str(home), None, "agent", "focus", "w1:p1"],
            env={**live, "WORKBENCH_LAYOUT": layout},
            cwd=home,
            key=b"\x0f",
            follow_up=((b"Focus w2:p1", b"\x0f"), (b"Focus w1:p1", b"\r")),
        )
    # Search still finds folded sessions after an update. Ctrl-O leaves the
    # query in place, and Ctrl-T opens a shell in the selected session's folder.
    case(
        ["shell", str(checkout), None],
        command=installed,
        env=live,
        ready=update,
        key=b"Finished",
        follow_up=((b"Focus w1:p1", b"\x0f\x14"),),
    )

    # A desktop search includes only other local agents in this window.
    for tool in ("hc", "herdr-app"):
        (bin_dir / tool).symlink_to(fake_tool)
    targets = ("t1", "t2", "tremote", "tother")
    terminals = [
        {"address": t, "cwd": str(nested), "state": "live", "status": "blocked"}
        for t in targets
    ]
    tabs = [
        {"name": f"Desktop {t}", "terminals": [{"terminal": t, "app": "codex"}]}
        for t in targets
    ]
    spaces = [{"tabs": tabs[:2]}, {"machine": "server", "tabs": [tabs[2]]}]
    case(
        ["herdr-app", str(home), None, "do", "pane.focus", "--terminal", "t2"],
        ("Desktop",),
        cwd=home,
        env={
            **desktop,
            "WORKBENCH_TEST_TERMINALS": json.dumps({"terminals": terminals}),
            "WORKBENCH_TEST_WINDOW": json.dumps({"spaces": spaces}),
        },
    )

    (tmp / "open").touch()
    action = subprocess.check_output(
        [
            "zsh",
            "-f",
            "-c",
            'source "$1"; _workbench_key "$2" codex c',
            "zsh",
            HELPERS / "workbench-data.zsh",
            tmp,
        ],
        env=env,
        text=True,
    )
    assert action == "print(ctrl-g)+accept\n", action
    assert not log.exists()


if __name__ == "__main__":
    if len(sys.argv) > 1:
        fake(sys.argv[1], sys.argv[2:])
    else:
        with tempfile.TemporaryDirectory(dir=os.environ.get("TEST_TMPDIR")) as scratch:
            test(Path(scratch).resolve())
