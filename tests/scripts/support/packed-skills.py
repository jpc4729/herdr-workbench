"""Run the packed skills with an actual session record and a fake Herdr terminal and Git checkout."""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path


def trial(folder, session):
    home = Path.home()
    root = home / ".local/share/herdr-workbench"
    data = root / "herdr-app/data"
    mods = home / ".config/herdr-app/mods"
    skills = root / "setup/claude/skills"
    env = {"HOME": str(home), "PATH": f"{folder}:/usr/bin:/bin", "HC_TERMINAL_ID": "t7", "HC_TERMINAL_SOCKET": str(folder / "socket"),
           "HC_SOCKET": str(folder / "wrong")}

    def tool(name, text):
        file = folder / name
        file.write_text("#!/bin/sh\n" + text)
        file.chmod(0o700)

    pane = {"address": "t7", "foreground": {"name": "claude", "pid": os.getpid(), "cwd": os.getcwd()}}
    (folder / "terminal").write_text(json.dumps(pane))
    tool("hc", """test "$HC_SOCKET" = "${0%/*}/socket" || exit 1
test "$*" = 'get t7 --json' || exit 1
cat "${0%/*}/terminal"
""")
    tool("git", """test "$*" = 'rev-parse --path-format=absolute --git-common-dir' || exit 1
printf '%s/.git\\n' "$PWD"
""")

    def call(*args, text=""):
        done = subprocess.run(["/usr/bin/python3", "-ISB", *args], input=text, env=env, capture_output=True, text=True, timeout=30)
        assert not done.returncode, (args[0], done.stderr)
        return done.stdout

    report = {"rate": 7, "verdict": "Ready.", "missing": [], "groups": [
        {"name": "Session", "checks": [{"text": "It prints ready", "command": "echo ready"}]}]}
    path = folder / "checks.json"
    path.write_text(json.dumps(report))
    checks = skills / "report-checks/scripts/checks.py"
    assert "Saved in" in call(checks, "save", path)
    assert json.loads(call(checks, "show")) == report
    saved = json.loads(next((data / "checks").glob("*/set.json")).read_text())
    assert saved["session"]["id"] == session and saved["groups"][0]["checks"][0]["command"]["exit"] == 0

    if sys.platform == "darwin":  # macOS draws the artifacts
        note = folder / "example.html"
        note.write_text("<h1>Example</h1><p>Ready.</p>")
        assert "Saved in" in call(skills / "artifact/scripts/artifact.py", "save", note)
        artifact = json.loads(next((data / "artifacts").glob("*/set.json")).read_text())
        assert artifact["title"] == "Example" and artifact["session"]["id"] == session

    plan = skills / "plan-work/scripts/plan.py"
    body = "## Request\nTry a plan.\n\n## Done when\n- It works.\n\n## Parts\n- [ ] P1: Try it\n  Files: a.py\n  After: none\n  Check: Try.\n"
    call(plan, "new", "my-plan", text=body)
    assert "Try a plan." in call(plan, "show", "my-plan") and list((root / "state/plans").glob("*/*/my-plan.md"))
    recipe = skills / "verify-recipe/scripts/recipe.py"
    call(recipe, "save", text="Check the result.")
    assert call(recipe, "show").strip() == "Check the result." and list((data / "verify-recipes").glob("*.md"))
    assert session in call(skills / "sharpen-prompt/scripts/session.py", "find", "window")
    call("-c", """
import sys
sys.path.extend(sys.argv[1:])
from sharpening.rules import rules
assert "# Use the session" in rules("example")
""", mods / "workbench-sharpen/scripts", mods / "workbench-accounts/scripts")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        trial(Path(tmp).resolve(), sys.argv[1])
    print("Skills passed.")
