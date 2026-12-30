"""The lists of the launcher for the Herdr app and the picker: accounts, sessions, repos and pins, with no terminal."""

import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from install import account  # noqa: E402
from launcher import HELPERS, RENDERER, Here, installed, limits, rows, test, transcript  # noqa: E402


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
        (config / ".claude.json").write_text(json.dumps(limits(24, time.time())))
    # A running session must not hide the same ID owned by a second account.
    active = accounts / "claude-default/.claude/sessions"
    active.mkdir()
    (active / "live.json").write_text(
        json.dumps({"pid": os.getpid(), "sessionId": "same"})
    )
    transcript(home / ".claude/projects" / slug / "private.jsonl", cwd, "Personal")
    (home / ".claude.json").write_text(json.dumps(limits(99, time.time())))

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
            timeout=30,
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
        ["grok-default", "grok-default", "grok", "-", "-", "-", "1", "0"]
    ]
    profiles = data("profiles")
    assert [row[0] for row in profiles if row[0]] == ids
    assert [row[:3] for row in profiles[:4]] == [
        [name, name, name.split("-")[0]] for name in ids[:4]
    ]
    assert [row[3] for row in profiles[:4]] == ["24%", "24%", "-", "42%"]
    assert profiles[4:] == [
        ["agy-default", "agy-default · Gemini", "agy", "31%", "-", "-", "0", "0"],
        ["", "Claude/GPT", "agy", "71%", "-", "-", "0", "0"],
        ["agy-1", "agy-1 · Gemini", "agy", "32%", "-", "-", "0", "0"],
        ["", "Claude/GPT", "agy", "72%", "-", "-", "0", "0"],
        ["grok-default", "grok-default", "grok", "-", "-", "-", "0", "0"],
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
    env["WORKBENCH_RENDERER"] = str(RENDERER)  # the launcher gives it to a picker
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
        info = limits(42, now - age)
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
    (work / ".claude.json").write_text(json.dumps(limits(30, future)))
    assert data("accounts", accounts="claude-work")[0][11:13] == ["", ""]
    data("accounts", "--refresh", accounts="claude-work")
    assert probes.read_text().splitlines() == ["claude-work"]
    assert not Path(env["WORKBENCH_TEST_LOG"]).exists()


def main(w):
    root, home, checkout, profile, project, log, env = w.root, w.home, w.checkout, w.profile, w.project, w.log, w.env
    managed_data(root, env, w.nested)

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
        account(accented, "claude-work")
        / "projects"
        / re.sub(r"[^a-zA-Z0-9]", "-", str(place))
        / "accented.jsonl"
    )
    transcript(saved, place, "Accented path")
    found = rows({**env, "WORKBENCH_ROOT": str(accented), "LANG": "en_US.UTF-8"})
    assert [row[1] for row in found if row[0] == "r"] == [str(saved)], found

    # The Herdr app reads these lists and starts a profile without a terminal.
    here = Here(w)
    notes, high, saved = here.notes, here.high, here.saved
    command, _ = installed(root)

    def direct(*args, env=here.env, cwd=notes, **more):
        return w.direct(*args, env=env, cwd=cwd, **more)

    listed = direct("--list", "profiles", command=command)
    assert [row[:5] + row[6:] for row in listed] == [
        ["claude-high", "claude-high", "claude", "60%", "60%", "0", "0"],
        ["claude-low", "claude-low", "claude", "20%", "20%", "1", "0"],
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
        return direct(f"--{action}", key, env=env, command=command, **kwargs)

    assert change("pin", "acme/widgets") == [["acme/widgets"]]
    for _ in range(2):
        assert change("pin", "other/repo") == [["acme/widgets"], ["other/repo"]]
    change("pin", "../widgets", error="expected owner/repo")
    assert direct("--list", "repos", env=env, command=command) == [
        ["acme/widgets", "widgets", str(checkout), "1"]
    ]
    for _ in range(2):
        assert change("unpin", "other/repo") == [["acme/widgets"]]
    assert change("unpin", "acme/widgets") == []
    direct("--here", "--start", "missing", error="invalid account ID")
    assert not log.exists()
    direct("--here", "--start", "claude-high", command=command)
    assert json.loads(log.read_text()) == ["claude", str(notes), str(high)]
    log.unlink()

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
    account_home = account(empty, "codex-1").parent
    pinned = [
        ["other/first", "first", str(first), "1"],
        ["acme/widgets", "widgets", str(projects / "acme/widgets/feat2"), "1"],
    ]
    assert direct("--list", "pins", env=fresh, command=command) == pinned
    assert not (account_home / "tmp").exists()
    assert direct("--list", "repos", env=fresh)[:2] == pinned
    projects.rename(empty / "moved")
    projects.symlink_to(empty / "moved")
    assert direct("--list", "pins", env=fresh) == []
    assert not (home / ".local").exists() and not log.exists()


if __name__ == "__main__":
    test(main)
