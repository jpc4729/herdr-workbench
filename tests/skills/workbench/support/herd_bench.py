"""A temp Workbench install with a fake hc, for the tests of herd.py.

Uses the repo's template commands, fake tools and a temp HOME. Starts no terminal.
"""

import argparse
import hashlib
import importlib.util
import itertools
import json
import os
import re
import shlex
import subprocess as sp
import sys
import tempfile
import time
import traceback
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import tomllib

REPO = Path(__file__).resolve().parents[4]
sys.path.append(str(REPO / "tests/skills/support"))
from installed import install

SKILL = REPO / "skills/workbench"
TEMPLATE_DIR = REPO / "herdr-core/templates"
COORDINATOR = "t1"
# Quotes and `$` in the body and in the run path must reach the agent unchanged.
BODY = 'Rules for "$HOME" workers: don\'t run `hc run`.\n\nThe task is at the end.'
# The part of a template body that a handoff worker does not get.
REPORT_STEPS = "<!-- report steps -->\nWrite a report.\n<!-- end report steps -->"
# The arguments that each template command gives its tool, then those for the
# model, the effort and the first prompt.
DIRECT_ARGS = {
    "claude": (
        ["--disallowedTools", "Bash(hc run:*)"],
        ["--model", "haiku", "--effort", "low"],
        [],
    ),
    "codex": (
        ["--no-daemon", "-a", "never", "-m", "gpt-6.3-astra"],
        ["-c", "model_reasoning_effort=low"],
        [],
    ),
    "grok": (
        ["--deny", "Bash(hc run:*)"],
        ["-m", "haiku", "--reasoning-effort", "low"],
        [],
    ),
    "agy": (
        ["--settings", '{"permissions":{"deny":["command(hc run)"]}}'],
        ["--model", "haiku", "--effort", "low"],
        ["-i"],
    ),
}
TEMPLATES = [
    f"{tool}-{role}" for tool in DIRECT_ARGS for role in ("worker", "reviewer")
]


FAKE_HC = """#!{python} -I
import json, os, sys, time
from pathlib import Path

folder = Path(os.environ["FAKE_HC_DIR"])
shared = os.environ.get("WORKBENCH_HERD_CONFIG")
if shared and (os.environ["XDG_CONFIG_HOME"] != shared
               or os.environ["XDG_STATE_HOME"] != str(Path(shared).parent / "state")):
    sys.exit("hc did not get the shared config and state")


def own_record(reply, caller):
    # The real hc always has the caller's own terminal. This gives the record of
    # `hc get` for it, else a Claude Code main session.
    try:
        terminals = json.loads(reply)["terminals"]
    except ValueError:
        return reply  # hc is down.
    if any(t.get("address") == caller for t in terminals):
        return reply
    own = [json.loads((folder / name).read_text()) for name in ("get.json", "caller.json") if (folder / name).exists()]
    found = [t for t in own if t.get("address") == caller and "labels" in t]
    return json.dumps({{"terminals": found[:1] or [{{**own[-1], "address": caller}}]}}) + "\\n"


args = sys.argv[1:]
with open(folder / "log", "a", encoding="utf-8") as log:
    log.write(json.dumps(args) + "\\n")
canned = folder / (args[0] + ".json")
if args[0] in ("run", "events") and os.environ.get("CHECK_LAUNCH_LOCK"):
    import fcntl
    lock = os.open(os.environ["CHECK_LAUNCH_LOCK"], os.O_RDONLY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        pass
    else:
        sys.exit(args[0] + " did not hold the launch lock")
if args[0] == "wait" and os.environ.get("FAIL_AFTER_WAIT"):
    (folder / "events.json").write_text("disconnected\\n")
pause = folder / (args[0] + ".pause")
end = time.monotonic() + (float(pause.read_text()) if pause.exists() else 0)
while pause.exists() and time.monotonic() < end:
    time.sleep(0.02)  # An hc call that hangs.
reply = canned.read_text(encoding="utf-8") if canned.exists() else ""
caller = os.environ.get("HC_TERMINAL_ID")
if args[0] == "events" and args[-2:] == ["--terminal", caller]:
    reply = own_record(reply, caller)
after = folder / ("after-" + args[0] + ".json")
if after.exists():
    (folder / "events.json").write_text(after.read_text())
later = folder / ("later-" + args[0] + ".json")
if later.exists():
    later.rename(canned)  # The reply to each later call.
sys.stdout.write(reply)
sys.stdout.flush()
if args[0] == "events":
    time.sleep(20)  # The real one streams until it is stopped.
code = folder / (args[0] + ".rc")
status = int(code.read_text()) if code.exists() else 0
if status < 0:
    os.kill(os.getpid(), -status)
sys.exit(status)
"""
FAKE_TOOL = """#!{python} -I
import json, os, sys

if sys.argv[1:] == ["login", "--status"]:
    print("Signed in as demo@example.org (Google OAuth).")
    sys.exit()
print(json.dumps({{"argv": sys.argv, "worker": os.environ.get("HERD_WORKER"),
                  "home": os.environ.get("HOME"),
                  "state": os.environ.get("XDG_STATE_HOME"),
                  "claude": os.environ.get("CLAUDE_CONFIG_DIR"),
                  "codex": os.environ.get("CODEX_HOME")}}))
"""

