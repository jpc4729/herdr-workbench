"""The pictures of a report."""

import os
import re
import shutil
import struct

from saved_sets import common
from saved_sets.common import Failure

PICTURE_BYTES = 50 * 1024 * 1024
FORMATS = ("png", "jpeg", "webp", "gif", "heic", "tiff")
VIEW = 1600  # pixels of the longest side


def copy(source, target, where):
    """Copy a picture, so that each later step reads the file that was checked. Returns its time."""
    try:
        file = common.opened(source, PICTURE_BYTES, "the picture")
    except Failure as failure:
        raise Failure(f"{where}: {failure}") from None
    with file, target.open("xb") as output:
        shutil.copyfileobj(file, output)
        return min(os.fstat(file.fileno()).st_mtime_ns // 1_000_000, common.now())


def sips(*args):
    """What macOS says, or None if it fails. A picture that it did not finish can be there then."""
    return common.program("/usr/bin/sips", *args, failure=None)


def convert(where, picture, n, work, folder):
    """Put the view of a picture in the folder, and its facts in the report."""
    source = work / str(n)
    at = copy(picture["source"], source, where)
    facts = sips("-g", "format", "-g", "pixelWidth", "-g", "pixelHeight", source)
    facts = re.search(r"\n  format: (\w+)\n  pixelWidth: (\d+)\n  pixelHeight: (\d+)\n", facts or "")
    if not facts or facts[1] not in FORMATS:
        raise Failure(f"{where}: the file is not a picture that macOS can read.")
    image = folder / f"{n}.png"
    # -Z would also enlarge a small picture.
    size = ("-Z", VIEW) if max(int(facts[2]), int(facts[3])) > VIEW else ()
    if sips("-s", "format", "png", *size, source, "--out", image) is None or not image.exists():
        raise Failure(f"{where}: macOS could not convert the picture.")
    with image.open("rb") as file:
        width, height = struct.unpack(">16x2I", file.read(24))
    os.utime(image, ns=(at * 1_000_000, at * 1_000_000))  # A later save can use this file again.
    picture.update(image=image.name, width=width, height=height, at=at)
