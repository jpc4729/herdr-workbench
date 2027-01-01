"""Watch the inputs of a setup. A start checks their file versions and a build reads the text."""

import os
from pathlib import Path

from workbench.records import read_json
from workbench.root import ROOT

from .files import CONFIG, SETUP, SOURCES, TEMPLATES


def current():
    saved = read_json(SETUP / "inputs.json")
    if not isinstance(saved, dict) or saved.get("sources") != str(SOURCES) or saved.get("config") != str(CONFIG):
        return False
    if saved.get("choices") != read_json(ROOT / "setup.json", {}):
        return False
    files = saved.get("files")
    templates = saved.get("templates")
    return (isinstance(files, dict) and bool(files) and all(version(path) == old for path, old in files.items())
            and isinstance(templates, list) and all(isinstance(name, str) and os.path.lexists(TEMPLATES / name) for name in templates))


def version(path):
    try:
        stat = os.stat(path)
    except FileNotFoundError:
        return None
    return [stat.st_ino, stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size]


def inputs(choices, own, listing, skills):
    # A new file changes its folder. Watch skill folders too, for a new SKILL.md or a new link.
    paths = [SOURCES / "rules/flow.md", *SOURCES.glob("roles/*.md"), *Path(__file__).parent.glob("*.py")]
    folders = [SOURCES / "skills"]
    if own:
        paths.extend([own, *(own / name for name in listing)])
        folders.extend([own / "skills", own / "ui"])
    for folder in folders:
        paths.append(folder)
        if folder.is_dir():
            paths.extend(folder.iterdir())
    paths.extend(skill["folder"] / "SKILL.md" for skill in skills.values())
    templates = list((SOURCES / "templates").glob("*.md"))
    paths.extend([SOURCES / "templates", *templates])
    return {"sources": str(SOURCES), "config": str(CONFIG), "choices": choices,
            "files": {str(path): version(path) for path in paths}, "templates": [path.name for path in templates]}
