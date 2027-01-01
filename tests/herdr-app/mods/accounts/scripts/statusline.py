"""A new Claude account has the status line of Workbench."""

import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from home import SCRIPT
from signins import test

REPO = SCRIPT.parents[4]
INPUT = {
    "model": {"id": "claude-opus-5-6", "display_name": "Opus 5.6"},
    "context_window": {"context_window_size": 200000, "current_usage": {"input_tokens": 50000}},
}


def shown(w, config, data):
    """Run the command of the settings as Claude Code does, with the system's own programs first, such as Bash 3.2."""
    command = json.loads((config / "settings.json").read_text())["statusLine"]["command"]
    path = f"/usr/bin:/bin:{Path(shutil.which('jq')).parent}"
    done = subprocess.run(["/bin/sh", "-c", command], env={"HOME": str(w.home), "PATH": path, "CLAUDE_CONFIG_DIR": str(config)},
                          input=json.dumps(data), text=True, capture_output=True, timeout=30, check=False)
    assert done.returncode == 0 and not done.stderr, done
    return done.stdout


def new_accounts(w):
    # A copy of the mod can lose the mode of the program.
    w.script.with_name("statusline.sh").chmod(0o600)
    for args in (["claude"], ["claude", "work"], ["codex"]):
        w.act("connect", *args)
    for name in ("claude-default", "claude-work"):
        settings = w.config(name) / "settings.json"
        assert settings.stat().st_mode & 0o777 == 0o600 and json.loads(settings.read_text())["statusLine"]["refreshInterval"] == 60
        line = shown(w, w.config(name), {**INPUT, "cwd": str(w.project)})
        for part in (name, w.project.name, "opus", "50.0k", "200.0k"):
            assert part in line, (part, line)
        assert w.ready(name)
    assert not (w.config("codex-default") / "settings.json").exists()


def own_settings(w):
    """Settings of the profile stay as they are. Without a settings.json there, the account gets the status line."""
    folder = w.folder / "profile/accounts/claude"
    folder.mkdir(parents=True)
    (folder / "CLAUDE.md").write_text("Be brief.\n")
    (w.root / "setup.json").write_text(json.dumps({"profile": str(w.folder / "profile")}))
    w.act("connect", "claude", "rules", answer="1\n")
    assert "claude-rules" in shown(w, w.config("claude-rules"), INPUT)
    (folder / "settings.json").write_text('{"model":"opus"}')
    w.act("connect", "claude", "own", answer="1\n")
    assert (w.config("claude-own") / "settings.json").read_text() == '{"model":"opus"}'
    # An import is a new account too. It takes no settings from the old folder.
    (w.home / ".claude-old").mkdir()
    (w.home / ".claude-old/settings.json").write_text('{"statusLine":{"type":"command","command":"false"}}')
    w.act("import", "claude-old", answer="2\n")
    assert "claude-old" in shown(w, w.config("claude-old"), INPUT)


def busy_session(w):
    """The parts that show only when there is something to say, and names that try to control the terminal."""
    w.act("connect", "claude")
    config, repo = w.config("claude-default"), w.folder / "repo"
    (repo / ".git").mkdir(parents=True)
    (repo / ".git/HEAD").write_text("ref: refs/heads/feat/a\x1b]52;c;eA==\x07\n")
    agents = config / "projects/p/one/subagents"
    agents.mkdir(parents=True)
    for name, reason in (("1", "tool_use"), ("2", "end_turn")):
        (agents / f"agent-{name}.meta.json").write_text('{"agentType":"reviewer"}')
        (agents / f"agent-{name}.jsonl").write_text(
            json.dumps({"type": "assistant", "message": {"model": "claude-haiku-5-5", "stop_reason": reason}}) + "\n")
    line = shown(w, config, {
        **INPUT, "cwd": str(repo), "effort": {"level": "high"}, "transcript_path": str(config / "projects/p/one.jsonl"),
        "rate_limits": {"five_hour": {"used_percentage": 80, "resets_at": int(time.time()) + 7230}},
        "prompt_cache": {"caching_observed": True, "expires_at": None},
        "cost": {"total_lines_added": 3, "total_lines_removed": 1, "total_duration_ms": 3900000},
    })
    assert "\x07" not in line and "\x1b]" not in line, line
    plain = re.sub(r"\x1b\[\d+m", "", line)
    assert plain == ("claude-default | repo | feat/a]52;c;eA== | opus high | reviewer haiku | 50.0k/200.0k"
                     " | 5h 80% ↻2h00m | cache cold | +3/-1 | 1h05m"), plain


if __name__ == "__main__":
    test(new_accounts, own_settings, busy_session)
