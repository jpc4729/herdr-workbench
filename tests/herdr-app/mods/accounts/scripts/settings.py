"""A new account starts with the settings of the profile, or with none."""

import json
import shutil
import stat
import subprocess
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from provider import TOOLS
from signins import test

VANILLA = 'cli_auth_credentials_store = "file"\n'
SETTINGS = {"model": "opus", "enabledPlugins": {"docs@market": True, "off@market": False, "own@builtin": True}}


def files(folder):
    return {str(path.relative_to(folder)): path.read_text() for path in folder.rglob("*") if path.is_file() and path.name != "auth.json"}


def profile(w):
    """The settings of the user, some of them links to the dotfiles."""
    folder = w.folder / "my profile"
    (w.root / "setup.json").write_text(json.dumps({"profile": str(folder)}))
    dotfiles = w.folder / "dotfiles"
    dotfiles.mkdir()
    (dotfiles / "claude.json").write_text(json.dumps(SETTINGS))
    (dotfiles / "codex.toml.in").write_text('# Mine\nmodel = "gpt"\n\n[projects."@HOME@/code"]\ntrust_level = "trusted"\n')
    for name, text in {"claude/CLAUDE.md": "Be brief.\n", "claude/hooks/check.sh": "#!/bin/sh\n", "claude/.DS_Store": "",
                       "agy/antigravity-cli/settings.json": '{"model":"neon"}', "agy/AGENTS.md": "Be brief.\n",
                       "grok/config.toml": "[ui]\n"}.items():
        path = folder / "accounts" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    (folder / "accounts/claude/hooks/check.sh").chmod(0o755)
    (folder / "accounts/claude/settings.json").symlink_to(dotfiles / "claude.json")
    (folder / "accounts/codex").mkdir()
    (folder / "accounts/codex/config.toml").symlink_to(dotfiles / "codex.toml.in")
    return folder / "accounts", dotfiles


def copies(w):
    (w.root / "setup.json").write_text(json.dumps({"profile": str(w.folder / "my profile")}))
    assert "does not exist" in w.act("connect", "claude", fail=True).stderr
    # No template, or an empty one, asks nothing.
    (w.folder / "my profile/accounts/codex").mkdir(parents=True)
    (w.folder / "my profile/accounts/codex/.DS_Store").touch()
    for tool in ("claude", "codex"):
        assert "Which settings" not in w.act("connect", tool, "plain").stderr
    assert files(w.config("codex-plain")) == {"config.toml": VANILLA}
    shutil.rmtree(w.folder / "my profile")

    accounts, dotfiles = profile(w)
    asked = w.act("connect", "claude", "work", answer="\nyes\n1\n").stderr
    assert "CLAUDE.md, hooks/check.sh, settings.json" in asked and asked.count("Type 1 or 2") == 3, asked
    template = {name: text for name, text in files(accounts / "claude").items() if name != ".DS_Store"}
    assert files(w.config("claude-work")) == template and len(template) == 3
    for path in w.config("claude-work").rglob("*"):
        private = 0o600 if path.is_file() and path.name != "check.sh" else 0o700
        assert not path.is_symlink() and stat.S_IMODE(path.stat().st_mode) == private, path
    # Claude Code loads only plugins that are installed. The first command reads the marketplaces and asks no model.
    login, status, sync, *installs = w.commands("claude-work")
    assert [login, status] == list(TOOLS["claude"][:2]) and sync[:2] == ["-p", "/usage"] and sync[-2:] == ["--setting-sources", "user"]
    assert "--strict-mcp-config" in sync and sync[sync.index("--max-turns") + 1] == "1"
    assert installs == [["plugin", "install", "docs@market", "--scope", "user"]]
    env = w.calls("claude-work")[3][3]
    assert env["CLAUDE_CONFIG_DIR"] == str(w.config("claude-work")) and env["CLAUDE_CODE_SYNC_PLUGIN_INSTALL"] == "1"
    assert "inherited" not in env.values()
    w.act("sign-in", "claude-work")
    assert len([args for args in w.commands("claude-work") if args[0] == "plugin"]) == 1

    # Codex keeps its login in a file, and the rest of the text stays as it is.
    w.act("connect", "codex", "work", answer="1\n")
    text = (dotfiles / "codex.toml.in").read_text()
    assert files(w.config("codex-work"))["config.toml"] == VANILLA + text.replace("@HOME@", str(w.home)) != VANILLA + text
    w.act("connect", "agy", answer="yes\n1\n")
    assert files(w.config("agy-default")) == files(accounts / "agy")
    w.act("connect", "grok", answer="1\n")
    assert files(w.config("grok-default")) == {"config.toml": "[ui]\n"}
    # The other answer gives the same account as no template.
    for tool in ("claude", "codex"):
        w.act("connect", tool, "vanilla", answer="2\n")
        assert files(w.config(f"{tool}-vanilla")) == files(w.config(f"{tool}-plain")), tool
        assert len(w.calls(f"{tool}-vanilla")) == 2

    # A plugin that fails only warns. In a terminal that closes with the program, the words stay on screen.
    (w.folder / "fail").write_text("claude plugin install docs@market --scope user")
    warned = w.act("connect", "claude", "warned", answer="1\n")
    assert "Could not install docs@market" in warned.stderr and warned.stdout.endswith("Connected claude-warned.\n")
    code, shown = w.waits("connect", "claude", "seen", answer="1\n")
    assert code == 0 and "Could not install docs@market" in shown and "Connected claude-seen." in shown, shown
    # A login that failed keeps the settings for the next one.
    (w.folder / "fail").write_text("claude auth login")
    w.act("connect", "claude", "retry", answer="1\n", fail=True)
    code, shown = w.waits("sign-in", "claude-retry")
    assert code == 1 and "The claude login failed" in shown, shown
    (w.folder / "fail").write_text("")
    assert "Which settings" not in w.act("sign-in", "claude-retry").stderr
    assert files(w.config("claude-retry")) == template and w.commands("claude-retry")[-1][0] == "plugin"

    # An import copies the history, and asks as well.
    history = w.home / ".claude-old/projects/-dir/one.jsonl"
    history.parent.mkdir(parents=True)
    history.write_text("{}\n")
    (w.home / ".claude-old/settings.json").write_text("untrusted")
    w.act("import", "claude-old", answer="1\n")
    assert files(w.config("claude-old")) == {**template, "projects/-dir/one.jsonl": "{}\n"}


