"""sources.py build, on and off: what the setup has, from the install and a profile, and what a build refuses."""

import json
import re
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.append(str(Path(__file__).parent / "support"))
from install import REPO, TOOLS, put, skill, with_install


def content(f):
    """The rules, skills, roles, themes and templates that pack-layout puts in the mod."""
    for name in ("rules", "roles", "skills", "themes", "herdr-core/templates"):
        shutil.copytree(REPO / name, f.mod / Path(name).name, ignore=shutil.ignore_patterns("__pycache__"))
    return (f.mod / "rules/flow.md").read_text().strip()


def profile(f):
    folder = f.home.parent / 'pro "file"'
    folder.mkdir(exist_ok=True)
    put(f.root / "setup.json", {"profile": str(folder)})
    return folder


def read(f, name):
    return json.loads((f.root / "setup" / name).read_text())


def option(args, flag):
    return [args[i + 1] for i, arg in enumerate(args) if arg == flag]


def without_profile(f):
    flow = content(f)
    f.add("claude-default")
    args, env = f.start("claude-default")
    assert "No profile gives rules" in f.sources("build")
    own, shared = map(Path, option(args, "--plugin-dir"))
    assert json.loads((own / ".claude-plugin/plugin.json").read_text())["name"] == "workbench"
    # --add-dir would ask about trust at each start.
    assert "--add-dir" not in args and env["WORKBENCH_MAIN_CONFIG"] == str(f.root)
    assert Path(option(args, "--append-system-prompt-file")[0]).read_text() == f"{flow}\n"
    assert (own / "skills/plan-work").resolve() == f.mod / "skills/plan-work"
    agents = json.loads(option(args, "--agents")[0])
    assert set(agents) == {"worker", "reviewer"} and all(role["omitClaudeMd"] and "model" not in role for role in agents.values())
    # Each skill that the flow names is one of Workbench, because a session can have no profile.
    named = set(re.findall(r"`([a-z-]+)` skill", flow))
    assert named and all((f.mod / f"skills/{name}/SKILL.md").is_file() for name in named), named
    # Claude Code gets the folder that the other tools read by themselves. It can be missing, and a skill in it needs no build.
    assert json.loads((shared / ".claude-plugin/plugin.json").read_text())["name"] == "agents" and not (shared / "skills").exists()
    mine = put(f.home / ".agents/skills/mine/SKILL.md", "no frontmatter")
    assert (shared / "skills/mine/SKILL.md").samefile(mine)
    # A build replaces the link and never what it leads to.
    f.sources("build")
    assert mine.is_file() and (shared / "skills").is_symlink()


def first_start(f):
    """Start twice at the same time. Count only builds that publish a new setup."""
    content(f)
    f.add("claude-default")
    f.add("claude-second")
    count = f.home / "builds"
    script = f.scripts("accounts") / "session.py"
    launch = """
import os, runpy, sys
def watch(event, args):
    if event == "os.rename" and args[1].endswith("/setup"):
        with open("builds", "a") as out:
            out.write("1")
sys.addaudithook(watch)
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name="__main__")
"""

    def start(account):
        return json.loads(f.program("-c", launch, script, "start", account))[0]

    def pair():
        with ThreadPoolExecutor(2) as pool:
            first, second = pool.map(start, ("claude-default", "claude-second"))
        assert first == second and "--agents" in first

    pair()
    assert count.read_text() == "1"
    pair()
    assert count.read_text() == "1"
    own = profile(f)
    rule = put(own / "rules.md", "A new rule.")
    pair()
    assert count.read_text() == "11"
    assert "A new rule." in read(f, "codex.json")["rules"]["text"]
    rule.write_text("An edit.")
    pair()
    assert count.read_text() == "111"
    assert "An edit." in read(f, "codex.json")["rules"]["text"]
    rule.write_text("")
    start("claude-default")
    assert "An edit." not in read(f, "codex.json")["rules"]["text"]
    rule.write_text("Again.")
    start("claude-default")
    assert "Again." in read(f, "codex.json")["rules"]["text"]
    added = skill(own / "skills", "new")
    start("claude-default")
    copy = f.root / "setup/agy/.agents/skills/new/SKILL.md"
    assert copy.read_text() == added.read_text()
    added.write_text(added.read_text() + "An edit.\n")
    start("claude-default")
    assert copy.read_text() == added.read_text()
    for name in ("claude.json", "claude/rules.md", "inputs.json"):
        generated = f.root / "setup" / name
        generated.unlink()
        start("claude-default")
        assert generated.is_file()
    put(own / "options.json", {"claude": ["--example"]})
    assert "--example" in start("claude-second")
    saved = read(f, "manifest.json")
    put(own / "options.json", "invalid")
    assert "options.json" in f.start("claude-default", error=True)
    assert read(f, "manifest.json") == saved


