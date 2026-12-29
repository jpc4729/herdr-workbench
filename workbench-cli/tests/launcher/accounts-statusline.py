"""A new Claude account has the status line of Workbench, also in a home with no settings of the user."""

import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from accounts import test  # noqa: E402
from install import CLI  # noqa: E402

INPUT = {
    "model": {"id": "claude-opus-5-6", "display_name": "Opus 5.6"},
    "context_window": {"context_window_size": 200000, "current_usage": {"input_tokens": 50000}},
}


def world(w, name):
    """The root has a space, as the default one on macOS, and a quote."""
    base = w.root / name
    w.env["WORKBENCH_ROOT"] = str(base)
    w.run("--init-root")
    (base / "bin").mkdir(mode=0o700)
    shutil.copy(CLI / "helpers/workbench-statusline", base / "bin")
    return base


def shown(w, config, data):
    """Run the command of the account's settings as Claude Code does, with the system's own programs first, such as Bash 3.2."""
    command = json.loads((config / "settings.json").read_text())["statusLine"]["command"]
    env = {"HOME": str(w.home), "PATH": f"/usr/bin:/bin:{w.tools}", "CLAUDE_CONFIG_DIR": str(config)}
    done = subprocess.run(["/bin/sh", "-c", command], env=env, input=json.dumps(data), text=True, capture_output=True,
                          timeout=30, check=False)
    assert done.returncode == 0 and not done.stderr, done
    return done.stdout


def empty_home(w):
    base = world(w, "it's a root")
    w.run("--connect", "claude")
    w.run("--connect", "claude", "work")
    w.run("--connect", "codex")
    for name in ("default", "work"):
        config = base / f"accounts/claude-{name}/.claude"
        assert (config / "settings.json").stat().st_mode & 0o777 == 0o600
        line = shown(w, config, {**INPUT, "cwd": str(w.notes)})
        for part in (f"claude-{name}", "any folder", "opus", "50.0k", "200.0k"):
            assert part in line, (part, line)
    assert not (base / "accounts/codex-default/.codex/settings.json").exists()
    # A start accepts the account, and nothing went to the home of the user.
    w.run("--here", "--start", "claude-work")
    assert not os.listdir(w.home)


def own_settings(w):
    """Settings of the profile stay as they are. Without a settings.json there, the account gets the status line."""
    base = world(w, "root")
    folder = w.root / "profile/accounts/claude"
    folder.mkdir(parents=True)
    (folder / "CLAUDE.md").write_text("Be brief.\n")
    setup = base / "setup.json"
    setup.touch(mode=0o600)
    setup.write_text(json.dumps({"profile": str(w.root / "profile")}))
    w.run("--connect", "claude", "rules", answer="1\n")
    assert "claude-rules" in shown(w, base / "accounts/claude-rules/.claude", INPUT)
    (folder / "settings.json").write_text('{"model":"opus"}')
    w.run("--connect", "claude", "own", answer="1\n")
    assert (base / "accounts/claude-own/.claude/settings.json").read_text() == '{"model":"opus"}'
    w.run("--connect", "claude", "vanilla", answer="2\n")
    assert "claude-vanilla" in shown(w, base / "accounts/claude-vanilla/.claude", INPUT)

    # An import is a new account too. It takes no settings from the old folder.
    old = w.home / ".claude-old"
    old.mkdir()
    (old / "settings.json").write_text('{"statusLine":{"type":"command","command":"false"}}')
    w.run("--import", "claude-old", answer="2\n")
    assert "claude-old" in shown(w, base / "accounts/claude-old/.claude", INPUT)


def busy_session(w):
    """The parts that show only when there is something to say, and names that try to control the terminal."""
    config = world(w, "root") / "accounts/claude-default/.claude"
    w.run("--connect", "claude")
    repo = w.root / "repo"
    (repo / ".git").mkdir(parents=True)
    (repo / ".git/HEAD").write_text("ref: refs/heads/feat/a\x1b]52;c;eA==\x07\n")
    agents = config / "projects/p/one/subagents"
    agents.mkdir(parents=True)
    for name, reason in (("1", "tool_use"), ("2", "end_turn")):
        (agents / f"agent-{name}.meta.json").write_text('{"agentType":"reviewer"}')
        (agents / f"agent-{name}.jsonl").write_text(
            json.dumps({"type": "assistant", "message": {"model": "claude-haiku-5-5", "stop_reason": reason}}) + "\n")
    now = int(time.time())
    line = shown(w, config, {
        **INPUT, "cwd": str(repo), "effort": {"level": "high"}, "transcript_path": str(config / "projects/p/one.jsonl"),
        "rate_limits": {"five_hour": {"used_percentage": 80, "resets_at": now + 7230}},
        "prompt_cache": {"caching_observed": True, "expires_at": None},
        "cost": {"total_lines_added": 3, "total_lines_removed": 1, "total_duration_ms": 3900000},
    })
    assert "\x07" not in line and "\x1b]" not in line, line
    plain = re.sub(r"\x1b\[\d+m", "", line)
    assert plain == ("claude-default | repo | feat/a]52;c;eA== | opus high | reviewer haiku | 50.0k/200.0k"
                     " | 5h 80% ↻2h00m | cache cold | +3/-1 | 1h05m"), plain


if __name__ == "__main__":
    test(empty_home, own_settings, busy_session)