def refusals(w):
    """Nothing is left of an account whose template is not usable, or with no answer."""
    accounts, dotfiles = profile(w)
    folder = accounts / "claude"
    (w.home / ".claude-other").mkdir()

    def bad(tool, reason, answer="1\n", secret="hidden-key"):
        failed = w.act("connect", tool, *([] if tool in ("agy", "grok") else ["bad"]), answer=answer, fail=True).stderr
        assert reason in failed and secret not in failed and "Which settings" not in failed, failed
        assert not list(w.accounts.iterdir() if w.accounts.exists() else ())

    for args in (("connect", "claude", "bad"), ("import", "claude-other")):
        assert "Cancelled, and no account was made" in w.act(*args, fail=True).stderr
    (w.folder / "auth.json").write_text("private")
    for name, target, reason in (("notes.json", w.folder / "auth.json", "is a login"), ("history", w.home, "link to a file"),
                                 ("gone", w.folder / "missing", "Cannot read")):
        (folder / name).symlink_to(target)
        bad("claude", reason)
        (folder / name).unlink()
    for tool, name in (("claude", ".Credentials.json"), ("grok", "mcp_credentials.json"), ("grok", "auth-xai-subscription-token.json"),
                       ("agy", "antigravity-cli/mcp_oauth_tokens.json")):
        login = accounts / tool / name
        login.write_text("private")
        bad(tool, "is a login", answer="yes\n1\n")
        login.unlink()
    for name, text in ((".claude.json", '{"oauthAccount":{"emailAddress":"hidden-key"}}'), (".claude.json", '{"primaryApiKey":"hidden-key"}'),
                       (".Claude.json", '{"primaryApiKey":"hidden-key"}'), (".claude.json", '{"hidden-key')):
        (w.folder / name).write_text(text)
        for link in (folder / name, folder / "state.json"):
            link.symlink_to(w.folder / name)
            bad("claude", "no oauthAccount")
            link.unlink()
    # A login in the settings would win over the login of the account.
    settings = (dotfiles / "claude.json").read_text()
    for text, reason in (
        *((json.dumps({"env": {name: "hidden-key"}}), f"sets {name} in env")
          for name in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN")),
        ('\ufeff{"env":{"ANTHROPIC_API_KEY":"hidden-key"}}', "sets ANTHROPIC_API_KEY in env"),
        ('{"env":{"ANTHROPIC_API_KEY":"hidden-key"', "is not valid JSON"),
    ):
        (dotfiles / "claude.json").write_text(text)
        bad("claude", reason)
    code, shown = w.waits("connect", "claude", "bad")
    assert code == 1 and "is not valid JSON" in shown, shown
    (dotfiles / "claude.json").write_text(settings)
    for text, reason in (('token = "hidden-key', "not valid TOML"), ('cli_auth_credentials_store = "keyring"', 'to "file"'),
                         ('cli_auth_credentials_store = ["file"]', 'to "file"')):
        (dotfiles / "codex.toml.in").write_text(text)
        bad("codex", reason)
    # On a disk that ignores case, this name stops the copy halfway.
    link = accounts / "codex/config.toml"
    link.unlink()
    (link.parent / "Config.toml").write_text("")
    if link.exists():
        w.act("connect", "codex", "bad", answer="1\n", fail=True)
        assert not list(w.accounts.iterdir())
    (link.parent / "Config.toml").unlink()
    # A byte order mark is valid only at the start of a file.
    link.write_text('\ufeffmodel = "gpt"\n')
    w.act("connect", "codex", "marked", answer="1\n")
    assert files(w.config("codex-marked"))["config.toml"] == VANILLA + 'model = "gpt"\n'

    # Another command can take the name while the question is open.
    with subprocess.Popen(w.command("connect", "claude", "bad"), cwd=w.project, env=w.env, text=True,
                          stdin=subprocess.PIPE, stderr=subprocess.PIPE) as waiting:
        assert "Which settings" in waiting.stderr.readline()
        (w.accounts / "claude-bad").mkdir()
        (w.accounts / "claude-bad/kept").touch()
        _, late = waiting.communicate("1\n", timeout=30)
    assert waiting.returncode == 1 and "claude-bad already exists" in late, late
    assert {path.name for path in w.accounts.iterdir()} == {"claude-bad", "codex-marked"}
    # A name that is in use needs no answer.
    assert "Which settings" not in w.act("connect", "claude", "bad", fail=True).stderr
    shutil.rmtree(folder)
    folder.symlink_to(w.home)
    assert "not a link" in w.act("connect", "claude", "new", fail=True).stderr
    (w.root / "setup.json").write_text('{"profile": "relative"}')
    assert "setup.json" in w.act("connect", "claude", "new", fail=True).stderr


if __name__ == "__main__":
    test(copies, refusals)
