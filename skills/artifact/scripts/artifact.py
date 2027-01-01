"""Save a document of this session, an artifact, for the Artifacts pane of Herdr.

python3 -ISB artifact.py save FILE.html            check the document and show it beside this session
python3 -ISB artifact.py look FILE.html OUT.png    draw it as the pane does and name what cannot be read. Look at it first

Run it in the checkout that you worked in. Saving the same file name again replaces the artifact, and another
name adds one. A subagent saves for its main session.

An invalid document exits 1 and saves nothing. Where the window cannot show the artifact of this session,
nothing is saved: the output says why, and the exit code is 0.

THE DOCUMENT

Write only the content, as HTML with no <html>, <head> or <body>. Workbench adds its one style, which is the
font, size and colors of the terminal beside it. There is no other style: `style`, <style>, scripts and
unknown classes are errors.

It starts with its one <h1>, the title of at most 80 characters, which the pane shows in its header.

Text      h2 h3 p ul ol li dl dt dd blockquote hr br, and in a line strong em code kbd a mark
          <dl> puts a short name beside each value. A link needs https.
Code      <pre> keeps spaces and lines, for code, output or a drawing with characters such as ├─ and ▶
Table     table thead tbody tr th td, with colspan and rowspan. class="num" aligns numbers to the right.
Groups    <div class="columns"> puts its children beside each other if there is space, such as before and after
Colors    class="quiet", "green", "red" or "yellow" on a text. Say the state in words too.
Media     <img src="FILE" alt="what it shows">     png jpg webp gif, or a diagram as svg
          <video src="FILE" aria-label="what it shows"></video>     mp4 or mov that macOS can play, such as H.264
          <figure> with <figcaption> adds a caption. A path is relative to the HTML file. The files are copied.
          A click on a picture opens it, and a click on a video plays it in the pane, without its sound.
Language  <h1 lang="es"> sets the language of the text, else it is en

A DIAGRAM

An svg file becomes a part of the page, so its text has the font and the colors of the terminal too.
Use <svg viewBox="0 0 W H"> with g path line polyline polygon rect circle ellipse text tspan and title, and
only geometry: no color, font, style or id. One unit is one pixel, and a character of text is about 7 wide and
13 high in `look`. The user can have a larger font, so leave a third more room in each box. Keep W at 400 or
less, else a narrow pane makes its text too small. Put parts below each other in place of a wide row.
  class="box"        a filled box. Other shapes are lines with no fill.
  class="arrow"      an arrow at the end of a line or path
  class="dashed"     a dashed line
  class="middle"     a text with its center at x, y
  class="quiet", "accent", "green", "red" or "yellow"    the color of a line, a box or a text
Example: <svg viewBox="0 0 300 40"><rect class="box" x="1" y="1" width="90" height="36"/><text class="middle"
x="46" y="19">Shop</text><path class="arrow" d="M92 19H198"/></svg>
Save a diagram of another program as png.

THE SAVED SET

~/.local/share/herdr-workbench/herdr-app/data/artifacts/<id>/ has set.json, index.html and the media.
set.json: `schema` 1, `at` in ms,
`session` {tool, profile, id}, `repo`, `checkout`, `branch`, `commit`, `name` of the file, `title`, `text` with
all words, and `videos`, the names of the videos. The pane also keeps its drawings there, as view-*.
"""

import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path += [str(SCRIPTS), str(SCRIPTS.parents[2] / "scripts")]
try:
    from workbench_skills.paths import scripts

    sys.path.append(str(scripts("artifacts")))
    from saved_sets import common, saver, store
    from saved_sets.common import Failure
except ImportError:
    # a copy of the skill for another tool, or the source
    print("Nothing saved: only a Claude Code or Codex session of Herdr Workbench has artifacts.")
    sys.exit()

from drawing.document import build
from drawing.views import draw, look_of
from drawing.webkit import OSASCRIPT, webkit