# The command of a worker is python3 -ISB session.py herd ACCOUNT FLAGS.
ACCOUNT = 4
FLAGS = ACCOUNT + 1

# The task line's model or effort when the start gives none.
DEFAULT = "template default"
# The flag that gives a tool the Workbench rules, at start and at resume. agy has none.
RULES_FLAGS = {"claude": "--append-system-prompt", "codex": "-c", "grok": "--rules"}
# The rules of a flag end with the task line, as a compaction drops the first message.
TASK_LEAD = "Your task line, also after a compaction:"
# The delivery step of each report mode, and the first report step of the template.
QUIET_STEP = "send nothing to the coordinator and do not use `hc send`"
SEND_STEP = "`XDG_CONFIG_HOME=\"$WORKBENCH_HERD_CONFIG\" XDG_STATE_HOME=\"$WORKBENCH_HERD_STATE\" hc send <coordinator> '<head>. Report: <report file>'`"
REPORT_STEP = "Write your report to `<report file>.tmp`"
# The start of the task line that workbench-search matches.
TASK_LINE = re.compile(r"Brief: .+?\. Report: .+?\. Coordinator: t[a-z0-9]+\. Mode: (quiet|send)\.")
EFFECTS = ("none", "unknown", "applied")
# The hc version that the contract check passed on.
HC_TESTED = "0.1.23"
# The brief that Bench.start writes, and the first 8 characters of its SHA-256.
BRIEF = "Do it.\n"
BRIEF_HASH = hashlib.sha256(BRIEF.encode()).hexdigest()[:8]
# herd.py reads the time from HERD_NOW_MS, so no test waits.
NOW_MS = 1_800_000_000_000
MINUTE_MS = 60_000
# The tools that take a session id at start.
SESSION_TOOLS = ("claude", "grok")
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def rendered(name):
    return (TEMPLATE_DIR / f"{name}.md").read_text(encoding="utf-8")


def worker_settings(bench, account="claude-default"):
    """The settings of a Claude worker, which take away the user's rules and output style, but no tool."""
    return {
        "claudeMdExcludes": [f"{bench.workbench}/accounts/{account}/.claude/CLAUDE.md"],
        "outputStyle": "default",
    }


def command_args(tool, role):
    fixed, _, _ = DIRECT_ARGS[tool]
    if tool != "claude":
        return fixed
    effort = ["--effort", "medium"] if role == "worker" else []
    return ["--agent", role, *effort, *fixed]


def check(name, passed, detail=""):
    if not passed:
        raise AssertionError(f"{name}: {str(detail)[:400]}")