def with_profile(f):
    flow, own = content(f), profile(f)
    secret = 'Rule "one" \\ ünï\n\n- second'
    put(own / "rules.md", f"{secret}\n")
    put(own / "rules.codex.md", "Only Codex.\n")
    put(own / "roles.md", "- Use the Trash.\n")
    put(own / "roles.json", {"claude": {"worker": {"model": "opus", "effort": "medium"}}, "codex": {"model": "gpt-x", "reviewer": {"effort": "xhigh"}}})
    skill(own / "skills", "own", ">\n  My own\n  skill.")
    skill(own / "skills", "artifact")
    skill(own / "skills", "asked", "Asked.\ndisable-model-invocation: true")
    # The skills in ui/ load like those in skills/.
    skill(own / "ui", "look")
    put(own / "ui/LICENSE", "MIT\n")
    put(f.root / "setup.json", {"profile": str(own), "off": {"skills": ["triage", "gone"]}})
    assert "the flow and your rules." in f.sources("build")
    manifest = read(f, "manifest.json")
    items = {(item["kind"], item["name"]): item for item in manifest["items"]}
    assert items["skill", "own"]["origin"] == items["skill", "look"]["origin"] == "profile"
    assert items["skill", "artifact"]["replaces"] == "workbench" and not items["skill", "triage"]["on"]
    assert items["rules", "rules.md"]["tools"] == list(TOOLS) and items["rules", "rules.codex.md"]["tools"] == ["codex"]
    assert {"ui/look/SKILL.md", "roles.json"} <= set(manifest["listing"]) and str(own / "roles.json") in manifest["sources"]

    claude, agy, codex = f.root / "setup/claude", f.root / "setup/agy", read(f, "codex.json")
    assert (claude / "rules.md").read_text() == f"{flow}\n\n{secret}\n"
    assert (claude / "skills/own").resolve() == own / "skills/own" and not (claude / "skills/triage").exists()
    worker = json.loads(option(read(f, "claude.json")["args"], "--agents")[0])["worker"]
    assert (worker["model"], worker["effort"]) == ("opus", "medium") and "Use the Trash." in worker["prompt"]
    assert codex["rules"]["text"] == f"{flow}\n\n{secret}\n\nOnly Codex."
    role = (f.root / "setup/codex/reviewer.toml").read_text()
    assert 'model = "gpt-x"\nmodel_reasoning_effort = "xhigh"\n' in role and "Use the Trash." in role
    assert read(f, "models.json") == {"worker": "gpt-x", "reviewer": "gpt-x"}
    # Antigravity skips a skill that is a link out of its folder. A script must still find its install.
    assert (agy / "AGENTS.md").read_text() == f"{flow}\n\n{secret}\n" and "send_message" in (agy / ".agents/agents/worker.md").read_text()
    folder = agy / ".agents/skills/plan-work"
    assert not folder.is_symlink() and not (folder / "SKILL.md").is_symlink()
    assert (folder / "scripts/plan.py").resolve() == f.mod / "skills/plan-work/scripts/plan.py"
    (words,) = option(read(f, "grok.json")["rules"]["args"], "--rules")
    assert words.startswith(f"{flow}\n\n{secret}\n\nWorkbench skills.") and "- `own`: My own skill." in words
    assert "- `asked`: Only when the user names it. Asked." in words and codex["rules"]["skills"] in words
    paths = re.findall(r"File: `(.*?)`", words)
    assert f"{own}/skills/own/SKILL.md" in paths and all(Path(path).is_file() for path in paths)