KIND = "artifacts"
OWN = re.compile(r"set\.json|index\.html|\d{1,2}(-poster)?\.(png|jpg|webp|gif|mp4|mov)|clip-\d{1,2}\.gif|view-[0-9a-f]{16}(-\d+\.png|\.json)")
AGAIN = re.compile(r"(clip|view)-.*")
WIDTH, NARROW = 560, 360  # of a pane beside a terminal, without and with a panel at its right
CLIP_SECONDS = 120
CLIP_MOST = 60  # seconds of a video that the pane plays itself


def saved(name):
    if not common.ID.fullmatch(name):
        raise Failure("This is no ID of an artifact.")
    folder = store.root(KIND) / name
    try:
        return folder, json.loads((folder / "set.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Failure("A newer save replaced this artifact.") from None


def save(source):
    if not OSASCRIPT.exists():
        raise common.NoSession("artifacts need macOS, which draws them.")
    owner, where, folder = saver.identify(saver.terminal()), saver.place(), store.root(KIND)
    with store.work_folder(folder) as work:
        stage = Path(work) / "set"
        stage.mkdir()
        about = build(source, stage)
        target = store.publish(folder, stage, [owner["tool"], owner["profile"], owner["id"], about["name"]], {"session": owner, **where, **about}, OWN, AGAIN)
    print(f"Saved in {target}. The user opens it with Artifacts, the first button in the rail at the right edge of the window.")


def look(source, target):
    if target.suffix != ".png":
        raise Failure("The picture must end in .png.")
    with tempfile.TemporaryDirectory() as work:
        stage = Path(work) / "set"
        stage.mkdir()
        build(source, stage)
        view, narrow = (draw(stage, width, look_of({"solid": True})) for width in (WIDTH, NARROW))
        for n, tile in enumerate(view["tiles"], 1):
            file = target if n == 1 else target.with_name(f"{target.stem}-{n}.png")
            shutil.copyfile(stage / tile["image"], file)
            print(file)
        for problem in view["problems"]:
            print(f"Fix: {problem}")
        for problem in narrow["problems"]:
            if problem not in view["problems"]:
                print(f"Fix: In a narrow pane of {NARROW} px: {problem}")


def video_clip(name, video):
    folder, content = saved(name)
    if video not in content["videos"]:
        raise Failure("The artifact has no such video.")
    clip = folder / f"clip-{Path(video).stem}.gif"
    if not clip.exists():
        with store.work_folder(folder.parent) as work:
            target = Path(work) / clip.name
            made = webkit("clip", folder / video, target, CLIP_MOST, seconds=CLIP_SECONDS)
            if made["frames"]:
                os.replace(target, clip)
    return clip.name if clip.exists() else None


def main(args):
    os.umask(0o077)
    if args in (["--help"], ["-h"]):
        print(__doc__.strip())
    elif len(args) == 2 and args[0] == "save":
        save(Path(args[1]).absolute())
    elif len(args) == 3 and args[0] == "look":
        look(Path(args[1]).absolute(), Path(args[2]).absolute())
    elif len(args) == 4 and args[0] == "draw":  # by the pane: ID WIDTH LOOK
        folder, _ = saved(args[1])
        if not re.fullmatch(r"\d{2,4}", args[2]):
            raise Failure("The width is not valid.")
        print(json.dumps(draw(folder, int(args[2]), look_of(common.parsed(args[3])))))
    elif len(args) == 3 and args[0] == "clip":  # by the pane: ID VIDEO
        print(json.dumps({"clip": video_clip(*args[1:])}))
    else:
        raise Failure("Use `artifact.py save FILE.html` or `artifact.py look FILE.html OUT.png`. `artifact.py --help` describes the document.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except common.NoSession as reason:
        print(f"Nothing saved: {reason}")
    except Failure as failure:
        sys.exit(str(failure))
    except OSError as error:
        sys.exit(f"The artifact could not be saved or drawn: {error.strerror}.")