class Bench:
    """A temp HOME with templates, a fake hc and one run folder."""

    def __init__(self, root, tools):
        self.root = root
        self.home = root / "home"
        self.home.mkdir(mode=0o700)
        self.bin = root / "bin"
        self.hc = root / "hc"
        self.run_folder = root / 'it\'s a $HOME "place"' / "herd-demo"
        self.logs = self.run_folder / "logs"
        self.tmp = root / "tmp"
        self.tmp.mkdir()
        self.workbench = root / "Workbench root"
        self.workbench.mkdir(mode=0o700)
        (self.workbench / ".workbench-root").touch(mode=0o600)
        accounts = self.workbench / "accounts"
        accounts.mkdir(mode=0o700)
        templates = self.workbench / "config/herdr-core/templates"
        for folder in (templates, self.bin, self.hc, self.logs):
            folder.mkdir(parents=True)
        app = self.workbench / "herdr-app"
        self.script = install(app, "workbench") / "skills/workbench/scripts/herd.py"
        self.scripts = app / "mods/workbench-accounts/scripts"
        for name in TEMPLATES:
            header = self.template(name).split("\n---\n", 1)[0]
            (templates / f"{name}.md").write_text(
                f"{header}\n---\n{BODY}\n\n{REPORT_STEPS}\n", encoding="utf-8"
            )
        # Existing templates outside Workbench must not be launched.
        for name, command in (("vim-worker", "vim"), ("claude-extra", "claude")):
            text = f"---\ndescription: A fake.\ncommand: {command}\n---\n{BODY}\n"
            (templates / f"{name}.md").write_text(text, encoding="utf-8")
        for name in ("hc", *DIRECT_ARGS):
            (self.bin / name).hardlink_to(tools / name)
        self.can("events", {"terminals": []})
        # tests/herdr-app/mods/sources/scripts/build.py checks the options that a real setup adds.
        setup = self.workbench / "setup"
        setup.mkdir(mode=0o700)
        empty = json.dumps({"args": [], "rules": {"args": [], "env": {}}, "needs": []})
        for tool in DIRECT_ARGS:
            self.account(f"{tool}-default")
            (setup / f"{tool}.json").write_text(empty)
        (setup / "models.json").write_text(json.dumps(dict.fromkeys(("worker", "reviewer"), "gpt-6.3-astra")))
        self.can("caller", coordinator("claude-code"))
        self.can("--version", f"hc {HC_TESTED}")

    def account(self, name):
        """Connect a fake account and return its tool folder."""
        tool = name.partition("-")[0]
        home = self.workbench / "accounts" / name
        home.mkdir(mode=0o700)
        config = home / (".gemini" if tool == "agy" else f".{tool}")
        config.mkdir(mode=0o700)
        if tool in ("codex", "grok"):
            (config / "auth.json").touch(mode=0o600)
        if tool == "codex":
            (config / "config.toml").write_text('cli_auth_credentials_store = "file"\n')
        marker = home / ".ready"
        marker.touch(mode=0o600)
        if tool == "agy":
            marker.write_text("demo@example.org")
        return config

    def sign_in(self, name, user="user"):
        """Give an account the IDs of its login, so that it can be the one of a project."""
        tool = name.partition("-")[0]
        config = self.workbench / "accounts" / name / f".{tool}"
        if tool == "claude":
            (config / ".claude.json").write_text(json.dumps({"oauthAccount": {"accountUuid": user}}))
        elif tool == "codex":
            (config / "auth.json").write_text(json.dumps({"tokens": {"account_id": user}}))
        elif tool == "grok":
            (config / "auth.json").write_text(json.dumps({"https://x.ai": {"user_id": user}}))

    def program(self, name):
        return ["/usr/bin/python3", "-ISB", str(self.scripts / name)]

    def template(self, name):
        return self.installed(rendered(name))

    def installed(self, text):
        """A template as Sources installs it."""
        text = text.replace("command: session.py ", f"command: {shlex.join(self.program('session.py'))} ", 1)
        return text.replace("<setup>", str(self.workbench / "setup"))

    def use_in_project(self, account, folder):
        """Choose the account of a project."""
        sp.run([*self.program("accounts.py"), "project", folder, "use", account], env=self.env(), check=True, capture_output=True, timeout=30)

    def worker_command(self, account):
        """The start of the command of each worker. The arguments of its tool follow."""
        return [*self.program("session.py"), "herd", account]

    def check_command(self, template, argv, expected, account=None):
        """Run the template with the real Workbench and fake provider tools."""
        tool = template.split("-")[0]
        account = account or f"{tool}-default"
        prefix = self.worker_command(account)
        check(
            f"{template} starts through Workbench", argv == [*prefix, *expected], argv
        )
        result = sp.run(
            argv,
            check=False,
            capture_output=True,
            text=True,
            env=self.env(
                PATH=str(self.bin),
                CLAUDE_CONFIG_DIR=str(self.home / "outside-claude"),
                CODEX_HOME=str(self.home / "outside-codex"),
            ),
            timeout=30,
        )
        check(f"{template} runs its tool", result.returncode == 0, result.stderr)
        seen = parse(result.stdout)
        check(
            f"{template} gets its flags and prompt",
            seen["argv"] == [str(self.bin / tool), *expected],
            seen,
        )
        check(
            f"{template} sets HERD_WORKER only for Claude",
            seen["worker"] == ("1" if tool == "claude" else None),
            seen,
        )
        home = self.workbench / "accounts" / account
        private = tool == "agy"
        check(f"{template} has the right home", seen["home"] == str(home if private else self.home), seen)
        check(f"{template} has the right state", seen["state"] == (str(home / ".local/state") if private else None), seen)
        if tool in ("claude", "codex"):
            check(
                f"{template} uses its private settings",
                seen[tool] == str(home / f".{tool}"),
                seen,
            )

    def env(self, **changes):
        # Only PATH comes from this terminal: its other variables can lead to the real install and its accounts.
        env = {
            "HOME": str(self.home),
            "TMPDIR": str(self.tmp),
            "XDG_CONFIG_HOME": str(self.workbench / "config"),
            "XDG_STATE_HOME": str(self.workbench / "state"),
            "PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}",
            "HC_TERMINAL_ID": COORDINATOR,
            "FAKE_HC_DIR": str(self.hc),
            # A stop refuses an open turn at once, so no test waits.
            "HERD_TURN_END_SECONDS": "0",
        }
        for key, value in changes.items():
            if value is None:
                env.pop(key, None)
            else:
                env[key] = value
        return env

    def can(self, command, reply=None, code=0):
        """Set what the fake hc prints and returns for one subcommand."""
        for suffix, text in ((".json", reply), (".rc", code or None)):
            path = self.hc / f"{command}{suffix}"
            path.unlink(missing_ok=True)
            if text is not None:
                text = text if isinstance(text, (str, int)) else json.dumps(text)
                path.write_text(f"{text}\n", encoding="utf-8")

    def allow_start(self, address="t5", app="claude-code"):
        """Provide both the coordinator and the new terminal that hc run returns."""
        self.can("get", coordinator(app))
        self.can("run", {"address": address})

    def pause(self, command, seconds=None):
        """Make the fake hc wait this many seconds, or until the next call of this, before it answers."""
        path = self.hc / f"{command}.pause"
        path.unlink(missing_ok=True)
        if seconds is not None:
            path.write_text(str(seconds), encoding="utf-8")

    def called(self, command):
        """Whether hc got this subcommand since the last start of `herd`."""
        log = self.hc / "log"
        return log.exists() and f'["{command}"' in log.read_text()

    def herd(self, *args, **env):
        """Run herd.py. Return (exit code, stdout JSON, stderr JSON, hc calls)."""
        log = self.hc / "log"
        log.unlink(missing_ok=True)
        # The app can start `view` with the old Python of macOS.
        old = args[:1] == ("view",) and sys.platform == "darwin"
        done = sp.run(
            ["/usr/bin/python3" if old else sys.executable, "-I", "-B", str(self.script), *args],
            check=False,
            env=self.env(**env),
            capture_output=True,
            text=True,
            timeout=60,
        )
        calls = []
        if log.exists():
            calls = [json.loads(line) for line in log.read_text().splitlines()]
        return done.returncode, parse(done.stdout), parse(done.stderr), calls

    def start(self, name, template, *more, **env):
        (self.logs / f"{name}.brief.md").write_text(BRIEF, encoding="utf-8")
        return self.herd(
            "start",
            "--run",
            str(self.run_folder),
            "--name",
            name,
            "--template",
            template,
            *more,
            **env,
        )

    def task(self, name, mode, model=DEFAULT, effort=DEFAULT, report=None):
        report = report or self.logs / f"{name}.a1.r1.md"
        return (
            f"Brief: {self.logs}/{name}.brief.md. Report: {report}."
            f" Coordinator: {COORDINATOR}. Mode: {mode}."
            f" Model: {model}. Effort: {effort}."
        )

    def report(self, name, attempt=1, round=1):
        return self.logs / f"{name}.a{attempt}.r{round}.md"


