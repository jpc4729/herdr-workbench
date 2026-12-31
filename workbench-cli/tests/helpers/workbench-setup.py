"""Build a setup from an install and a profile, and start fake tools with it."""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

CLI = Path(__file__).resolve().parents[2]
REPO = CLI.parent
sys.path.append(str(CLI / "tests/support"))
from install import install, python3  # noqa: E402

TOOLS = ("claude", "codex", "agy", "grok")
FAKE = """#!/bin/sh
if [ "$*" = "login --status" ]; then echo "Signed in as agy@example.com (Google OAuth)."; exit; fi
exec python3 -I -c 'import json, os, sys; print(json.dumps([sys.argv[1:], dict(os.environ)]))' "$@"
"""


def main(tmp):
    root, home, tools, profile = (tmp / name for name in ("root dir", "home", "tools", 'pro "file"'))
    for folder in (home, tools, profile):
        folder.mkdir(mode=0o700)
    shutil.copy(CLI / "helpers/workbench-setup.py", install(root, *(f"{tool}-default" for tool in TOOLS)))
    shutil.copytree(REPO / "roles", root / "roles")
    shutil.copytree(REPO / "rules", root / "rules")
    shutil.copytree(CLI / "themes", root / "themes")
    flow = (root / "rules/flow.md").read_text().strip()
    shutil.copytree(REPO / "skills", root / "skills")
    python3(tools)
    for tool in TOOLS:
        (tools / tool).write_text(FAKE)
        (tools / tool).chmod(0o755)
    config = root / "accounts/codex-default/.codex/config.toml"
    env = {"HOME": str(home), "PATH": f"{tools}:{os.environ['PATH']}"}

    def run(*args, error=False):
        result = subprocess.run([root / "bin/workbench", *args], env=env, cwd=home, text=True, capture_output=True,
                                timeout=20, check=False)
        assert bool(result.returncode) == error, (args, result)
        return result.stderr if error else result.stdout

    def start(tool, *args):
        found, seen = json.loads(run(*(args or ("--here", "--start", f"{tool}-default"))))
        return found, seen

    def options(args, flag):
        return [args[i + 1] for i, arg in enumerate(args) if arg == flag]

    # An install always has a setup. Without one, no session starts plain.
    assert "workbench --setup" in run("--here", "--start", "claude-default", error=True)

    # Without a profile, a session has the flow, skills and roles, and no other rules.
    assert "No profile" in run("--setup")
    args, seen = start("claude")
    folder = Path(options(args, "--plugin-dir")[0])
    assert json.loads((folder / ".claude-plugin/plugin.json").read_text())["name"] == "workbench"
    # --add-dir would ask about trust at each start.
    assert "--add-dir" not in args
    assert Path(options(args, "--append-system-prompt-file")[0]).read_text() == f"{flow}\n"
    assert (folder / "skills/plan-work").resolve() == root / "skills/plan-work"
    plan = subprocess.run(["python3", "-I", folder / "skills/plan-work/scripts/plan.py", "--help"],
                          capture_output=True, text=True, check=True)
    assert "plan.py show" in plan.stdout
    agents = json.loads(options(args, "--agents")[0])
    assert set(agents) == {"worker", "reviewer"} and all(role["omitClaudeMd"] for role in agents.values())
    assert "model" not in agents["worker"] and "Start no agents" in agents["worker"]["prompt"]
    assert f"developer_instructions={json.dumps(flow, ensure_ascii=False)}" in start("codex")[0]
    # Each skill that the flow names is one of Workbench, because a session can have no profile.
    named = set(re.findall(r"`([a-z-]+)` skill", flow))
    assert named and all((root / f"skills/{name}/SKILL.md").is_file() for name in named), named

    # Claude Code gets the folder that the other tools read by themselves. It can be missing, and a skill in it needs no build.
    shared = Path(options(args, "--plugin-dir")[1])
    assert json.loads((shared / ".claude-plugin/plugin.json").read_text())["name"] == "agents" and not (shared / "skills").exists()
    mine = home / ".agents/skills/mine/SKILL.md"
    mine.parent.mkdir(parents=True)
    mine.write_text("no frontmatter")
    assert (shared / "skills/mine/SKILL.md").samefile(mine)
    # A build replaces the link and never what it leads to.
    run("--setup")
    assert mine.is_file() and (shared / "skills").is_symlink() and len(options(start("claude")[0], "--plugin-dir")) == 2
    # In a session of a connected Antigravity account, HOME is a folder of Workbench.
    env["HOME"] = str(root / "accounts/agy-default")
    run("--setup")
    assert not (shared / "skills").readlink().is_relative_to(root)
    env["HOME"] = str(home)
    run("--setup")

    # A profile adds rules, skills, limits and models.
    secret = 'Rule "one" \\ ünï\n\n- second'
    (profile / "rules.md").write_text(f"{secret}\n")
    (profile / "rules.codex.md").write_text("Only Codex.\n")
    (profile / "roles.md").write_text("- Use the Trash.\n")
    (profile / "roles.json").write_text(json.dumps({
        "claude": {"worker": {"model": "opus", "effort": "medium"}}, "codex": {"model": "gpt-x", "reviewer": {"effort": "xhigh"}},
    }))
    for name in ("own", "artifact"):
        (profile / "skills" / name).mkdir(parents=True)
        (profile / f"skills/{name}/SKILL.md").write_text(f"---\nname: {name}\ndescription: >\n  My {name}\n  skill.\n---\nBody\n")
    (profile / "skills/asked").mkdir()
    (profile / "skills/asked/SKILL.md").write_text("---\nname: asked\ndescription: Asked.\ndisable-model-invocation: true\n---\nBody\n")
    choices = root / "setup.json"
    choices.touch(mode=0o600)
    choices.write_text(json.dumps({"profile": str(profile), "off": {"skills": ["triage"]}}))
    assert "the flow and your rules." in run("--setup")
    manifest = json.loads((root / "setup/manifest.json").read_text())
    items = {(item["kind"], item["name"]): item for item in manifest["items"]}
    assert items["skill", "own"]["origin"] == "profile" and items["skill", "artifact"]["replaces"] == "workbench"
    assert not items["skill", "triage"]["on"] and items["skill", "plan-work"]["origin"] == "workbench"
    assert items["rules", "rules.md"]["tools"] == list(TOOLS) and items["rules", "rules.codex.md"]["tools"] == ["codex"]
    assert items["rules", "rules.md"]["source"] == str(profile / "rules.md")

    args, seen = start("claude")
    skills = root / "setup/claude/skills"
    assert (skills / "own").resolve() == profile / "skills/own" == (skills / "artifact").resolve().with_name("own")
    assert not (skills / "triage").exists()
    assert Path(options(args, "--append-system-prompt-file")[0]).read_text() == f"{flow}\n\n{secret}\n"
    worker = json.loads(options(args, "--agents")[0])["worker"]
    assert (worker["model"], worker["effort"]) == ("opus", "medium") and "Use the Trash." in worker["prompt"]
    assert seen["PATH"].startswith(f"{root}/bin:") and seen["WORKBENCH_MAIN_CONFIG"] == f"{root}/config"

    # Codex gets all of it as options. The user's own instructions stay.
    config.write_text(config.read_text() + "developer_instructions = 'Mine.'\n")
    args, seen = start("codex")
    values = tomllib.loads("\n".join(options(args, "-c")[1:]))
    assert options(args, "-c")[0] == "plugins.workbench@workbench.enabled=true"
    assert values["developer_instructions"] == f"Mine.\n\n{flow}\n\n{secret}\n\nOnly Codex."
    role = tomllib.loads(Path(values["agents"]["reviewer"]["config_file"]).read_text())
    assert (role["model"], role["model_reasoning_effort"]) == ("gpt-x", "xhigh") and "Use the Trash." in role["developer_instructions"]
    assert json.loads((root / "setup/models.json").read_text()) == {"worker": "gpt-x", "reviewer": "gpt-x"}
    link = config.parent / "plugins/cache/workbench"
    plugin = next(link.glob("workbench/*/.codex-plugin/plugin.json"))
    assert json.loads(plugin.read_text())["name"] == "workbench" and (plugin.parents[1] / "skills/own/SKILL.md").is_file()

    args, seen = start("agy")
    folder = Path(options(args, "--add-dir")[0])
    assert (folder / "AGENTS.md").read_text() == f"{flow}\n\n{secret}\n"
    # Antigravity skips a skill that is a link out of its folder. A script must still find its install.
    own = folder / ".agents/skills/own"
    assert not own.is_symlink() and (own / "SKILL.md").is_file() and not (own / "SKILL.md").is_symlink()
    script = folder / ".agents/skills/plan-work/scripts/plan.py"
    assert script.resolve() == (root / "skills/plan-work/scripts/plan.py").resolve()
    assert "send_message" in (folder / ".agents/agents/worker.md").read_text()
    (words,) = options(start("grok")[0], "--rules")
    assert words.startswith(f"{flow}\n\n{secret}\n\n") and f"{profile}/skills/own/SKILL.md" in words and "- `own`: My own skill." in words
    assert "- `asked`: Only when the user names it. Asked." in words
    for path in re.findall(r"File: `(.*?)`", words):
        assert Path(path).is_file(), path

    # A resume has the same setup. A worker has the roles and no flow or rules.
    uuid = "01234567-89ab-7def-8123-456789abcdef"
    for tool, last in (("claude", ["--resume", uuid]), ("codex", ["resume", uuid]), ("grok", ["--resume", uuid])):
        args, seen = start(tool, "--account-helper", f"{tool}-default", "recover", uuid)
        assert args[-2:] == last and args[:-2] == start(tool)[0], args
        args, seen = start(tool, "--account-helper", f"{tool}-default", "herd", "task")
        assert args[-1] == "task" and "--rules" not in args and "--append-system-prompt-file" not in args
        assert not any(arg.startswith("developer_instructions") for arg in args)
        assert "WORKBENCH_MAIN_CONFIG" not in seen
        assert seen["WORKBENCH_HERD_CONFIG"] == f"{root}/config" and seen["PATH"].startswith(f"{root}/bin:")

    # The options of the profile reach each main session of the tool, and no worker.
    shared = {"claude": ["--dangerously-skip-permissions"], "codex": ["--dangerously-bypass-approvals-and-sandbox"],
              "agy": ["--dangerously-skip-permissions"], "grok": ["--always-approve"]}
    assert "--ask-for-approval=on-request" in start("codex")[0]
    (profile / "options.json").write_text(json.dumps(shared))
    run("--setup")
    for tool in ("claude", "codex", "grok"):
        assert start(tool)[0][-1:] == shared[tool]
        assert shared[tool][0] in start(tool, "--account-helper", f"{tool}-default", "recover", uuid)[0]
        assert shared[tool][0] not in start(tool, "--account-helper", f"{tool}-default", "herd", "task")[0]
    assert "--ask-for-approval=on-request" not in start("codex")[0]
    assert json.loads((root / "setup/agy.json").read_text())["options"] == shared["agy"]
    for text in ('{"claude": "--x"}', '{"other": ["--x"]}', '{"claude": [""]}', '{"claude": ["a\\nb"]}'):
        (profile / "options.json").write_text(text)
        assert "options.json takes" in run("--setup", error=True)
    (profile / "options.json").write_text(json.dumps(shared))

    # The options of an account come last and replace those of the profile, also an empty list.
    file = root / "accounts/claude-default/options.json"
    file.touch(mode=0o600)
    file.write_text('["--model", "haiku"]')
    assert start("claude")[0][-2:] == ["--model", "haiku"] and shared["claude"][0] not in start("claude")[0]
    file.write_text("[]")
    assert shared["claude"][0] not in start("claude")[0]
    # An empty file is a source too, so that Sources sees a later edit.
    (profile / "options.json").write_text("{}")
    run("--setup")
    assert str(profile / "options.json") in json.loads((root / "setup/manifest.json").read_text())["sources"]
    (profile / "options.json").unlink()
    run("--setup")

    # Without a theme in the profile, each tool keeps its own. Claude Code still lists those of Workbench.
    herd = {tool: ("--account-helper", f"{tool}-default", "herd", "task") for tool in ("claude", "codex", "grok")}
    themes = config.parent / "themes"
    assert "--settings" not in start("claude")[0] and "GROK_THEME" not in start("grok")[1] and not themes.exists()
    assert (root / "setup/claude/themes/dark-2026.json").is_file()
    # The theme of the profile reaches each main session and each worker.
    (profile / "theme.json").write_text('{"theme": "dark-2026"}')
    run("--setup")
    chosen = {"theme": "custom:workbench:dark-2026"}
    for more in ((), herd["claude"]):
        assert [json.loads(value) for value in options(start("claude", *more)[0], "--settings")] == [chosen]
    for more in ((), herd["codex"]):
        assert 'tui.theme="dark-2026"' in options(start("codex", *more)[0], "-c")
        assert (themes / "dark-2026.tmTheme").samefile(root / "themes/codex/dark-2026.tmTheme")
    for more in ((), herd["grok"]):
        seen = start("grok", *more)[1]
        assert (seen["GROK_THEME"], seen["GROK_TERMINAL_THEME"]) == ("terminal", "1")
    assert "theme" not in (root / "setup/agy.json").read_text()
    # Claude Code uses only its last --settings. The values of a worker and of the user stay, and a file too.
    args = start("claude", *herd["claude"], "--settings", '{"outputStyle": "default"}')[0]
    assert [json.loads(value) for value in options(args, "--settings")] == [{**chosen, "outputStyle": "default"}]
    args = start("claude", *herd["claude"], "--settings", '{"theme": "light"}')[0]
    assert [json.loads(value) for value in options(args, "--settings")] == [{"theme": "light"}]
    assert options(start("claude", *herd["claude"], "--settings", "/my.json")[0], "--settings") == ["/my.json"]
    # A theme of the user with the same name stays. A link that a removed install left is replaced.
    (themes / "dark-2026.tmTheme").unlink()
    (themes / "dark-2026.tmTheme").write_text("mine")
    (themes / "light-2026.tmTheme").unlink()
    (themes / "light-2026.tmTheme").symlink_to(tmp / "gone/themes/codex/light-2026.tmTheme")
    start("codex")
    assert (themes / "dark-2026.tmTheme").read_text() == "mine" and (themes / "light-2026.tmTheme").is_file()
    # A broken link of the user stays.
    (themes / "light-2026.tmTheme").unlink()
    (themes / "light-2026.tmTheme").symlink_to(tmp / "gone")
    start("codex")
    assert (themes / "light-2026.tmTheme").readlink() == tmp / "gone"
    for text in ("{}", '{"theme": "dark"}', '{"theme": ["dark-2026"]}', '{"theme": "../x"}', '{"theme": "dark-2026", "more": 1}'):
        (profile / "theme.json").write_text(text)
        assert "takes a theme, which is one of dark-2026, light-2026" in run("--setup", error=True), text
    (profile / "theme.json").unlink()
    run("--setup")
    assert "--settings" not in start("claude")[0]

    # A rule for branch names. Only the app reads the pattern, so one that Python cannot read is good here.
    rule = {"pattern": "(?<type>feat|fix)/\\p{Ll}+", "help": "Use feat/name"}
    (profile / "branches.json").write_text(json.dumps(rule))
    run("--setup")
    built = json.loads((root / "setup/manifest.json").read_text())
    assert json.loads((root / "setup/branches.json").read_text()) == rule
    assert str(profile / "branches.json") in built["sources"] and "branches.json" in built["listing"]
    assert [item["tools"] for item in built["items"] if item["kind"] == "branches"] == [["claude", "codex", "agy", "grok"]]
    for text in ("{}", '{"pattern": "a"}', '{"pattern": "a", "help": 1}', '{"pattern": "a", "help": " "}',
                 '{"pattern": "a", "help": "b", "more": "c"}', json.dumps({"pattern": "a" * 501, "help": "b"}), '{"pattern": "a\\nb", "help": "b"}'):
        (profile / "branches.json").write_text(text)
        assert "takes a pattern and a help text" in run("--setup", error=True), text
    assert json.loads((root / "setup/branches.json").read_text()) == rule, "a mistake leaves the last good one"
    (profile / "branches.json").unlink()
    (profile / "branches.json").symlink_to(tmp / "nothing")
    assert "takes a pattern and a help text" in run("--setup", error=True)
    (profile / "branches.json").unlink()
    (profile / "branches.json").mkdir()
    assert "takes a pattern and a help text" in run("--setup", error=True)
    (profile / "branches.json").rmdir()
    run("--setup")
    assert not (root / "setup/branches.json").exists()

    # hc must reach the core of this terminal, although the tool has the user's own config folder.
    env["HC_TERMINAL_SOCKET"] = "/run/hc.sock"
    for args in ((), ("--account-helper", "claude-default", "herd", "task")):
        assert start("claude", *args)[1]["HC_SOCKET"] == "/run/hc.sock"
    del env["HC_TERMINAL_SOCKET"]
    assert "HC_SOCKET" not in start("claude")[1]

    # The skills in ui/ load like those in skills/. A name in both is a mistake.
    (profile / "ui/look").mkdir(parents=True)
    (profile / "ui/LICENSE").write_text("MIT\n")
    (profile / "ui/look/SKILL.md").write_text("---\nname: look\ndescription: My look skill.\n---\nBody\n")
    run("--setup")
    built = json.loads((root / "setup/manifest.json").read_text())
    assert "ui/look/SKILL.md" in built["listing"]
    assert [item["origin"] for item in built["items"] if item["name"] == "look"] == ["profile"]
    assert (root / "setup/claude/skills/look").resolve() == profile / "ui/look"
    (profile / "ui/own").mkdir()
    (profile / "ui/own/SKILL.md").write_text("---\nname: own\ndescription: Twice.\n---\nBody\n")
    assert "the skill own is in both skills and ui" in run("--setup", error=True)
    shutil.rmtree(profile / "ui")
    run("--setup")

    # A link or a description that is not valid stops the build and leaves the last setup.
    before = (root / "setup/manifest.json").read_text()
    (profile / "skills/lost").symlink_to(tmp / "nothing")
    assert "leads to no folder" in run("--setup", error=True)
    (profile / "skills/lost").unlink()
    (profile / "skills/quoted").mkdir()
    (profile / "skills/quoted/SKILL.md").write_text('---\nname: quoted\ndescription: "One" or "two"\n---\nBody\n')
    assert "is not valid" in run("--setup", error=True) and (root / "setup/manifest.json").read_text() == before
    shutil.rmtree(profile / "skills/quoted")

    (profile / "rules.grok.md").write_bytes(b"\xff")
    assert run("--setup", error=True).endswith("rules.grok.md is not UTF-8 text\n")
    (profile / "rules.grok.md").unlink()

    # The tools hide a missing file. Workbench does not start with one.
    hidden = (profile / "skills/own").rename(profile / "gone")
    for tool in TOOLS:
        message = run("--here", "--start", f"{tool}-default", error=True)
        assert "skills/own/SKILL.md is missing" in message and "workbench --setup" in message, message
    hidden.rename(profile / "skills/own")
    role = (root / "setup/codex/worker.toml").rename(tmp / "role")
    assert "worker.toml is missing" in run("--here", "--start", "codex-default", error=True)
    role.rename(root / "setup/codex/worker.toml")
    link.unlink()
    start("codex")
    assert link.is_symlink()
    # A link that a removed install left is replaced.
    link.unlink()
    link.symlink_to(tmp / "gone/setup/codex")
    preflight = ("--account-helper", "codex-default", "check-start")
    for target in (tmp / "gone/setup/codex", None, root / "setup/codex"):
        link.unlink(missing_ok=True)
        if target:
            link.symlink_to(target)
        link.parent.chmod(0o500)
        try:
            if not os.access(link.parent, os.W_OK):
                run(*preflight, error=target != root / "setup/codex")
                assert (link.resolve() if link.is_symlink() else None) == target
        finally:
            link.parent.chmod(0o700)
    link.unlink()
    link.symlink_to(tmp / "gone/setup/codex")
    started = root / "state/workbench/started"
    started.chmod(0o755)
    assert "0700" in run(*preflight, error=True)
    started.chmod(0o700)
    saved = started.rename(tmp / "started")
    started.parent.chmod(0o500)
    try:
        if not os.access(started.parent, os.W_OK):
            run(*preflight, error=True)
            assert not started.exists()
    finally:
        started.parent.chmod(0o700)
        saved.rename(started)
    records = set(started.iterdir())
    run(*preflight)
    assert set(started.iterdir()) == records
    assert link.resolve() == tmp / "gone/setup/codex"
    start("codex")
    assert link.resolve() == root / "setup/codex"
    link.unlink()
    link.symlink_to(home)
    assert "link to another place" in run(*preflight, error=True)
    assert link.resolve() == home
    assert "link to another place" in run("--here", "--start", "codex-default", error=True)
    link.unlink()
    link.mkdir()
    assert "is not a link" in run("--here", "--start", "codex-default", error=True)
    link.rmdir()

    # A switch changes only its own choice, and a new session follows it.
    choices.write_text(json.dumps({**json.loads(choices.read_text()), "projects": "/p"}))
    run("--setup", "off", "skill", "artifact")
    run("--setup", "off", "rules")
    # The flow and the rules of the user each have their own switch.
    assert Path(options(start("claude")[0], "--append-system-prompt-file")[0]).read_text() == f"{flow}\n"
    run("--setup", "off", "flow")
    assert json.loads(choices.read_text()) == {"profile": str(profile), "projects": "/p", "off": {"skills": ["artifact", "triage"], "rules": True, "flow": True}}
    args, seen = start("claude")
    assert not (skills / "artifact").exists() and "--append-system-prompt-file" not in args
    run("--setup", "on", "rules")
    assert Path(options(start("claude")[0], "--append-system-prompt-file")[0]).read_text() == f"{secret}\n"
    for args in (("flow",), ("skill", "artifact"), ("skill", "triage")):
        run("--setup", "on", *args)
    assert json.loads(choices.read_text()) == {"profile": str(profile), "projects": "/p", "off": {}}
    assert (skills / "artifact").exists() and (skills / "triage").exists() and choices.stat().st_mode & 0o777 == 0o600
    saved = choices.read_text()
    for args in (("off", "skill", "nothing"), ("off", "skill"), ("off", "role", "worker"), ("off", "rules", "x"), ("off", "flow", "x"), ("off", "skill", "../x")):
        run("--setup", *args, error=True)
        assert choices.read_text() == saved

    # A bad source leaves the last good setup.
    before = (root / "setup/manifest.json").read_text()
    lost = (root / "rules/flow.md").rename(tmp / "flow")
    assert "flow.md is missing or empty" in run("--setup", error=True) and (root / "setup/manifest.json").read_text() == before
    lost.rename(root / "rules/flow.md")
    for path, bad in ((profile / "roles.json", '{"claude": {"model": "a b"}}'), (profile / "roles.json", "["),
                      (profile / "skills/own/SKILL.md", "no frontmatter"), (choices, '{"profile": "/missing"}')):
        saved = path.read_text()
        path.write_text(bad)
        assert run("--setup", error=True).startswith("workbench: ")
        path.write_text(saved)
        assert (root / "setup/manifest.json").read_text() == before and not list(root.glob(".setup.*"))
    run("--setup", "extra", error=True)
    shutil.move(root / "setup", tmp / "setup")
    (root / "setup").mkdir(mode=0o700)
    (root / "setup/mine").touch()
    assert "not a setup" in run("--setup", error=True) and (root / "setup/mine").exists()

    # Sharpen reads the input box through the editor of the tool, so each session gets workbench-editor in the variable
    # that the tool reads, and keeps the user's own editor. A tool splits the value at spaces, so this root gives only its name.
    shutil.rmtree(root / "setup")
    shutil.copy(CLI / "helpers/workbench-editor", root / "bin")
    choices.unlink()
    env.update(VISUAL="code --wait", EDITOR="vim")
    run("--setup")
    names = ("VISUAL", "EDITOR", "WORKBENCH_USER_VISUAL", "WORKBENCH_USER_EDITOR")
    def editors(editor):
        for tool in TOOLS:
            wanted = ["code --wait", editor, None, "vim"] if tool == "agy" else [editor, "vim", "code --wait", None]
            child = start(tool)[1]
            assert [child.get(name) for name in names] == wanted, tool
            assert shutil.which(editor, path=child["PATH"]) == str(root / "bin/workbench-editor"), tool

    editors("workbench-editor")
    root = root.rename(tmp / "root")
    run("--setup")
    editors(str(root / "bin/workbench-editor"))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        main(Path(folder).resolve())
