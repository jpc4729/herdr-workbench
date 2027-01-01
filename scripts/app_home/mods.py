"""A mod folder that an update can replace, because nobody edited it since it was packed."""

import hashlib
import os

PROOF = ".packed"  # the hash of the other files, so a folder that was copied by hand has it too
# What Herdr writes for editors: its types beside each module that it loads, and the settings only in the folder of the mod.
TYPES = {"gpui-kit.d.ts", "herdr.d.ts"}
SETTINGS = "jsconfig.json"


def seal(mod):
    (mod / PROOF).write_text(digest(mod) + "\n", encoding="ascii")


def is_edited(mod):
    try:
        return (mod / PROOF).read_text(encoding="ascii").strip() != digest(mod)
    except (OSError, ValueError):
        return True  # Workbench did not pack it.


def digest(mod):
    """The hash of the name, the use as a program and the bytes of each file. A link belongs to the user."""
    found = hashlib.sha256()
    for folder, names, files in os.walk(mod, onerror=refuse):
        names.sort()
        for name in sorted((*files, *(name for name in names if os.path.islink(os.path.join(folder, name))))):
            path = os.path.join(folder, name)
            place = os.path.relpath(path, mod)
            if os.path.islink(path):
                raise ValueError(f"Unexpected link: {path}")
            if name in TYPES or place in (SETTINGS, PROOF) or name == ".DS_Store":
                continue
            with open(path, "rb") as file:
                found.update(f"{place}\0{os.stat(path).st_mode & 0o100}\0{os.fstat(file.fileno()).st_size}\0".encode())
                found.update(file.read())
    return found.hexdigest()


def refuse(error):
    raise error