def parse(text):
    try:
        return json.loads(text)
    except ValueError:
        return text


def record(address, **more):
    """A live terminal without labels, with each field that herd.py reads from hc events."""
    base = {
        "address": address,
        "name": None,
        "parent": None,
        "labels": {},
        "state": "live",
        "status": None,
        "status_ms": None,
        "created_ms": NOW_MS,
        "turn": 0,
        "exit_code": None,
        "reason": None,
    }
    return {**base, **more}


def coordinator(app):
    return record(COORDINATOR, status={"app": app, "state": "working"})


def terminal(address, name, run, **more):
    labels = {"herd": run, "name": name, "tool": "claude", "role": "worker", "attempt": "1", "brief": "missing"}
    base = record(
        address,
        name=f"{name}-0a1b2c",
        parent=COORDINATOR,
        labels={**labels, **more.pop("labels", {})},
        status={"app": "claude-code", "state": "working"},
        turn=1,
    )
    return {**base, **more}


def running(address):
    """A live child as hc wait lists it after a timeout: not news."""
    return {"terminal": address, "reason": "running", "status": "working", "turn": 1}


def snapshot(bench):
    run = str(bench.run_folder)
    done = {"app": "claude-code", "state": "done"}
    return {
        "terminals": [
            terminal("t5", "build", run, status=done, turn=2),
            terminal("t6", "docs", run, status=done, labels={"model": "haiku"}),
            terminal("t7", "tests", run),
            terminal("t8", "old", run, state="finished", status=None, exit_code=3),
            terminal("t9", "other", "herd-other", status=done),
            record("t10", name="plain"),
            # A run folder of the same name, under another coordinator.
            terminal("t12", "twin", run, status=done, parent="t99"),
        ],
    }


