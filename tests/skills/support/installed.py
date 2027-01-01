"""The parts of an installed Workbench that the skills use, in the app home of a test."""

import shutil
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]


def install(app, *skills, mods=("accounts",)):
    """Put the skills and the scripts of the mods where pack-layout puts them. Give the folder of Sources."""
    sources = app / "mods/workbench-sources"
    for name in ("scripts/workbench_skills", *(f"skills/{skill}" for skill in skills)):
        copy(REPO / name, sources / name)
    for mod in mods:
        copy(REPO / f"herdr-app/mods/{mod}/scripts", app / f"mods/workbench-{mod}/scripts")
    return sources


def copy(source, target):
    shutil.copytree(source, target, ignore=shutil.ignore_patterns("__pycache__"), dirs_exist_ok=True)
