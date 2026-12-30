"""The account of each project in the full picker: the prompt, the preview and the start follow the row, with the real fzf."""

import json
import subprocess
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from install import account  # noqa: E402
from launcher import CODEX_APPROVAL, WORKBENCH, limits, run_picker, test  # noqa: E402

DOWN, RIGHT, LEFT, CTRL_G, CTRL_T = b"\x1b[B", b"\x1b[C", b"\x1b[D", b"\x07", b"\x14"


def git(folder, *args):
    identity = ("-c", "user.name=t", "-c", "user.email=t@example.org")
    subprocess.run(["git", "-C", folder, *identity, *args], check=True, capture_output=True)


def main(w):
    root = w.root / "many"
    config = {}
    for name, used in (("low", 20), ("high", 60), ("more", 30)):
        config[name] = account(root, f"claude-{name}")
        state = limits(used, time.time())
        state["oauthAccount"] = {"accountUuid": name, "organizationUuid": "team"}
        (config[name] / ".claude.json").write_text(json.dumps(state))
    (w.bin / "codex").symlink_to(w.fake)
    for name in ("default", "team"):
        config[name] = account(root, f"codex-{name}")
        (config[name] / "auth.json").write_text(json.dumps({"tokens": {"account_id": name}}))
    env = {**w.env, "WORKBENCH_ROOT": str(root), "WORKBENCH_LAYOUT": "tree"}

    # One repository with two checkouts, one with one, and one without a setting.
    projects = root / "projects/acme"
    for name in ("a-two", "b-one", "c-none"):
        folder = projects / name / "main"
        folder.mkdir(parents=True)
        git(folder, "init", "-q", "-b", "main")
        git(folder, "commit", "-q", "--allow-empty", "-m", "start")
    two, fix = projects / "a-two", projects / "a-two/fix"
    git(two / "main", "worktree", "add", "-q", "-b", "fix", fix)
    one, none = projects / "b-one/main", projects / "c-none/main"

    def choose(folder, *args):
        subprocess.run([WORKBENCH, "--project-account", *args], env=env, cwd=folder, check=True, capture_output=True, timeout=30)

    def claude(folder, name):
        return ["claude", str(folder), str(config[name])]

    def codex(folder, name):
        return ["codex", str(folder), str(config[name]), CODEX_APPROVAL]

    def starts(want, first, *then):
        """Wait for a prompt, press a key, and so on."""
        prompt, key = first
        w.case(want, (), key, env=env, ready=lambda output: prompt in output, follow_up=then)

    low, high, more = b"claude-low 20%", b"claude-high 60%", b"claude-more 30%"
    # Without a setting, all rows have the account with the lowest usage.
    starts(claude(two, "low"), (low, b"\r"))
    choose(two / "main", "claude-high")
    choose(one, "claude-more")
    choose(one, "codex-team")

    # The repository row, its checkouts, the next repository and one without a setting.
    starts(claude(two, "high"), (high, b"\r"))
    starts(claude(two / "main", "high"), (high, RIGHT + DOWN + b"\r"))
    starts(claude(fix, "high"), (high, RIGHT + DOWN + DOWN + b"\r"))
    starts(claude(none, "low"), (high, DOWN + DOWN), (low, b"\r"))
    # Keys typed before an opened or closed row has loaded its list count for the new list.
    (root / "slow").mkdir()
    slow = root / "slow/cat"
    slow.write_text('#!/bin/sh\ncase "$1" in */fold) /bin/sleep 0.5 ;; esac\nexec /bin/cat "$@"\n')
    slow.chmod(0o755)
    late = {**env, "PATH": f"{slow.parent}:{env['PATH']}"}
    for want, keys in (
        (claude(two, "high"), RIGHT + b"\r"),
        (claude(two / "main", "high"), RIGHT + DOWN + b"\r"),
        (codex(two / "main", "default"), RIGHT + DOWN + CTRL_G),
        (["shell", str(two / "main"), None], RIGHT + DOWN + CTRL_T),
        (claude(one, "more"), RIGHT + LEFT + DOWN + b"\r"),
    ):
        w.case(want, (), keys, env=late, ready=lambda output: high in output)
    # A query starts the only match at once.
    w.case(claude(none, "low"), ("c-none",), env=env)
    w.case(claude(fix, "high"), ("fix",), env=env)
    # Tab wins on each row after it.
    starts(claude(none, "more"), (high, b"\t\t"), (more, DOWN + DOWN), (b"c-none", b"\r"))

    # Two tools: the one with the lowest usage is first, and Ctrl-G takes the Codex account.
    choose(one, "claude", "--clear")
    starts(codex(one, "team"), (high, DOWN), (b"codex-team", b"\r"))
    choose(one, "claude-more")
    starts(codex(one, "team"), (high, DOWN), (more, CTRL_G))
    starts(codex(none, "default"), (high, DOWN + DOWN), (low, CTRL_G))

    # An account that cannot start gives another one only after a yes, also with Ctrl-G.
    pending = root / "accounts/claude-high/.pending"
    pending.touch(mode=0o600)
    for key in (b"\r", CTRL_G):
        run_picker(
            WORKBENCH, env, key=key, expected_exit=1, follow_up=((b"[y/N]", b"\r"),),
            ready=lambda output: low in output and not any(root.glob("tmp/*/loading")),
        )
        assert not w.log.exists()
    starts(codex(two, "default"), (low, CTRL_G), (b"Start codex-default", b"y\r"))
    pending.unlink()

    # A row starts no Git for the setting: the launcher reads all projects in one call.
    listed = w.direct("--folder-accounts", str(two), str(fix), str(one), str(none), str(root / "gone"), env=env)
    assert listed == [
        [str(two), "claude-high"],
        [str(fix), "claude-high"],
        [str(one), "claude-more", "codex-team"],
    ], listed


if __name__ == "__main__":
    test(main)
