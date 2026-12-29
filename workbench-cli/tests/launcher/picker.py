"""Smoke-test the full picker of the launcher with real fzf and fake agents: each key starts the right tool, account and folder."""

import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from install import account  # noqa: E402
from launcher import (  # noqa: E402
    CODEX_APPROVAL,
    CONVERSATION,
    RENDERER,
    THREAD,
    WORKBENCH,
    installed,
    rows,
    run_picker,
    test,
)


def main(w):
    root, bin_dir, home, private, checkout, nested, profile = w.root, w.bin, w.home, w.private, w.checkout, w.nested, w.profile
    fake_tool, log, env, case, direct = w.fake, w.log, w.env, w.case, w.direct
    command, renderer = installed(root)
    renderer.symlink_to(RENDERER)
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
    primary = account(private, "codex-default")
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
    case(["codex", str(checkout), str(primary), CODEX_APPROVAL], key=b"\t\r")

    (bin_dir / "agy").symlink_to(fake_tool)
    agy = account(private, "agy-default")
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
    second = account(private, "codex-1")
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
    grok = account(private, "grok-default")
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
        (command.parent / "new").write_text("_workbench_key() { print -r -- abort; }\n")
        (command.parent / "new").replace(command.parent / "workbench-data.zsh")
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
        command=command,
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


if __name__ == "__main__":
    test(main)
