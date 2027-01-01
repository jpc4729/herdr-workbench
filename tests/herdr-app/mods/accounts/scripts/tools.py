"""Start each tool with its account, run the actions of an account, and refuse what is not safe. The tools are fake."""

import json
import os
import signal
import stat
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import FOLDERS, SESSION, Fixture
from refusals import REFUSALS, broken

VARIABLES = {"claude": "CLAUDE_CONFIG_DIR", "codex": "CODEX_HOME", "agy": "GEMINI_HOME", "grok": "GROK_HOME"}
RESUME = {"claude": ["--resume", SESSION], "codex": ["resume", SESSION], "agy": ["--conversation", SESSION], "grok": ["--resume", SESSION]}
APPROVAL = "--ask-for-approval=on-request"


def write_setup(f, tool, **more):
    folder = f.sources()
    need = folder / "need.md"
    need.touch()
    start = {"args": ["--first"], "needs": [str(need)], "rules": {"args": ["--rules"], "env": {"RULE": "on"}}, "env": {"THEME": "on"}}
    (folder / f"{tool}.json").write_text(json.dumps({**start, **more}))


def act(f, *args, code=0, cwd=None):
    """What an action starts, which leaves no record of a session."""
    with f.run(*args) as child:
        out, err = child.communicate(timeout=20)
    assert child.returncode == code and not err, (args, child.returncode, err)
    assert not (f.root / "state").exists(), args
    if not out:
        return None
    pid, folder, argv, env = json.loads(out)
    assert pid == child.pid and folder == env["PWD"] == str(cwd or f.project), (args, folder, env["PWD"])
    return argv, env


def starts(f):
    f.env.update(HOME=str(f.home), XDG_CONFIG_HOME=str(f.home / ".config"), CODEX_HOME="inherited", EDITOR="vi", VISUAL="vim -f")
    f.editor()
    for tool, folder in FOLDERS.items():
        name = f"{tool}-default"
        account = f.add(name)
        write_setup(f, tool, options=["--from-profile"])
        before = ["--first", "--rules"]
        argv, env = f.call("start", name)
        assert argv == [*before, "--from-profile"] and env["RULE"] == env["THEME"] == "on"
        assert env[VARIABLES[tool]] == str(account / folder) and "inherited" not in env.values()
        assert env["HOME"] == str(account if tool == "agy" else f.home)
        first, other = ("EDITOR", "VISUAL") if tool == "agy" else ("VISUAL", "EDITOR")
        assert env[first].endswith("workbench-editor") and env[other] == f.env[other] and env[f"WORKBENCH_USER_{first}"] == f.env[first]
        assert f.call("resume", name, SESSION)[0] == [*argv, *RESUME[tool]]
        # An empty list also replaces the options of the profile.
        (account / "options.json").write_text("[]")
        assert f.call("start", name)[0] == before + ([APPROVAL] if tool == "codex" else [])
        # A worker gets no rules and no options of the user.
        argv, env = f.call("herd", name, "--effort", "low", "task")
        assert argv == ["--first", "--effort", "low", "task"] and env["THEME"] == "on" and "RULE" not in env
        assert env.get("HERD_WORKER") == ("1" if tool == "claude" else None) and "WORKBENCH_MAIN_CONFIG" not in env
        assert env["WORKBENCH_HERD_CONFIG"] == str(f.root / "config") and env["PATH"].startswith(f"{f.app}/mods/workbench-sources/bin:")
    # Only a private HOME separates a second Antigravity login.
    account = f.accounts / "agy-default"
    _, env = f.call("start", account.name)
    assert env["XDG_CONFIG_HOME"] == str(account / ".config") and env["AGY_CLI_FORCE_FILE_TOKEN_STORAGE"] == "1"
    assert {env[key] for key in ("TMPDIR", "TMP", "TEMP", "XDG_RUNTIME_DIR")} == {str(account / "tmp")}
    assert stat.S_IMODE((account / "tmp").stat().st_mode) == 0o700
    f.env["HC_TERMINAL_ID"] = "t1"
    assert f.call("start", "codex-default")[0] == ["--first", "--rules", "--no-daemon", APPROVAL]


