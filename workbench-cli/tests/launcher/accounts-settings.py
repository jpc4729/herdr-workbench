"""A new account starts with the settings of the profile, or with none."""

import json
import shutil
import stat
import subprocess
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[1] / "support"))
from accounts import TOOLS, test, waits  # noqa: E402
from install import CLI  # noqa: E402


def templates(w):
    """A new account starts with the settings of the profile, or with none."""
    root, home, env, run, calls = w.root, w.home, w.env, w.run, w.calls
    base = root / "template root"
    accounts = base / "accounts"
    profile = root / "my profile"
    env["WORKBENCH_ROOT"] = str(base)
    (root / "fail").write_text("")
    run("--init-root")
    setup = base / "setup.json"
    setup.touch(mode=0o600)
    setup.write_text(json.dumps({"profile": str(profile)}))
    assert "does not exist" in run("--connect", "claude", error=True).stderr

    # No template, or an empty one, asks nothing and changes nothing.
    (profile / "accounts/codex").mkdir(parents=True)
    (profile / "accounts/codex/.DS_Store").touch()
    for tool in ("claude", "codex"):
        assert "Which settings" not in run("--connect", tool, "plain").stderr
    assert not list((accounts / "claude-plain/.claude").iterdir())
    vanilla = 'cli_auth_credentials_store = "file"\n'
    assert (accounts / "codex-plain/.codex/config.toml").read_text() == vanilla

    dotfiles = root / "dotfiles"
    dotfiles.mkdir()
    settings = {
        "model": "opus",
        "enabledPlugins": {"docs@market": True, "off@market": False, "own@builtin": True},
    }
    (dotfiles / "claude.json").write_text(json.dumps(settings))
    (dotfiles / "codex.toml.in").write_text(
        '# Mine\nmodel = "gpt"\n\n[projects."@HOME@/code"]\ntrust_level = "trusted"\n'
    )
    for name, text in {
        "claude/CLAUDE.md": "Be brief.\n",
        "claude/hooks/check.sh": "#!/bin/sh\n",
        "agy/antigravity-cli/settings.json": '{"model":"neon"}',
        "agy/AGENTS.md": "Be brief.\n",
        "grok/config.toml": "[ui]\n",
    }.items():
        path = profile / "accounts" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    (profile / "accounts/claude/hooks/check.sh").chmod(0o755)
    (profile / "accounts/claude/settings.json").symlink_to("../../../dotfiles/claude.json")
    (profile / "accounts/codex/config.toml").symlink_to(dotfiles / "codex.toml.in")

    def files(folder):
        return {
            str(path.relative_to(folder)): path.read_text()
            for path in folder.rglob("*")
            if path.is_file() and path.name != "auth.json"
        }

    # The account gets private copies, also of a link, and its plugins.
    asked = run("--connect", "claude", "work", answer="\nyes\n1\n")
    assert "CLAUDE.md, hooks/check.sh, settings.json" in asked.stderr, asked
    assert asked.stderr.count("Type 1 or 2") == 3
    work = accounts / "claude-work"
    template = files(profile / "accounts/claude")
    assert files(work / ".claude") == template and len(template) == 3
    for path in (work / ".claude").rglob("*"):
        private = 0o600 if path.is_file() and path.name != "check.sh" else 0o700
        assert not path.is_symlink() and stat.S_IMODE(path.stat().st_mode) == private, path
    login, status, sync, *installs = [row[1] for row in calls(work)]
    assert [login, status] == list(TOOLS["claude"][:2]) and sync[:2] == ["-p", "/usage"]
    # The same limits as the refresh of the usage, but with the settings that name the marketplaces.
    run("--account-helper", "claude-work", "refresh")
    assert sync[:-1] == calls(work)[-1][1][:-1] and sync[-2:] == ["--setting-sources", "user"]
    assert "--strict-mcp-config" in sync and sync[sync.index("--max-turns") + 1] == "1"
    assert installs == [["plugin", "install", "docs@market", "--scope", "user"]]
    child = calls(work)[3][3]
    assert child["CLAUDE_CONFIG_DIR"] == str(work / ".claude")
    assert "inherited" not in child.values()
    run("--here", "--start", "claude-work")
    run("--relogin", "claude-work")
    assert len([row for row in calls(work) if row[1][:1] == ["plugin"]]) == 1

    # Codex keeps its login in a file, and the rest of the text stays as it is.
    run("--connect", "codex", "work", answer="1\n")
    config = (accounts / "codex-work/.codex/config.toml").read_text()
    text = (dotfiles / "codex.toml.in").read_text()
    assert config == vanilla + text.replace("@HOME@", str(home)) != vanilla + text
    run("--here", "--start", "codex-work")
    run("--connect", "agy", answer="yes\n1\n")
    assert files(accounts / "agy-default/.gemini") == files(profile / "accounts/agy")
    run("--connect", "grok", answer="1\n")
    assert files(accounts / "grok-default/.grok") == {"config.toml": "[ui]\n"}

    # The other answer gives the same account as no template.
    for tool in ("claude", "codex"):
        run("--connect", tool, "vanilla", answer="2\n")
        plain, other = (accounts / f"{tool}-{name}/.{tool}" for name in ("plain", "vanilla"))
        assert files(plain) == files(other), tool
    assert len(calls(accounts / "claude-vanilla")) == 2

    # A failed plugin only warns. A failed login keeps the settings for the retry.
    (root / "fail").write_text("claude plugin install docs@market --scope user")
    warned = run("--connect", "claude", "warned", answer="1\n")
    assert "Could not install docs@market" in warned.stderr
    assert warned.stdout.endswith("Connected claude-warned.\n")
    # In a terminal that closes with the program, both stay on screen.
    code, shown = waits(env, "--connect", "claude", "seen", answer="1\n")
    assert code == 0 and "Could not install docs@market" in shown and "Connected claude-seen." in shown, shown
    (root / "fail").write_text("claude auth login")
    run("--connect", "claude", "retry", answer="1\n", error=True)
    code, shown = waits(env, "--relogin", "claude-retry")
    assert code == 1 and "claude login failed" in shown, shown
    (root / "fail").write_text("")
    retried = run("--relogin", "claude-retry")
    assert "Which settings" not in retried.stderr
    assert files(accounts / "claude-retry/.claude") == template
    assert calls(accounts / "claude-retry")[-1][1][0] == "plugin"

    # An import copies the history, and asks as well.
    history = home / ".claude-old/projects/-dir/one.jsonl"
    history.parent.mkdir(parents=True)
    history.write_text("{}\n")
    (home / ".claude-old/settings.json").write_text("untrusted")
    run("--import", "claude-old", answer="1\n")
    copied = files(accounts / "claude-old/.claude")
    assert copied == {**template, "projects/-dir/one.jsonl": "{}\n"}

    # Nothing is left of an account whose template is not usable, or with no answer.
    before = sorted(accounts.iterdir())
    folder = profile / "accounts/claude"
    (home / ".claude-old").rename(home / ".claude-other")
    for args in (("--connect", "claude", "bad"), ("--import", "claude-other")):
        assert "cancelled, and no account was made" in run(*args, error=True).stderr
    (root / "auth.json").write_text("private")
    for name, target, reason in (
        ("notes.json", root / "auth.json", "is a login"),
        ("history", home, "link to a file"),
        ("gone", root / "missing", "cannot read"),
    ):
        (folder / name).symlink_to(target)
        failed = run("--connect", "claude", "bad", answer="1\n", error=True)
        assert reason in failed.stderr and "Which settings" not in failed.stderr, failed
        (folder / name).unlink()
    for tool, name in (
        ("claude", ".Credentials.json"),
        ("grok", "mcp_credentials.json"),
        ("grok", "auth-xai-subscription-token.json"),
        ("agy", "antigravity-cli/mcp_oauth_tokens.json"),
    ):
        login = profile / "accounts" / tool / name
        login.write_text("private")
        failed = run("--connect", tool, answer="yes\n1\n", error=True)
        assert "is a login" in failed.stderr, failed
        login.unlink()
    for name, text in (
        (".claude.json", '{"oauthAccount":{"emailAddress":"mine@example.org"}}'),
        (".claude.json", '{"primaryApiKey":"hidden-key"}'),
        (".Claude.json", '{"primaryApiKey":"hidden-key"}'),
        (".claude.json", "{"),
    ):
        (root / name).write_text(text)
        for link in (folder / name, folder / "state.json"):
            link.symlink_to(root / name)
            failed = run("--connect", "claude", "bad", answer="1\n", error=True)
            assert "no oauthAccount" in failed.stderr and "hidden-key" not in failed.stderr, failed
            link.unlink()
    # A login in the settings would win over the login of the account.
    (dotfiles / "kept.json").write_text((dotfiles / "claude.json").read_text())
    for text, reason in (
        *(('{"env":{"%s":"hidden-key"}}' % name, f"sets {name} in env")
          for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN")),
        ('\ufeff{"env":{"ANTHROPIC_API_KEY":"hidden-key"}}', "sets ANTHROPIC_API_KEY in env"),
        ('{"env":{"ANTHROPIC_API_KEY":"hidden-key"', "is not valid JSON"),
    ):
        (dotfiles / "claude.json").write_text(text)
        failed = run("--connect", "claude", "bad", answer="1\n", error=True)
        assert reason in failed.stderr and "hidden-key" not in failed.stderr, failed
        assert "Which settings" not in failed.stderr, failed
    code, shown = waits(env, "--connect", "claude", "bad")
    assert code == 1 and "is not valid JSON" in shown, shown
    (dotfiles / "kept.json").rename(dotfiles / "claude.json")
    # Another command can take the name while the question is open.
    waiting = subprocess.Popen(
        [CLI / "target/release/workbench", "--connect", "claude", "bad"],
        env=env, text=True, stdin=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    assert "Which settings" in waiting.stderr.readline()
    (accounts / "claude-bad").mkdir(mode=0o700)
    (accounts / "claude-bad/kept").touch()
    _, late = waiting.communicate("1\n", timeout=30)
    assert waiting.returncode == 1 and "claude-bad already exists" in late, late
    (accounts / "claude-bad/kept").unlink()
    (accounts / "claude-bad").rmdir()
    # A name that is in use needs no answer.
    assert "Which settings" not in run("--connect", "claude", "work", error=True).stderr
    shutil.rmtree(folder)
    folder.symlink_to(home)
    assert "not a link" in run("--connect", "claude", "bad", error=True).stderr
    for text, reason in (
        ('token = "secret', "not valid TOML"),
        ('cli_auth_credentials_store = "keyring"', 'to "file"'),
    ):
        (dotfiles / "codex.toml.in").write_text(text)
        failed = run("--connect", "codex", "bad", answer="1\n", error=True)
        assert reason in failed.stderr and "secret" not in failed.stderr, failed
    # On a disk that ignores case, this name stops the copy halfway.
    link = profile / "accounts/codex/config.toml"
    link.unlink()
    (link.parent / "Config.toml").write_text("")
    if link.exists():
        run("--connect", "codex", "bad", answer="1\n", error=True)
    (link.parent / "Config.toml").unlink()
    assert sorted(accounts.iterdir()) == before

    # A byte order mark is valid only at the start of a file.
    link.write_text('\ufeffmodel = "gpt"\n')
    run("--connect", "codex", "bad", answer="1\n")
    marked = accounts / "codex-bad/.codex/config.toml"
    assert marked.read_text() == vanilla + 'model = "gpt"\n'


if __name__ == "__main__":
    test(templates)
