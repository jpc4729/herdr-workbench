"""Give Herdr Core a command for each worker and reviewer. A template that the user has or changed stays."""

import hashlib
import json
import os
import shlex

from workbench.records import CONTROL, read_json, save
from workbench.root import SCRIPTS, state_folder

from .files import CONFIG, SETUP, SOURCES, TEMPLATES


def install():
    if not CONFIG.is_absolute() or CONFIG.resolve() != CONFIG or CONTROL.search(str(CONFIG)):
        raise ValueError("Herdr Core needs an absolute config folder without links")
    for folder in (CONFIG, TEMPLATES.parent, TEMPLATES):
        if folder.is_symlink():
            raise ValueError(f"Cannot put templates in a link at {folder}")
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    notes = state_folder("templates") / "written.json"
    written = read_json(notes, {})
    new = {TEMPLATES / source.name: rendered(source) for source in (SOURCES / "templates").glob("*.md")}
    new = {path: data for path, data in new.items() if not os.path.lexists(path) or is_ours(path, written) and path.read_bytes() != data}
    if not new:
        return
    # First note both versions, because a start can stop between two files.
    both = {str(path): [*written.get(str(path), []), digest(data)] for path, data in new.items()}
    save(notes, json.dumps({**written, **both}))
    for path, data in new.items():
        save(path, data)
    save(notes, json.dumps({**written, **{path: digests[-1:] for path, digests in both.items()}}))


def rendered(source):
    """The program and the setup have other places in each install."""
    command = shlex.join(["/usr/bin/python3", "-ISB", str(SCRIPTS / "session.py")])
    text = source.read_text(encoding="utf-8").replace("command: session.py ", f"command: {command} ", 1)
    return text.replace("<setup>", str(SETUP)).encode()


def is_ours(path, written):
    """If the file is still as Workbench wrote it."""
    return not path.is_symlink() and path.is_file() and digest(path.read_bytes()) in written.get(str(path), [])


def digest(data):
    return hashlib.sha256(data).hexdigest()
