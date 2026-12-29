"""The short picker of `workbench --here`, the account that Enter takes, and a renderer that fails, with the real fzf."""

import json
import shutil
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from install import account  # noqa: E402
from launcher import WORKBENCH, Here, installed, limits, run_picker, test  # noqa: E402


def main(w):
    root, bin_dir, log, env, case = w.root, w.bin, w.log, w.env, w.case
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
            config = account(refreshed, f"claude-{suffix}")
            (config / ".claude.json").write_text(json.dumps(limits(used, at)))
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

    here = Here(w)
    notes, low, high, here_env = here.notes, here.low, here.high, here.env
    command, renderer = installed(root)

    def direct(*args, **more):
        return w.direct(*args, **{"env": here_env, "cwd": notes, **more})

    # A missing or failed renderer must not launch a partial selection.
    def blocked_picker(error):
        direct("partial", command=command, env=env, error=error)
        direct("--here", command=command, error=error)
        assert not log.exists()

    blocked_picker(f"cannot use {renderer}. Reinstall workbench and workbench-render together.")
    renderer.write_text('#!/bin/sh\nprintf "c\\t.\\tpartial\\t.\\t\\0"\nexit 1\n')
    renderer.chmod(0o755)
    blocked_picker("workbench-render failed to render the list")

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


if __name__ == "__main__":
    test(main)
