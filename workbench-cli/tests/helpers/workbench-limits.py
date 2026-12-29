"""Exercise the workbench usage cache and login checks with fake commands."""

import fcntl
import json
import os
import runpy
import signal
import subprocess as sp
import sys
import tempfile
import time
from pathlib import Path

CLI = Path(__file__).resolve().parents[2]
sys.path.append(str(CLI / "tests/support"))
from install import PYTHON, starts  # noqa: E402

SCRIPT = CLI / "helpers/workbench-limits.py"
COMMAND = [*PYTHON, SCRIPT]


def login(provider):
    signed_in = os.environ.get("LOGIN") != "out"
    if provider == "claude":
        assert sys.argv[2:] == ["auth", "status", "--json"]
        print(
            json.dumps(
                {
                    "loggedIn": signed_in,
                    "email": "claude@example.com",
                    "loginExpiresAt": os.environ.get("EXPIRES"),
                }
            )
        )
        return
    if provider == "codex":
        assert sys.argv[2:] == ["login", "status"]
        if not signed_in:
            print("Not logged in", file=sys.stderr)
            sys.exit(1)
        return
    if provider == "agy":
        assert sys.argv[2:] == ["login", "--status"]
        print(
            "Signed in as agy@example.com (Google OAuth)."
            if signed_in
            else "Not signed in."
        )
        sys.exit(0 if signed_in else 1)
    assert sys.argv[2:] == ["whoami", "--format", "json"]
    print(
        json.dumps(
            {
                "status": "authenticated" if signed_in else "unauthenticated",
                "isAuthenticated": signed_in,
                "hasAccessToken": signed_in,
                "userInfo": {"email": "grok@example.com", "userId": 1}
                if signed_in
                else None,
            }
        )
    )


def fake(provider):
    mode = os.environ["MODE"]
    print("private diagnostic", file=sys.stderr)
    if sys.argv[2] in ("auth", "login", "whoami"):
        if os.environ.get("LOGIN") == "broken":
            print("internal error")
            sys.exit(2 if provider == "agy" else 1)
        login(provider)
        if os.environ.get("LOGIN") == "failed":
            sys.exit(2)
        return
    assert "WORKBENCH_AGY_ACCOUNT" not in os.environ
    with (Path.home() / "calls").open("a") as log:
        print(provider, os.getpid(), file=log)
    if mode == "gate":
        while not (Path.home() / "release").exists():
            time.sleep(0.01)
    if mode == "hang":
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        print("{", end="", flush=True)
        time.sleep(30)
        return
    if mode == "broken":
        print("private error")
        return
    data = json.loads(os.environ["DATA"])
    if provider == "codex":
        assert sys.argv[2:] == ["app-server"]
        init = json.loads(input())
        assert init["id"] == 1 and init["method"] == "initialize"
        print('{"id":1,"result":{}}', flush=True)
        assert json.loads(input()) == {"method": "initialized", "params": {}}
        assert json.loads(input()) == {
            "id": 2,
            "method": "account/rateLimits/read",
            "params": {"excludeResetCreditDetails": True},
        }
        print('{"method":"notification"}')
        print('{"id":2,"method":"unrelated"}')
        if mode == "exit-after-reply":
            # No newline, so the reader sees the reply only at EOF.
            sys.stdout.write(json.dumps({"id": 2, "result": data}))
            return
        print(json.dumps({"id": 2, "result": data}), flush=True)
        assert json.loads(input()) == {
            "id": 3,
            "method": "account/read",
            "params": {"refreshToken": False},
        }
        account = {"type": "chatgpt", "email": "codex@example.com", "planType": "pro"}
        if os.environ.get("LOGIN") == "out":
            account = None
        print(
            json.dumps(
                {"id": 3, "result": {"account": account, "requiresOpenaiAuth": True}}
            ),
            flush=True,
        )
        time.sleep(30)
    else:
        assert sys.argv[2:] == ["usage", "--json"]
        print(json.dumps(data))
        if mode == "failed":
            sys.exit(1)


def agy_usage(*buckets):
    groups = [{"buckets": list(group)} for group in buckets]
    return {
        "status": "SUCCESS",
        "num_turns": 0,
        "command": {"name": "usage", "data": {"groups": groups}},
    }


def bucket(name, window, fraction, reset=None):
    return {
        "id": f"{name}-{window}",
        "window": window,
        "remaining_fraction": fraction,
        "reset_time": reset,
    }