def choices(f):
    """The options, the theme and the rule for branches, and each switch."""
    content(f)
    own = profile(f)
    assert "settings" not in read_after(f, "claude.json") and "env" not in read(f, "grok.json")
    put(own / "options.json", {"claude": ["--a"], "agy": ["--b"]})
    put(own / "theme.json", {"theme": "dark-2026"})
    # Only the app reads the pattern, so one that Python cannot read is good here.
    rule = {"pattern": "(?<type>feat|fix)/\\p{Ll}+", "help": "Use feat/name"}
    put(own / "branches.json", rule)
    assert read_after(f, "claude.json")["settings"] == {"theme": "custom:workbench:dark-2026"}
    assert [read(f, f"{tool}.json")["options"] for tool in TOOLS] == [["--a"], [], ["--b"], []]
    (theme,) = [arg.partition("=")[2] for arg in read(f, "codex.json")["args"] if arg.startswith("tui.theme=")]
    assert Path(f"{json.loads(theme)}.tmTheme").is_file(), "Codex finds it with no file in its own folder"
    assert read(f, "grok.json")["env"] == {"GROK_THEME": "terminal", "GROK_TERMINAL_THEME": "1"} and "theme" not in (f.root / "setup/agy.json").read_text()
    assert read(f, "branches.json") == rule
    # An empty file is a source too, so that the panel sees a later edit.
    put(own / "options.json", {})
    assert str(own / "options.json") in read_after(f, "manifest.json")["sources"]
    (own / "branches.json").unlink()

    put(own / "rules.md", "Mine.")
    file = f.root / "setup.json"
    file.write_text(json.dumps({"profile": str(own), "projects": "/p"}))
    for args in (("skill", "artifact"), ("rules",), ("flow",)):
        f.sources("off", *args)
    assert json.loads(file.read_text()) == {"profile": str(own), "projects": "/p", "off": {"skills": ["artifact"], "rules": True, "flow": True}}
    assert not (f.root / "setup/claude/skills/artifact").exists() and read(f, "claude.json")["rules"]["args"] == []
    f.sources("on", "rules")
    assert (f.root / "setup/claude/rules.md").read_text() == "Mine.\n" and not (f.root / "setup/branches.json").exists()
    for args in (("skill", "artifact"), ("flow",)):
        f.sources("on", *args)
    assert json.loads(file.read_text())["off"] == {} and file.stat().st_mode & 0o777 == 0o600
    saved = file.read_text()
    for args in (("off", "skill", "nothing"), ("off", "skill"), ("off", "role", "worker"), ("off", "rules", "x"), ("off",), ("build", "x"), ()):
        f.sources(*args, error=True)
        assert file.read_text() == saved


def read_after(f, name):
    f.sources("build")
    return read(f, name)


