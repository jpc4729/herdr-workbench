"""Write the files and links of a setup."""

import json
import os
from pathlib import Path

from workbench.root import APP, ROOT

SETUP = ROOT / "setup"
SOURCES = Path(__file__).parents[2]
CONFIG = Path(os.environ.get("XDG_CONFIG_HOME") or APP.parent)
TEMPLATES = CONFIG / "herdr-core/templates"


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    path.write_text(value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def link_skills(folder, skills):
    folder.mkdir(parents=True, mode=0o700)
    for name, skill in skills.items():
        (folder / name).symlink_to(skill["folder"])


def copy_skills(folder, skills):
    """Antigravity skips a skill if the folder or its SKILL.md is a link that leaves
    the open folders. The other files stay links, so a script still finds its install."""
    folder.mkdir(parents=True, mode=0o700)
    for name, skill in skills.items():
        (folder / name).mkdir(mode=0o700)
        for path in skill["folder"].iterdir():
            if path.name == "SKILL.md":
                (folder / name / path.name).write_bytes(path.read_bytes())
            else:
                (folder / name / path.name).symlink_to(path)
