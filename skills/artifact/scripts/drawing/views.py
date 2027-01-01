"""The drawings of a page. Herdr cannot show HTML, so WebKit draws the page for the width and the look of the pane."""

import hashlib
import json
import os
import re
from pathlib import Path

from saved_sets import store

from .webkit import webkit

# The pane gives its look with each drawing.
LOOK_COLORS = ("background", "foreground", "muted", "border", "raised", "accent", "green", "red", "yellow")
TILE = 1000  # points. A texture of the window has a limit, so a long page is some pictures below each other.
VIEWS = 3  # drawings that a set keeps, for other widths and looks
VIEW = re.compile(r"view-[0-9a-f]{16}\.json")


def look_of(value):
    """The look that the pane gives, or the default one, as variables of the style."""
    value = value if isinstance(value, dict) else {}
    colors = value.get("colors") if isinstance(value.get("colors"), dict) else {}
    look = {f"--{name}": colors[name] for name in LOOK_COLORS if re.fullmatch(r"#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?", str(colors.get(name)))}
    if isinstance(value.get("font"), str) and re.fullmatch(r"[\w .-]{1,80}", value["font"]):
        look["--font"] = f'"{value["font"]}"'

    def number(name, low, high):
        entry = value.get(name)
        return entry if type(entry) in (int, float) and low <= entry <= high else None

    if size := number("size", 5, 60):
        look["--size"] = f"{size}px"
    return {"look": look, "line": number("line", 0.5, 4) or 1, "scale": number("scale", 1, 6) or 2, "solid": value.get("solid") is True}


def used(path):
    """When a drawing was used last, or 0 if another process has just removed it."""
    try:
        return path.stat().st_mtime
    except FileNotFoundError:
        return 0


def draw(folder, width, look):
    """The drawing of a page: its tiles from the top, and the places that a click can open."""
    key = hashlib.sha256(json.dumps([width, look], sort_keys=True).encode()).hexdigest()[:16]
    done = folder / f"view-{key}.json"
    if done.exists():
        view = json.loads(done.read_text(encoding="utf-8"))
        if all((folder / tile["image"]).exists() for tile in view["tiles"]):  # A save can have removed one at that moment.
            os.utime(done)
            return view
    page = (folder / "index.html").read_text(encoding="utf-8")
    # WebKit cannot take a picture of a video in time, so its first frame stands for it.
    page = re.sub(r'<video src="(\d+)\.(mp4|mov)" aria-label="([^"]*)" controls preload="metadata"([^>]*)></video>',
                  r'<img data-video="\1.\2" src="\1-poster.png" alt="\3"\4>', page)
    with store.work_folder(folder.parent) as temporary:
        work = Path(temporary)
        # Next to the media, because the page can only read its own folder.
        for file in folder.iterdir():
            if re.fullmatch(r"\d+(-poster)?\.(png|jpg|webp|gif)", file.name):
                os.link(file, work / file.name)
        (work / "index.html").write_text(page, encoding="utf-8")
        view = webkit("page", work / "index.html", work, f"view-{key}", width, TILE, json.dumps(look))
        for tile in view["tiles"]:
            os.replace(work / tile["image"], folder / tile["image"])
        (work / done.name).write_text(json.dumps(view), encoding="utf-8")
        os.replace(work / done.name, done)
    old = sorted((path for path in folder.iterdir() if VIEW.fullmatch(path.name)), key=used, reverse=True)[VIEWS:]
    for path in old:
        for file in (*folder.glob(f"{path.stem}-*.png"), path):
            file.unlink(missing_ok=True)
    return view