def closed_pipes(f):
    """Python ignores this signal, and a tool that inherits that goes on after its reader ended."""
    f.add("grok-default")
    fake = Path(f.env["PATH"].split(":")[0]) / "grok"
    old = fake.read_text()
    fake.write_text("#!/bin/sh\nkill -PIPE $$\n")
    try:
        with f.run("start", "grok-default") as child:
            child.communicate(timeout=20)
        assert child.returncode == -signal.SIGPIPE, child.returncode
    finally:
        fake.write_text(old)


def linked(f):
    """The folder of a linked account is the user's own, so a start changes nothing in it."""
    for tool, folder in FOLDERS.items():
        config = f.home / "own" / folder
        config.mkdir(parents=True)
        write_setup(f, tool, rules={"args": ["--rules"], "env": {}, "text": "Be brief.", "skills": "- `demo`"})
        f.add(f"{tool}-1", config)
    before = sorted((str(path), path.stat().st_mtime_ns) for path in (f.home / "own").rglob("*"))
    for tool, folder in FOLDERS.items():
        argv, env = f.call("start", f"{tool}-1")
        # Codex cannot load the skills from here, so its rules name them.
        assert ('developer_instructions="Be brief.\\n\\n- `demo`"' in argv) == (tool == "codex"), argv
        f.call("herd", f"{tool}-1", "task")
        assert env["HOME"] == str(f.home / "own") and "AGY_CLI_FORCE_FILE_TOKEN_STORAGE" not in env
        assert env.get(VARIABLES[tool]) == (None if tool == "claude" else str(f.home / "own" / folder))
    assert before == sorted((str(path), path.stat().st_mtime_ns) for path in (f.home / "own").rglob("*"))


def codex(f):
    account = f.add("codex-work")
    config, link = account / ".codex/config.toml", account / ".codex/plugins/cache/workbench"
    write_setup(f, "codex", rules={"args": [], "env": {}, "text": 'Be "brief".\nñ', "skills": "- `demo`"})

    def rules(more=""):
        config.write_text(f'{more}\ncli_auth_credentials_store = "file"\n[other]\ndeveloper_instructions = "no"\n')
        flag, value = f.call("start", account.name)[0][1:3]
        assert flag == "-c"
        return json.loads(value.partition("developer_instructions=")[2])

    link.parent.mkdir(parents=True)
    link.symlink_to(f.home / "gone/setup/codex")  # A removed install left it.
    with f.run("check-start", account.name) as child:
        assert child.communicate(timeout=10) == ("", "") and child.returncode == 0
    assert Path(os.readlink(link)) == f.home / "gone/setup/codex" and not (f.root / "state").exists()
    cache = link.parent.rename(f.home / "cache")
    link.parent.symlink_to(cache)
    (cache / link.name).unlink()
    assert "Cannot write in" in f.call("start", account.name, fail=True)
    assert not list(cache.iterdir())
    link.parent.unlink()
    assert rules() == 'Be "brief".\nñ'
    assert Path(os.readlink(link)) == f.root / "setup/codex"
    # The user's own instructions stay, but not twice.
    for text, own in ((r'"Mine\u002e\tx"', "Mine.\tx"), ("'''\n[t] # \\n\n'''", "[t] # \\n"), ('"""a \\\n   b"""', "a b"), ("' '", None),
                      ("'brief'", None), ("['x']", None)):
        assert rules(f"developer_instructions = {text}") == (f"{own}\n\n" if own else "") + 'Be "brief".\nñ', text


def toml(f):
    """For a valid file, the short reader finds what the full reader of a newer Python finds."""
    top_strings = f.module("codex_config").top_strings
    cases = ["", "a = 'x'", '\ufeffa = "x"', 'a = "x" # b\r\nb = \'\'\'\r\ny\'\'\'', '"a b" = "x"\n\'c.d\' = "y"', 'a.b = "x"\na.c = "y"\nd="z"',
             'a = [ # ]\n "]", """\n[t]\n""",\n [1, 2],\n]\nb = "x"', "a = { b = '}', c = [1] }\nd = 'x'", 'a = 1979-05-27 07:32:00Z\nb = "x"\n[c.d]\nb = "no"',
             'a = """x"""""\nb = \'\'\'\'y\'\'\'\'', 'a = """"x\\"" """', 'a = "\\"#\\\\"\nb = "x"', "a = '\\'\nb = 'x'", 'a = "x"\n[[t]]\na = "no"']
    try:
        import tomllib
    except ImportError:
        tomllib = None  # Apple's Python. CI has a newer one.
    for text in cases:
        found = top_strings(text.encode())
        assert found or not text, text
        if tomllib:
            full = tomllib.loads(text.lstrip("\ufeff"))
            assert found == {key: value for key, value in full.items() if isinstance(value, str)}, text