def stopped(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return
    raise AssertionError(f"provider {pid} still runs")


def main(home):
    for name in ("claude", "codex", "agy", "grok"):
        starts(home / name, *PYTHON, Path(__file__).resolve(), name)
    cache = home / "cache"
    calls = home / "calls"
    env = {
        "PATH": str(home),
        "HOME": str(home),
        "XDG_CACHE_HOME": str(cache),
        "WORKBENCH_ROOT": str(home.parent.parent),
        "CODEX_HOME": str(home / ".codex"),
        "TMPDIR": str(home),
    }

    def run(*args, **options):
        result = sp.run(
            [*COMMAND, *args],
            env={**env, **options},
            check=True,
            capture_output=True,
            text=True,
            timeout=10,
        )
        assert not result.stderr, result
        return result.stdout

    def refresh(provider, data=None, mode="ok", **options):
        assert (
            run("refresh", provider, DATA=json.dumps(data), MODE=mode, **options) == ""
        )
        if calls.exists():
            stopped(int(calls.read_text().split()[-1]))

    def accounts(provider, **options):
        return [
            row.split("\t") for row in run("accounts", provider, **options).splitlines()
        ]

    def recent(*times):
        assert all(0 <= time.time() - int(t) < 30 for t in times), times

    def check(*expected):
        rows = run("read", "codex").splitlines() + run("read", "agy").splitlines()
        assert len(rows) == len(expected), rows
        for row, values in zip(rows, expected):
            name, short, reset, week, end, fetched = row.split("\t")
            assert (name, short, reset, week, end) == values, row
            assert 0 <= time.time() - int(fetched) < 30, row

    # Each provider distinguishes an expired login from a failed status check.
    def login_of(provider, **options):
        result = sp.run(
            [*COMMAND, "login", provider],
            env={**env, "MODE": "ok", **options},
            check=False,
            capture_output=True,
            text=True,
            timeout=10,
        )
        return result.returncode, result.stdout.strip()

    for tool in ("claude", "codex", "agy", "grok"):
        assert login_of(tool) == (
            0,
            "" if tool == "codex" else f"{tool}@example.com",
        ), tool
        assert login_of(tool, LOGIN="out") == (1, ""), tool
        assert login_of(tool, LOGIN="broken") == (2, ""), tool
    assert [login_of(tool, LOGIN="failed") for tool in ("claude", "grok")] == [
        (2, ""),
        (2, ""),
    ]
    assert login_of("claude", EXPIRES="2024-01-01T00:00:00Z") == (1, "")

    check()
    assert not calls.exists() and not cache.exists()
    # Claude uses the profile name as its refresh marker, including "limits".
    (cache / "workbench").mkdir(parents=True)
    (cache / "workbench/limits").touch()
    week = {"usedPercent": 76, "windowDurationMins": 10080, "resetsAt": 1797655035}
    short = {"usedPercent": 0, "windowDurationMins": 300}
    limits = {"limitId": "codex", "primary": week, "secondary": short}
    refresh(
        "codex",
        {
            "rateLimitsByLimitId": {"codex": limits},
            "rateLimits": {"primary": {**week, "usedPercent": 99}},
            "private": "never store this",
        },
    )
    codex = ("codex", "0", "-", "76", "1797655035")
    check(codex)
    other = str(home / "other")
    assert run("read", "codex", CODEX_HOME=other) == ""
    # The account and limits come from the same app-server session.
    [row] = accounts("codex")
    assert row[:9] == [
        "codex",
        "",
        "ok",
        "codex@example.com",
        "pro",
        "0",
        "",
        "76",
        "1797655035",
    ], row
    recent(*row[9:])
    assert accounts("codex", CODEX_HOME=other) == [["codex", *[""] * 10]]
    refresh("codex", mode="broken")
    assert len(calls.read_text().splitlines()) == 1
    stale = time.time() - 310
    for path in (cache / "workbench-limits").iterdir():
        if path.is_file():
            assert not (path.stat().st_mode & 0o077)
            assert "never store this" not in path.read_text()
            os.utime(path, (stale, stale))
    before = run("read", "codex")
    assert before.startswith("codex\t0\t-\t76\t1797655035\t")
    refresh("codex", mode="broken")
    refresh("codex", {"rateLimits": limits})
    assert len(calls.read_text().splitlines()) == 2
    assert run("read", "codex") == before
    old = time.time() - 86401
    for path in (cache / "workbench-limits").iterdir():
        if path.is_file():
            os.utime(path, (old, old))
    check()
    # The accounts keep a reading of any age, with the time it was saved.
    [row] = accounts("codex")
    assert row[2:9] == [
        "ok",
        "codex@example.com",
        "pro",
        "0",
        "",
        "76",
        "1797655035",
    ], row
    assert row[9] == row[10] == str(int(old)), row

    # The dialog must be able to retry when the local clock moves back.
    future = time.time() + 3600
    os.utime(next((cache / "workbench-limits").glob("codex-*.attempt")), (future, future))
    assert accounts("codex")[0][10] == ""

    refresh(
        "codex", {"rateLimits": {**limits, "secondary": None}}, mode="exit-after-reply"
    )
    weekly = ("codex", "-", "-", "76", "1797655035")
    check(weekly)
    agy = agy_usage(
        [bucket("3p", "5h", 1), bucket("3p", "weekly", 0.98164791)],
        [
            bucket("gemini", "weekly", 0.45822772, "2030-01-01T00:00:00Z"),
            bucket("gemini", "5h", 0, "2029-12-31T21:00:00-03:00"),
        ],
    )

    def start_agy(mode):
        return sp.Popen(
            [*COMMAND, "refresh", "agy"],
            env={
                **env,
                "MODE": mode,
                "DATA": json.dumps(agy),
            },
        )

    def follower():
        return sp.Popen(
            [*PYTHON, __file__, "wait", "refresh", "agy"],
            env={**env, "MODE": "ok", "DATA": json.dumps(agy)},
            stdout=sp.PIPE,
        )

    def wait_for_provider():
        for _ in range(200):
            if calls.exists() and calls.read_text():
                return int(calls.read_text().split()[-1])
            time.sleep(0.01)
        raise AssertionError("provider did not start")

    # Each picker reads the cache when its own helper exits.
    calls.unlink()
    with start_agy("gate") as job:
        pid = wait_for_provider()
        with follower() as reader:
            pending = reader.stdout.readline() == b"waiting\n"
            (home / "release").touch()
            assert pending, "second picker finished before the result was available"
            assert reader.wait(timeout=20) == 0
            check(
                weekly,
                ("agy", "100", "1893456000", "54", "1893456000"),
                ("agy-3p", "0", "-", "2", "-"),
            )
        assert job.wait(timeout=20) == 0
        stopped(pid)
    assert len(calls.read_text().splitlines()) == 1
    assert run("read", "agy").startswith("agy\t100\t")
    rows = accounts("agy")
    assert [row[:9] for row in rows] == [
        [
            "agy",
            "Gemini",
            "ok",
            "agy@example.com",
            "",
            "100",
            "1893456000",
            "54",
            "1893456000",
        ],
        ["agy", "Claude/GPT", "ok", "agy@example.com", "", "0", "", "2", ""],
    ], rows
    recent(*rows[0][9:], *rows[1][9:])
    managed = {
        "XDG_CACHE_HOME": str(home / "managed"),
        "WORKBENCH_AGY_ACCOUNT": "verified@example.com",
    }
    refresh("agy", agy, **managed)
    assert [row[3] for row in accounts("agy", **managed)] == [
        "verified@example.com"
    ] * 2
    assert run("read", "agy", **managed).startswith("agy\t100\t")
    # Grok has a weekly limit and no 5-hour window.
    calls.unlink()
    refresh(
        "grok",
        {
            "status": "ok",
            "plan": "Ultra",
            "period": "weekly",
            "usedPercent": 2.1048831121942415,
            "resetsAt": "2030-01-01T00:00:00Z",
            "payAsYouGo": {"mode": "unlimited", "usedCents": 0},
        },
    )
    assert calls.read_text().split()[0] == "grok"
    [row] = accounts("grok")
    assert row[:9] == [
        "grok",
        "",
        "ok",
        "grok@example.com",
        "Ultra",
        "",
        "",
        "2",
        "1893456000",
    ], row
    assert run("read") == ""
    assert run("read", "grok").split("\t")[:5] == ["grok", "-", "-", "2", "1893456000"]
    # A signed-out account is out, even with no usage to save.
    out = {"XDG_CACHE_HOME": str(home / "out"), "LOGIN": "out"}
    refresh("codex", {"rateLimits": limits}, **out)
    refresh("agy", agy, **out)
    refresh("grok", {"status": "error"}, **out)
    rows = [row for tool in ("codex", "agy", "grok") for row in accounts(tool, **out)]
    assert [row[2:5] for row in rows] == [["out", "", ""]] * 4, rows

    env["XDG_CACHE_HOME"] = str(home / "bad")
    refresh("codex", {"rateLimits": {"primary": {**short, "usedPercent": 101}}})
    refresh("agy", agy_usage([bucket("gemini", "weekly", "12")]))
    check()
    env["XDG_CACHE_HOME"] = ""
    refresh("codex", {"rateLimits": limits})
    refresh("agy", agy)
    check()
    assert not (home / ".cache").exists()
    env["XDG_CACHE_HOME"] = str(home / "invalid")
    refresh("codex", {"rateLimits": {**limits, "limitId": "other"}})
    refresh("agy", {**agy, "status": "ERROR"})
    check()
    env["XDG_CACHE_HOME"] = str(home / "partial")
    refresh(
        "codex",
        {
            "rateLimits": {
                "primary": {**short, "usedPercent": 100, "resetsAt": "not a date"},
            }
        },
    )
    refresh("agy", agy_usage([bucket("gemini", "5h", 0.5, "invalid")]))
    check(("codex", "100", "-", "-", "-"), ("agy", "50", "-", "-", "-"))
    for path in (home / "partial").rglob("*"):
        if path.is_file():
            path.write_text('[[99, 1, "bad\\tfield", 0]]')
    check()

    target = home / "unrelated"
    target.write_text("untouched")
    os.utime(target, (old, old))
    marker = next((home / "partial").rglob("agy-*.attempt"))
    marker.unlink()
    marker.symlink_to(target)
    refresh("agy", agy)
    assert target.read_text() == "untouched"
    env["XDG_CACHE_HOME"] = str(home / "cancel")
    refresh("agy", agy, mode="failed")
    check()
    # A probe started before login must not publish the old account after it.
    env["XDG_CACHE_HOME"] = str(home / "relogin")
    (home / "release").unlink()
    calls.unlink()
    with start_agy("gate") as job:
        wait_for_provider()
        with sp.Popen([*COMMAND, "clear", "agy"], env=env) as login_job:
            time.sleep(0.3)
            (home / "release").touch()
            assert login_job.wait(timeout=20) == job.wait(timeout=20) == 0
    assert all(row[2:] == [""] * 9 for row in accounts("agy"))
    env["XDG_CACHE_HOME"] = str(home / "hang")
    calls.unlink()
    with start_agy("hang") as job:
        pid = wait_for_provider()
        with follower() as reader:
            assert reader.stdout.readline() == b"waiting\n"
            job.terminate()
            job.wait(timeout=20)
            assert reader.wait(timeout=20) == 0
        stopped(pid)
    assert len(calls.read_text().splitlines()) == 1
    refresh("agy", agy)
    assert run("read", "agy").startswith("agy\t100\t")
    # A provider that hangs ends after its time limit, and counts as a failed probe.
    quick = [*PYTHON, __file__, "quick", "refresh", "codex"]
    sp.run(quick, env={**env, "MODE": "hang", "DATA": "null"}, check=True, timeout=10)
    stopped(int(calls.read_text().split()[-1]))
    refresh("codex", {"rateLimits": limits})
    assert len(calls.read_text().splitlines()) == 3
    assert run("read", "codex") == ""
    print("workbench usage cache: all checks passed")


def report_wait(event, args):
    # Cancel the writer only after the second picker encounters its lock.
    if event == "fcntl.flock" and args[1] == fcntl.LOCK_SH:
        print("waiting", flush=True)


if __name__ == "__main__":
    if sys.argv[1:2] in (["wait"], ["quick"]):
        if sys.argv.pop(1) == "wait":
            sys.addaudithook(report_wait)
        else:
            alarm = signal.alarm
            signal.alarm = lambda seconds: alarm(min(seconds, 1))
        runpy.run_path(str(SCRIPT), run_name="__main__")
    elif sys.argv[1:]:
        fake(sys.argv[1])
    else:
        with tempfile.TemporaryDirectory() as folder:
            profile = Path(folder) / "accounts/test"
            profile.mkdir(parents=True)
            main(profile)