def refusals(f):
    """A mistake says what is wrong and leaves the last good setup."""
    content(f)
    own = profile(f)
    skill(own / "skills", "own")
    before = read_after(f, "manifest.json")
    theme, rule = "takes a theme, which is one of dark-2026, light-2026", "takes a pattern and a help text"
    for name, words, why in (
        *(("theme.json", words, theme) for words in ("{}", '{"theme": "dark"}', '{"theme": ["dark-2026"]}', '{"theme": "../x"}', '{"theme": "dark-2026", "more": 1}')),
        *(("branches.json", words, rule) for words in ("{}", '{"pattern": "a", "help": 1}', '{"pattern": "a", "help": " "}', '{"pattern": "a\\nb", "help": "b"}',
                                                       json.dumps({"pattern": "a" * 501, "help": "b"}))),
        *(("options.json", words, "options.json takes") for words in ('{"claude": "--x"}', '{"other": ["--x"]}', '{"claude": [""]}', '{"claude": ["a\\nb"]}')),
        ("roles.json", '{"claude": {"model": "a b"}}', "is not valid"), ("roles.json", "[", "is not JSON"), ("roles.json", '{"grok": 1}', "must hold an object"),
        ("skills/bad/SKILL.md", "no frontmatter", "has no frontmatter"), ("skills/bad/SKILL.md", "---\nname: bad\n", "has no frontmatter"),
        ("skills/bad/SKILL.md", "---\nname: bad\n---\n", "has no description"), ("skills/bad/SKILL.md", '---\ndescription: "One" or "two"\n---\n', "is not valid"),
        ("skills/Bad/SKILL.md", "---\ndescription: x\n---\n", "needs a name"), ("ui/own/SKILL.md", "---\ndescription: x\n---\n", "is in both skills and ui"),
    ):
        path = put(own / name, words)
        said = f.sources("build", error=True)
        assert why in said, (name, words, said)
        shutil.rmtree(path.parent) if name.endswith("SKILL.md") else path.unlink()
    (own / "rules.grok.md").write_bytes(b"\xff")
    assert f.sources("build", error=True).endswith("rules.grok.md is not UTF-8 text\n")
    (own / "rules.grok.md").unlink()
    for link, why in ((own / "skills/lost", "leads to no folder"), (own / "branches.json", rule)):
        link.symlink_to(f.home / "nothing")
        assert why in f.sources("build", error=True)
        link.unlink()
    lost = (f.mod / "rules/flow.md").rename(f.home / "flow")
    assert "flow.md is missing or empty" in f.sources("build", error=True)
    lost.rename(f.mod / "rules/flow.md")
    put(f.root / "setup.json", {"profile": "/missing"})
    assert "does not exist" in f.sources("build", error=True)
    assert read(f, "manifest.json") == before and not list(f.root.glob(".setup.*"))
    shutil.rmtree(f.root / "setup")
    put(f.root / "setup/mine")
    (f.root / "setup.json").unlink()
    assert "not a setup" in f.sources("build", error=True) and (f.root / "setup/mine").exists()


def stopped(f):
    """A build that was stopped between its two renames leaves the last setup in its folder. The next one puts it back, and removes the folder."""
    content(f)
    f.sources("build")
    setup, before = f.root / "setup", read(f, "manifest.json")

    def stop():
        left = f.root / ".setup.34m60wo_"
        left.mkdir()
        setup.rename(left / "old")

    stop()
    put(f.root / "setup.json", {"profile": "/missing"})
    assert "does not exist" in f.sources("build", error=True)
    assert read(f, "manifest.json") == before and not list(f.root.glob(".setup.*"))
    stop()
    (f.root / "setup.json").unlink()
    mine = put(f.root / ".setup.abcdefgh/new/file", "keep")
    f.sources("build")
    assert (setup / "manifest.json").is_file() and mine.read_text() == "keep"


def lock(f):
    """A link in the place of the lock never empties its target."""
    content(f)
    mine = put(f.home / "mine", "keep")
    (f.root / ".setup-lock").symlink_to(mine)
    assert f.sources("build", error=True) == "Workbench could not read or save a file: Too many levels of symbolic links.\n"
    assert mine.read_text() == "keep"


def folder_of_the_user(f):
    """Codex reads the skills and the theme of Workbench with nothing in the user's own folder."""
    flow, own = content(f), f.home / ".codex"
    put(profile(f) / "theme.json", {"theme": "dark-2026"})
    f.add("codex-default", linked=own)
    regular = f.add("codex-work")
    f.sources("build")

    def files():
        return {str(path): path.lstat().st_mtime_ns for path in own.rglob("*")}

    before = files()
    args, _ = f.start("codex-default")
    (words,) = [json.loads(arg.partition("=")[2]) for arg in args if arg.startswith("developer_instructions=")]
    assert words.startswith(f"{flow}\n\nWorkbench skills.") and f"File: `{f.mod}/skills/plan-work/SKILL.md`" in words
    f.start("codex-default", "herd", "task")
    assert files() == before
    # An account of Workbench has the skills as a plugin.
    args, _ = f.start("codex-work")
    assert f"developer_instructions={json.dumps(flow, ensure_ascii=False)}" in args
    assert (regular / "plugins/cache/workbench/workbench/1/skills/plan-work/SKILL.md").is_file() and not (regular / "themes").exists()


if __name__ == "__main__":
    with_install(without_profile, first_start, with_profile, choices, refusals, stopped, lock, folder_of_the_user)