def launch(calls):
    """The one `hc run` call, as (options, labels, rest after the options)."""
    (run,) = [call for call in calls if call[0] == "run"]
    labels = [run[i + 1] for i, arg in enumerate(run) if arg == "--label"]
    split = run.index("--")
    return run[:split], labels, run[split + 1 :]


def value(options, flag):
    return options[options.index(flag) + 1] if flag in options else None


def kickoff(argv):
    """The rules and the first message of a launch. agy gets the rules in its first message."""
    tool, message = argv[ACCOUNT].partition("-")[0], argv[-1]
    if tool == "agy":
        return message.partition("\n\n")[2], message
    if tool == "codex":
        (config,) = [arg for arg in argv if arg.startswith("developer_instructions=")]
        return tomllib.loads(config)["developer_instructions"], message
    return value(argv, RULES_FLAGS[tool]), message


def first_message(argv, task):
    """Whether the rules are the template body, then the steps that herd.py adds,
    then the task line for a tool with a flag, and the first message starts with
    its header and ends with the task line on its own line."""
    rules, message = kickoff(argv)
    return (
        rules.startswith(f"{BODY}\n\n")
        and (argv[ACCOUNT].startswith("agy-") or rules.endswith(f"\n\n{TASK_LEAD}\n\n{task}"))
        and re.match(r"Workbench (worker|reviewer) task: [a-z0-9_-]+\.\n\n", message)
        and message.endswith(f"\n\n{task}")
    )


