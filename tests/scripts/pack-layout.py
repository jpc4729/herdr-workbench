"""Copy one packed folder to an empty home. Only Herdr, Python and a fake tool can start there."""

import json
import shlex
import shutil
import subprocess
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PYTHON = "/usr/bin/python3"
ACCOUNT = "claude-default"


def trial(folder):
    packed = folder / "layout"
    home = folder / "test home's files"
    app = home / ".config/herdr-app"
    config = home / ".config"
    root = home / ".local/share/herdr-workbench"
    tools = home / ".local/bin"
    tools.mkdir(parents=True)
    shutil.copy(REPO / "tests/scripts/support/claude", tools)
    env = {"HOME": str(home), "PATH": f"{tools}:/usr/bin:/bin"}

    def run(*args):
        result = subprocess.run(args, env=env, cwd=home, capture_output=True, text=True, timeout=120)
        assert result.returncode == 0, (args[0], result.stderr)
        return result.stdout

    run(REPO / "scripts/pack-layout", packed)
    assert {path.name for path in packed.iterdir()} == {"layouts", "mods", "themes"}
    assert not any(path.is_symlink() or path.name == "__pycache__" for path in packed.rglob("*"))
    shutil.copytree(packed, app)
    assert (app / "layouts/workbench.json").read_bytes() == (REPO / "herdr-app/layouts/workbench.json").read_bytes()
    mods = app / "mods"
    assert {p.name for p in mods.iterdir()} == {f"workbench-{p.parent.name}" for p in (REPO / "herdr-app/mods").glob("*/mod.json")}
    scripts = mods / "workbench-accounts/scripts"
    sources = mods / "workbench-sources"
    templates = config / "herdr-core/templates"
    templates.mkdir(parents=True)
    mine = templates / "grok-worker.md"
    mine.write_text("My own template")
    other = templates / "agy-worker.md"
    other.symlink_to(mine)

    def program(path, *args):
        return run(PYTHON, "-ISB", path, *args)

    def session(*args):
        return program(scripts / "session.py", *args)

    # Before the first account, each panel has an empty list and no error, and nothing makes a folder.
    assert json.loads(program(mods / "workbench-connections/scripts/connections.py", "list", home))["accounts"] == []
    sharpen = mods / "workbench-sharpen/scripts/sharpen.py"
    assert json.loads(program(sharpen, "list")) == {"entries": []} and json.loads(program(sharpen, "models")) == {"groups": []}
    assert program(scripts / "accounts.py", "list") == "[]\n" and not root.exists()
    # Rules & skills offers a build, also if only a plan is there.
    (root / "state/plans").mkdir(mode=0o700, parents=True)
    program(sources / "scripts/sources.py", "build")
    assert json.loads(program(sources / "scripts/sources.py", "list", "claude", home))["state"] == "new"
    shutil.rmtree(root)
    for path in {*templates.iterdir()} - {mine, other}:
        path.unlink()
    assert "Connected" in program(scripts / "accounts.py", "connect", "claude")
    # As the rule in JavaScript, which tests/herdr-app/shared/paths.mjs tests: a slash at the end of the app home changes nothing.
    assert ACCOUNT in program(f"{app}//mods/workbench-accounts/scripts/accounts.py", "list")
    session("check-start", ACCOUNT)
    assert not (root / "setup").exists() and not (root / ".setup-lock").exists()
    start = json.loads(session("start", ACCOUNT))
    assert start["flow"] and not start["resume"]
    assert not (root / "bin").exists() and not (root / "herdr-app/mods").exists()
    assert (root / "setup/claude/themes").samefile(sources / "themes/claude")
    assert (root / "setup/claude/rules.md").read_text().strip() == (sources / "rules/flow.md").read_text().strip()
    assert mine.read_text() == "My own template" and other.is_symlink()
    missing = templates / "claude-reviewer.md"
    missing.unlink()
    session("start", ACCOUNT)
    assert missing.is_file() and mine.read_text() == "My own template" and other.is_symlink()
    # An update of Workbench brings new templates, and leaves one that the user changed.
    edited, source = templates / "codex-worker.md", sources / "templates"
    edited.write_text(my_edit := edited.read_text() + "My rule.\n")
    for name in ("codex-worker.md", "codex-reviewer.md"):
        with (source / name).open("a") as file:
            file.write("New rule.\n")
    session("start", ACCOUNT)
    assert edited.read_text() == my_edit and (templates / "codex-reviewer.md").read_text().endswith("New rule.\n")
    # A start that stopped after its new template does not stop later ones. A broken link stays.
    notes, name = root / "state/workbench/templates/written.json", str(templates / "codex-reviewer.md")
    written = json.loads(notes.read_text())
    notes.write_text(json.dumps({**written, name: ["old", *written[name]]}))
    other.unlink()
    other.symlink_to(home / "missing")
    with (source / "codex-reviewer.md").open("a") as file:
        file.write("Newest rule.\n")
    session("start", ACCOUNT)
    assert edited.read_text() == my_edit and (templates / "codex-reviewer.md").read_text().endswith("Newest rule.\n")
    assert json.loads(notes.read_text())[name] != written[name] and other.is_symlink()
    other.unlink()
    session("start", ACCOUNT)
    assert f"`{root}/setup/agy/.agents/agents/reviewer.md`" in (templates / "agy-reviewer.md").read_text()
    assert {p.name for p in templates.iterdir()} == {p.name for p in (REPO / "herdr-core/templates").iterdir()}
    assert (sources / "bin/scratch").stat().st_mode & 0o100
    listing = json.loads(program(sources / "scripts/sources.py", "list", "claude", home))
    assert listing["state"] == "new" and not listing["stale"]
    items = next(group["items"] for group in listing["groups"] if group["id"] == "workbench")
    assert {"worker", "reviewer", "workbench", "flow.md"} <= {item["name"] for item in items if item["on"]}
    assert all(Path(item["source"]).is_relative_to(sources) for item in items)

    def search(op, **args):
        return json.loads(program(scripts / "search.py", json.dumps({"op": op, **args})))

    assert not search("refresh")["warnings"]
    row, = search("query", q="window")["rows"]
    assert row["profile"] == ACCOUNT and row["id"] == start["id"]
    resumed = json.loads(session("resume", ACCOUNT, start["id"]))
    assert resumed["resume"] and resumed["id"] == start["id"]
    live = {"tool": "claude", "pid": resumed["pid"], "cwd": str(home)}
    checks = json.loads(program(scripts / "work.py", json.dumps({"live": live})))
    assert checks["status"] == "ok" and checks["steps"][0]["names"] == "echo ready"

    # Keep the tool as an ancestor of the skills. The real Checks reader verifies this.
    env["FAKE_CLAUDE_TRIAL"] = str(REPO / "tests/scripts/support/packed-skills.py")
    assert session("resume", ACCOUNT, start["id"]).strip() == "Skills passed."
    del env["FAKE_CLAUDE_TRIAL"]

    herd = root / "setup/claude/skills/workbench/scripts/herd.py"
    env["WORKBENCH_MAIN_CONFIG"] = str(config)
    for role in ("worker", "reviewer"):
        template = templates / f"claude-{role}.md"
        argv = shlex.split(next(line[9:] for line in template.read_text().splitlines() if line.startswith("command: ")))
        assert argv[:5] == [PYTHON, "-ISB", str(scripts / "session.py"), "herd", ACCOUNT]
        assert run(*argv).strip() == role
        # The skill sees the same command through a plugin link. This starts no terminal or real agent.
        code = """
import runpy, sys
from pathlib import Path
runpy.run_path(sys.argv[1])
from herding.accounts import account_script
from herding.templates import read_template
flags, body = read_template("claude-" + sys.argv[2], "claude-default")
assert "# Workbench" in body and account_script("session.py") == sys.argv[3:6] and flags == sys.argv[8:]
role = (Path(sys.argv[1]).resolve().parents[3] / "roles" / (sys.argv[2] + ".md")).read_text()
assert role.partition("\\n---\\n")[2].strip() in read_template("codex-" + sys.argv[2], "codex-default")[1]
"""
        run(PYTHON, "-ISB", "-c", code, herd, role, *argv)

    # A different Core gets templates in its own config folder. Never write through a link.
    private = home / "separate config"
    env["XDG_CONFIG_HOME"] = str(private)
    custom = private / "herdr-core/templates"
    custom.parent.mkdir(parents=True)
    target = home / "my templates"
    target.mkdir()
    custom.symlink_to(target)
    failed = subprocess.run([PYTHON, "-ISB", scripts / "session.py", "start", ACCOUNT], env=env, cwd=home,
                            capture_output=True, text=True, timeout=30)
    assert failed.returncode and "link" in failed.stderr and not list(target.iterdir())
    custom.unlink()
    session("start", ACCOUNT)
    assert (custom / "claude-worker.md").read_bytes() == (templates / "claude-worker.md").read_bytes()

    # A mod never opens a history for writing in an account that uses the user's own folder.
    linked = root / "accounts/claude-own"
    linked.mkdir(mode=0o700)
    (linked / ".ready").touch(mode=0o600)
    (linked / ".linked").write_text(str(home))
    history = home / "history.jsonl"
    saved = json.dumps({"display": "<hc>t3 fix-1fcb54 exited (exit 0). Read: hc read t3</hc>"}) + "\n"
    history.write_text(saved)
    program(herd, "clean-history")
    assert history.read_text() == saved


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        trial(Path(tmp).resolve())
