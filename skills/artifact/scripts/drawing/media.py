"""The pictures, videos and diagrams of a document."""

import html
import shutil
from pathlib import Path

from saved_sets import common
from saved_sets.common import Failure

from .diagram import SVG_BYTES, diagram
from .webkit import webkit

MEDIA = 40  # files
PICTURE_BYTES, VIDEO_BYTES = 25 * 1024 * 1024, 150 * 1024 * 1024
PICTURES = {"png": (b"\x89PNG\r\n\x1a\n",), "jpg": (b"\xff\xd8\xff",), "gif": (b"GIF87a", b"GIF89a"), "webp": (b"RIFF",)}
VIDEOS = ("mp4", "mov")
WHAT = "the media file"


class Media:
    """Copies the files of a document into its set."""

    def __init__(self, stage):
        self.stage, self.count, self.videos, self.known = stage, 0, [], {}

    def add(self, tag, path, label, kind):
        style = f' class="{html.escape(kind)}"' if kind else ""
        if tag == "img" and path.suffix.lower() == ".svg":
            with common.opened(path, SVG_BYTES, WHAT) as file:
                return diagram(file.read(), label)
        name = self.known.get((tag, path)) or self.copy(tag, path)
        self.known[tag, path] = name
        if tag == "img":
            return f'<img src="{name}" alt="{html.escape(label)}"{style}>'
        return f'<video src="{name}" aria-label="{html.escape(label)}" controls preload="metadata"{style}></video>'

    def copy(self, tag, path):
        self.count += 1
        if self.count > MEDIA:
            raise Failure(f"a document can have at most {MEDIA} media files.")
        with common.opened(path, PICTURE_BYTES if tag == "img" else VIDEO_BYTES, WHAT) as file:
            head = file.read(16)
            if tag == "img":
                kind = next((kind for kind, starts in PICTURES.items() if head.startswith(starts)), None)
                if kind == "webp" and head[8:12] != b"WEBP":
                    kind = None
            else:
                kind = path.suffix.lower()[1:] if head[4:8] in (b"ftyp", b"moov", b"wide", b"mdat", b"free") else None
                kind = kind if kind in VIDEOS else None
            if not kind:
                raise Failure("a picture must be png, jpg, webp, gif or svg." if tag == "img" else "a video must be mp4 or mov.")
            name = f"{self.count}.{kind}"
            file.seek(0)
            with (self.stage / name).open("xb") as output:
                shutil.copyfileobj(file, output)
        if tag == "video":
            self.poster(name)
            self.videos.append(name)
        return name

    def poster(self, name):
        """The first frame. The drawing needs it, so a video that macOS cannot play fails here."""
        try:
            made = webkit("poster", self.stage / name, self.stage / f"{Path(name).stem}-poster.png")["saved"]
        except Failure:
            made = False
        if not made:
            raise Failure("macOS cannot read this video, or a sandbox stops it. Save the video as mp4 with H.264.")