def refused(name, result, text, changes=()):
    """Check a JSON error, and that hc got none but the given changes."""
    code, out, err, calls = result
    check(f"{name} returns a JSON error", code == 1 and out == "" and text in err["error"], result)
    check(
        f"{name} gives the next step and its effects",
        isinstance(err.get("next"), str) and err["next"] and err.get("effects") in EFFECTS,
        err,
    )
    changed = [c[0] for c in calls if c[0] in ("run", "kill", "rm", "send", "wait")]
    check(f"{name} changes no other terminal", changed == list(changes), calls)


def sends(calls):
    return [call for call in calls if call[0] == "send"]


def status_rows(bench, **env):
    """The full row of each worker, by name."""
    code, out, err, _ = bench.herd("status", "--full", "--run", str(bench.run_folder), **env)
    check("status exits 0", code == 0, err)
    return {row["name"]: row for row in out["workers"]}


def owns_file(bench, name, attempt=1):
    return bench.logs / f"{name}.a{attempt}.owns.json"


def exited(bench, address, name, tool, **labels):
    """A worker that exited mid-work a minute after its start, in its own folder."""
    return terminal(
        address, name, str(bench.run_folder), state="finished", status=None, exit_code=1,
        reason="exited", created_ms=int(time.time() * 1000) - MINUTE_MS,
        labels={"tool": tool, "cwd": str(bench.root), **labels},
    )


def timed(bench, *args, **env):
    """Run herd.py. Return its result and the seconds it took."""
    begin = time.monotonic()
    result = bench.herd(*args, **env)
    return result, time.monotonic() - begin


def herd_module():
    """herd.py for a test that needs only its words and options. `herding` has its parts."""
    with tempfile.TemporaryDirectory() as folder:
        return load(install(Path(folder).resolve() / "herdr-app", "workbench") / "skills/workbench/scripts/herd.py")


def load(script):
    """herd.py as a module that uses the accounts and the setup of its own install."""
    for name in list(sys.modules):
        # The same process can hold the modules of the install of an earlier test.
        if name.split(".")[0] in ("herding", "workbench_skills", "workbench"):
            del sys.modules[name]
    spec = importlib.util.spec_from_file_location("herd", script)
    herd = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True
    paths = [*sys.path]
    try:
        spec.loader.exec_module(herd)
    finally:
        sys.path[:] = paths
    herd.herding = sys.modules["herding"]
    return herd


def herd_options():
    """Each herd.py command and its long options."""
    parser = herd_module().command_parser()
    (commands,) = [action for action in parser._actions if isinstance(action, argparse._SubParsersAction)]
    return {
        name: {option for option in command._option_string_actions if option.startswith("--")}
        for name, command in commands.choices.items()
    }


def run_test(test, tools):
    """Run one test with a Bench of its own. Return its error, or None."""
    # Workbench writes each file of its folder for its owner only.
    os.umask(0o077)
    try:
        with tempfile.TemporaryDirectory() as folder:
            test(Bench(Path(folder).resolve(), tools))
    except Exception:  # noqa: BLE001 # Each test reports its own error.
        return f"{test.__name__}\n{traceback.format_exc()}"
    return None


def make_tools(tools):
    """Link each bench to the same executables. macOS checks each new executable at its first run."""
    for name in ("hc", *DIRECT_ARGS):
        source = FAKE_HC if name == "hc" else FAKE_TOOL
        (tools / name).write_text(source.format(python=sys.executable), encoding="utf-8")
        (tools / name).chmod(0o755)


def run_tests(names):
    """tests/run starts six suites at a time. Give each process a private environment and fixture."""
    tests = [value for name, value in names.items() if name.startswith("test_")]
    with tempfile.TemporaryDirectory() as folder, ProcessPoolExecutor(2) as pool:
        tools = Path(folder)
        make_tools(tools)
        errors = [error for error in pool.map(run_test, tests, itertools.repeat(tools)) if error]
    if errors:
        sys.exit("\n".join(errors))
    print(f"{len(tests)} tests passed")
