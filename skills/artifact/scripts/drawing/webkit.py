"""WebKit of macOS, which draws a page and reads a video."""

import json
from pathlib import Path

from saved_sets import common
from saved_sets.common import Failure

OSASCRIPT = Path("/usr/bin/osascript")
DRAW_SECONDS = 30


def webkit(*args, seconds=DRAW_SECONDS):
    done = common.program(OSASCRIPT, "-l", "JavaScript", Path(__file__).with_name("snapshot.js"), *args, seconds=seconds)
    if not done.strip():
        raise Failure("macOS could not draw the page. This needs a Mac, and a sandbox can stop it.")
    return json.loads(done)