def actions(f):
    f.env["OPENAI_API_KEY"] = "inherited"
    for tool in FOLDERS:
        name = f"{tool}-default"
        f.add(name)
        assert act(f, "ready", name) is None
        argv, env = act(f, "sharpen", name, "--models")
        assert argv == ["--models"] and "HERD_WORKER" not in env and "inherited" not in env.values()
        assert act(f, "mcp", name, "list", "--json")[0] == ["mcp", "list", "--json"]
    assert act(f, "app-server", "codex-default")[0] == ["app-server"]
    assert act(f, "export", "grok-default", SESSION, cwd=f.accounts / "grok-default")[0] == ["export", SESSION]
    # Claude Code answers for its usage in a folder with no project. It writes to its own files.
    log = f.home / "log"
    (f.tools / "claude").write_text(f'#!/bin/sh\npwd > "{log}"\necho "$*" >> "{log}"\necho shown\n')
    assert act(f, "refresh", "claude-default") is None
    folder, args = log.read_text().splitlines()
    assert folder == str(f.accounts / "claude-default/.cache/workbench") and args.startswith("-p /usage --output-format json")
    assert "--no-session-persistence" in args and '--strict-mcp-config --mcp-config {"mcpServers":{}}' in args
    assert act(f, "status", "agy-default") is None
    answers = {"codex": (("echo ok", 0), ("echo Not logged in; exit 1", 3), ("exit 1", 2)),
               "claude": (("""echo '{"loggedIn":true}'""", 0), ("""echo '{"loggedIn":false}'; exit 1""", 3), ("echo ok", 2)),
               "grok": (("""echo '{"isAuthenticated":true}'""", 0), ("""echo '{"isAuthenticated":false}'""", 3), ("exit 1", 2))}
    for tool, cases in answers.items():
        for answer, code in cases:
            (f.tools / tool).write_text(f"#!/bin/sh\n{answer}\n")
            act(f, "status", f"{tool}-default", code=code)
    for args in (("sessions", "codex-default", "relative"), ("sessions", "codex-default", "--exact"), ("sessions", "grok-default", "/a"),
                 ("refresh", "codex-default", "x")):
        f.call(*args, fail=True)


def roots(f):
    f.add("grok-default")
    for change in ({"HOME": "relative"}, {"HOME": f"{f.home}/.."}, {"HOME": str(f.root)}, {"HOME": f"{f.root}/x"}, {"HOME": ""},
                   {"GROK_HOME": str(f.root)}, {"CODEX_HOME": str(f.root.parent)}, {"PATH": ""}):
        old, f.env = f.env, {**f.env, **change}
        f.call("start", "grok-default", fail=True)
        f.env = old
    moved = f.root.rename(f.root.with_name("elsewhere"))
    f.root.symlink_to(moved)
    f.call("start", "grok-default", fail=True)


def refusals(folder, part):
    f = Fixture(folder, True)
    for tool in FOLDERS:
        f.add(f"{tool}-default")
        write_setup(f, tool)
    for number, (tool, change, commands) in list(enumerate(REFUSALS))[part::4]:
        with broken(f, change, tool):
            before = {path for path in f.root.rglob("*")}
            for action, *args in commands:
                try:
                    f.call(action, f"{tool}-default", *args, fail=True)
                except AssertionError as error:
                    raise AssertionError(number, tool, action) from error
            # The check of Antigravity needs its temporary folder.
            assert {path for path in f.root.rglob("*") if path.name != "tmp"} <= before, (number, tool)


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor() as pool:
        base = Path(tmp).resolve()
        toml(Fixture(base / "toml", True))
        jobs = [pool.submit(part, Fixture(base / part.__name__, True)) for part in (starts, closed_pipes, linked, codex, actions)]
        # This one has no provider folder and no HOME above it.
        jobs += [pool.submit(roots, Fixture(base / "roots", False))]
        jobs += [pool.submit(refusals, base / f"refusal{part}", part) for part in range(4)]
        for job in jobs:
            job.result()
