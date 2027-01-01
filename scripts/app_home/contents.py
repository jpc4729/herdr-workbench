"""Each file of the layout and its mods, and its place in an app home.

A mod is its whole folder and the files of shared/ that it imports, because Herdr loads a mod only from its own folder.
Sources also has all that a session loads. Nothing here names a single icon or script: a file in a mod folder is part
of the mod.
"""

import json
import os
import re
import shutil
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
APP = REPO / "herdr-app"
SHARED = APP / "shared"
SOURCES = "mods/workbench-sources"
# What a session loads. Its folders have the same places in this checkout, so a skill finds the scripts in both.
FOR_SESSIONS = {"skills": "skills", "roles": "roles", "rules": "rules", "themes": "themes",
                "scripts/workbench_skills": "scripts/workbench_skills", "herdr-core/templates": "templates"}
ONLY_HERE = "run-herdr-app"  # This skill tries the mods of a checkout.
IMPORT = re.compile(r"""["'](\.\.?/[^"'\s]+\.js)["']""")
FIRST_START = 'const PROJECTS = "";'


def contents():
    """Pairs of a file here and its place in the app home."""
    yield APP / "layouts/workbench.json", "layouts/workbench.json"
    for path in files(APP / "themes"):
        yield path, f"themes/{path.name}"
    for manifest in sorted(APP.glob("mods/*/mod.json")):
        mod = manifest.parent
        for path in (*files(mod), *shared_by(mod)):
            base = mod if path.is_relative_to(mod) else APP
            yield path, f"mods/workbench-{mod.name}/{path.relative_to(base)}"
    for folder, place in FOR_SESSIONS.items():
        for path in files(REPO / folder):
            name = path.relative_to(REPO / folder)
            if name.parts[0] != ONLY_HERE:
                yield path, f"{SOURCES}/{place}/{name}"
    yield REPO / "bin/scratch", f"{SOURCES}/bin/scratch"
    yield REPO / "LICENSE", f"{SOURCES}/LICENSE"


def files(folder):
    """All files of a folder, without what Finder and Python leave there."""
    for path in sorted(own(folder).iterdir()):
        if path.name.startswith(".") or path.name == "__pycache__":
            continue
        if path.is_dir():
            yield from files(path)
        else:
            yield path


def shared_by(mod):
    """The files of shared/ that a mod imports, also through another one, with their license."""
    found = set()
    pending = [path for path in files(mod) if path.suffix == ".js"]
    for path in pending:  # It grows with each file that this finds.
        for name in IMPORT.findall(own(path).read_text(encoding="utf-8")):
            used = Path(os.path.normpath(path.parent / name))
            if used.is_relative_to(SHARED) and used not in found:
                found.add(used)
                pending.append(used)
    return sorted(found | {SHARED / "LICENSE"}) if found else []


def own(path):
    """A file of this checkout. A link on the way could bring one of the user into a package for other people."""
    if path.resolve(strict=True) != path:
        raise ValueError(f"Unexpected link: {path}")
    return path


def write(folder, projects):
    """Write all of it in an empty folder. `projects` is the user's own folder of checkouts, or ""."""
    for source, place in contents():
        own(source)
        target = folder / place
        target.parent.mkdir(parents=True, exist_ok=True)
        if source.suffix == ".js" and place.startswith("mods/"):
            target.write_text(rewritten(source.read_text(encoding="utf-8"), projects), encoding="utf-8")
        else:
            shutil.copyfile(source, target)
            if source.stat().st_mode & 0o100:
                target.chmod(0o700)


def rewritten(text, projects):
    """The imports of a mod stay inside it, and it reads the checkouts of the user's own folder."""
    return (text.replace("../../shared/", "./shared/")
            .replace(FIRST_START, f"const PROJECTS = {json.dumps(projects, ensure_ascii=False)};"))
