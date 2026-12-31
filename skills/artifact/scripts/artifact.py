"""Save a document of this session, an artifact, for the Artifacts pane of Herdr.

python3 -I artifact.py save FILE.html            check the document and show it beside this session
python3 -I artifact.py look FILE.html OUT.png    draw it as the pane does and name what cannot be read. Look at it first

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

<app home>/data/artifacts/<id>/ has set.json, index.html and the media. set.json: `schema` 1, `at` in ms,
`session` {tool, profile, id}, `repo`, `checkout`, `branch`, `commit`, `name` of the file, `title`, `text` with
all words, and `videos`, the names of the videos. The pane also keeps its drawings there, as view-*.
"""

import hashlib
import html
import importlib.util
import json
import os
import re
import shutil
import sys
import tempfile
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
OSASCRIPT = Path("/usr/bin/osascript")
SHARED = HERE.parents[2] / "bin/workbench-sets.py"
if not SHARED.exists():
    print("Nothing saved: only a Claude Code or Codex session of Herdr Workbench has artifacts.")  # a copy of the skill for another tool
    sys.exit()
_spec = importlib.util.spec_from_file_location("sets", SHARED)
sets = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sets)
Failure = sets.Failure

KIND = "artifacts"
OWN = re.compile(r"set\.json|index\.html|\d{1,2}(-poster)?\.(png|jpg|webp|gif|mp4|mov)|clip-\d{1,2}\.gif|view-[0-9a-f]{16}(-\d+\.png|\.json)")
AGAIN = re.compile(r"(clip|view)-.*")
DOCUMENT_BYTES, SVG_BYTES, TITLE, MEDIA = 512 * 1024, 256 * 1024, 80, 40
PICTURE_BYTES, VIDEO_BYTES = 25 * 1024 * 1024, 150 * 1024 * 1024
POLICY = "default-src 'none'; img-src 'self' file:; media-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"

COLORS = {"quiet", "green", "red", "yellow"}
LINE = {"strong", "em", "b", "i", "code", "kbd", "a", "mark", "span", "br"}
BLOCK = {"h1", "h2", "h3", "p", "ul", "ol", "li", "dl", "dt", "dd", "blockquote", "hr", "pre", "table", "thead", "tbody",
         "tr", "th", "td", "div", "figure", "figcaption", "img", "video"}
VOID = {"br", "hr", "img"}
CLASSES = {"div": {"columns"}, "th": {"num"}, "td": {"num"}}
ATTRIBUTES = {"a": {"href"}, "img": {"src", "alt"}, "video": {"src", "aria-label"}, "th": {"colspan", "rowspan"}, "td": {"colspan", "rowspan"},
              "ol": {"start"}, "h1": {"lang"}}
PICTURES = {"png": (b"\x89PNG\r\n\x1a\n",), "jpg": (b"\xff\xd8\xff",), "gif": (b"GIF87a", b"GIF89a"), "webp": (b"RIFF",)}
VIDEOS = ("mp4", "mov")
WHAT = "the media file"

GEOMETRY = {"x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "dx", "dy", "width", "height", "points", "d", "transform", "class"}
SHAPES = {"g", "path", "line", "polyline", "polygon", "rect", "circle", "ellipse", "text", "tspan", "title"}
SVG_CLASSES = {"box", "arrow", "dashed", "middle", "accent", *COLORS}
SVG = "{http://www.w3.org/2000/svg}"
NUMBERS = re.compile(r"[-+0-9.,eE\s]+")
DRAWN = re.compile(r"[-+0-9.,\sA-Za-z()]*")

# The pane gives its look with each drawing.
LOOK_COLORS = ("background", "foreground", "muted", "border", "raised", "accent", "green", "red", "yellow")
TILE = 1000  # points. A texture of the window has a limit, so a long page is some pictures below each other.
VIEWS = 3  # drawings that a set keeps, for other widths and looks
VIEW = re.compile(r"view-[0-9a-f]{16}\.json")
WIDTH, NARROW = 560, 360  # of a pane beside a terminal, without and with a panel at its right
DRAW_SECONDS, CLIP_SECONDS = 30, 120
CLIP_MOST = 60  # seconds of a video that the pane plays itself


def short(name):
    """A name for a message, without what could be private text."""
    return name if re.fullmatch(r"[A-Za-z][\w:-]{0,30}", name) else "?"


class Document(HTMLParser):
    """Checks the HTML of the agent and writes it again, with only what the style knows."""

    def __init__(self, folder, add):
        super().__init__(convert_charrefs=True)
        self.folder, self.add = folder, add
        self.out, self.words, self.stack = [], [], []
        self.title, self.language, self.titles = "", "en", 0

    def fail(self, why):
        raise Failure(f"Line {self.getpos()[0]}: {why}")

    def handle_starttag(self, tag, attrs):
        if tag not in LINE | BLOCK:
            self.fail("write only the content, with no <html>, <head> or <body>." if tag in ("html", "head", "body", "title", "meta")
                      else f"<{short(tag)}> is not in the style. `--help` has the list.")
        if tag == "h1":
            self.titles += 1
            if self.titles > 1 or self.stack or "".join(self.words).strip():
                self.fail("the document starts with its one <h1>.")
        elif not self.titles:
            self.fail("the document starts with its one <h1>.")
        given = {}
        for name, value in attrs:
            if name in given or name != "class" and name not in ATTRIBUTES.get(tag, ()):
                self.fail(f"`{short(name)}` is not possible on <{tag}>.")
            given[name] = value or ""
        for name in given.get("class", "").split():
            if name not in COLORS | CLASSES.get(tag, set()):
                self.fail(f"class `{short(name)}` is not possible on <{tag}>.")
        if tag in ("img", "video"):
            return self.media(tag, given)
        self.check(tag, given)
        if tag in ("p", "li", "tr", "h2", "h3", "dt", "dd", "br", "pre", "td", "th", "figcaption"):
            self.words.append("\n" if tag != "td" and tag != "th" else " ")
        self.out.append(self.tag(tag, given))
        if tag not in VOID:
            self.stack.append(tag)
        return None

    def check(self, tag, given):
        if tag == "a" and not re.fullmatch(r"https://[^\s\"'<>]{1,2000}", given.get("href", "")):
            self.fail("a link needs an https address in `href`.")
        for name in ("colspan", "rowspan", "start"):
            if name in given and not re.fullmatch(r"\d{1,3}", given[name]):
                self.fail(f"`{name}` must be a number.")
        if "lang" in given:
            if not re.fullmatch(r"[a-z]{2,3}(-[A-Za-z0-9]{2,8})*", given["lang"]):
                self.fail("`lang` must be a code such as es or pt-BR.")
            self.language = given.pop("lang")

    @staticmethod
    def tag(name, given):
        return f"<{name}{''.join(f' {key}={chr(34)}{html.escape(value)}{chr(34)}' for key, value in given.items())}>"

    def media(self, tag, given):
        label = "alt" if tag == "img" else "aria-label"
        if not given.get(label, "").strip():
            self.fail(f"<{tag}> needs `{label}`, which says what it shows.")
        source = given.get("src", "")
        if not source or re.match(r"[a-z][a-z0-9+.-]*:", source, re.IGNORECASE):
            self.fail(f"`src` of <{tag}> must be a file on this computer.")
        path = Path(os.path.abspath(self.folder / os.path.expanduser(source)))
        self.words.append(f"\n[{given[label].strip()}]\n")
        try:
            self.out.append(self.add(tag, path, given[label].strip(), given.get("class", "")))
        except Failure as failure:
            self.fail(str(failure))
        if tag == "video":
            self.stack.append("video")

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.stack or self.stack[-1] != tag:
            self.fail(f"</{short(tag)}> closes nothing." if tag not in self.stack else f"close <{self.stack[-1]}> before </{tag}>.")
        self.stack.pop()
        if tag != "video":
            self.out.append(f"</{tag}>")
        if tag == "h1":
            self.title = " ".join("".join(self.words).split())
            if not 0 < len(self.title) <= TITLE:
                self.fail(f"the title must have 1 to {TITLE} characters.")

    def handle_data(self, data):
        if not data.strip():
            self.out.append(data)
            self.words.append(" ")
            return
        if not self.titles:
            self.fail("the document starts with its one <h1>.")
        if "video" in self.stack:
            self.fail("<video> has no text. Use `aria-label`.")
        self.out.append(html.escape(data, quote=False))
        self.words.append(data)

    def handle_decl(self, decl):
        self.fail("write only the content, with no <!doctype>.")

    def unknown_decl(self, data):
        self.fail("CDATA is not possible.")

    def handle_pi(self, data):
        self.fail("a processing instruction is not possible.")

    def finish(self):
        self.close()
        if self.stack:
            self.fail(f"<{self.stack[-1]}> has no end.")
        if not self.titles:
            raise Failure("The document starts with its one <h1>.")
        return "".join(self.out).strip()

    def plain(self):
        lines = (" ".join(line.split()) for line in "".join(self.words).splitlines())
        return "\n".join(line for line in lines if line)


def diagram(data, label):
    """The svg element of a file, with only its geometry and the classes of the style."""
    if len(data) > SVG_BYTES or b"<!DOCTYPE" in data or b"<!ENTITY" in data:
        raise Failure("the svg is too large or has a doctype. Save it as png.")
    try:
        top = ET.fromstring(data)
    except (ET.ParseError, ValueError):
        raise Failure("the svg is not valid XML.") from None
    if top.tag not in ("svg", f"{SVG}svg"):
        raise Failure("the file is no svg.")
    box = re.fullmatch(r"\s*0[\s,]+0[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)\s*", top.get("viewBox") or "")
    if not box or not 0 < float(box[1]) <= 4000 or not 0 < float(box[2]) <= 8000:
        raise Failure('the svg needs viewBox="0 0 WIDTH HEIGHT", at most 4000 by 8000.')

    def one(node):
        name = str(node.tag).replace(SVG, "")
        if name not in SHAPES:
            raise Failure(f"<{short(name)}> is not possible in a diagram. Use only what `--help` lists, or save it as png.")
        given = []
        for key, value in node.attrib.items():
            if key not in GEOMETRY:
                raise Failure(f"`{short(key)}` is not possible in a diagram: the style gives colors and fonts. Use a class, or save it as png.")
            if key == "class":
                if wrong := set(value.split()) - SVG_CLASSES:
                    raise Failure(f"class `{short(min(wrong))}` is not possible in a diagram.")
            elif not (DRAWN if key in ("d", "transform") else NUMBERS).fullmatch(value):
                raise Failure(f"`{key}` in the diagram is not a plain number or path.")
            given.append(f' {key}="{html.escape(value)}"')
        inner = html.escape(node.text or "", quote=False) + "".join(one(child) + html.escape(child.tail or "", quote=False) for child in node)
        return f"<{name}{''.join(given)}>{inner}</{name}>"

    try:
        content = "".join(one(child) for child in top)
    except RecursionError:
        raise Failure("the svg has too many groups inside each other.") from None
    return (f'<svg role="img" aria-label="{html.escape(label)}" viewBox="0 0 {box[1]} {box[2]}" style="width:{box[1]}px">'
            f'<defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0.5L7.5 4L0 7.5z"/></marker></defs>{content}</svg>')


class Media:
    """Copies the files of a document into its set."""

    def __init__(self, stage):
        self.stage, self.count, self.videos, self.known = stage, 0, [], {}

    def add(self, tag, path, label, kind):
        style = f' class="{html.escape(kind)}"' if kind else ""
        if tag == "img" and path.suffix.lower() == ".svg":
            with sets.opened(path, SVG_BYTES, WHAT) as file:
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
        with sets.opened(path, PICTURE_BYTES if tag == "img" else VIDEO_BYTES, WHAT) as file:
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


def build(source, stage):
    """Check a document and put its page and media in the folder `stage`. Returns what set.json says of it."""
    try:
        data = source.read_bytes()
        if len(data) > DOCUMENT_BYTES:
            raise Failure(f"The document has more than {DOCUMENT_BYTES // 1024} KB.")
        text = data.decode("utf-8")
        if re.search(r"[\0-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]", text):  # Such a character could do something where the user pastes the text.
            raise Failure("The document is not plain text.")
    except OSError as error:
        raise Failure(f"Cannot read the document: {error.strerror}.") from None
    except UnicodeDecodeError:
        raise Failure("The document is not UTF-8 text.") from None
    media = Media(stage)
    document = Document(source.parent, media.add)
    document.feed(text)
    body = document.finish()
    page = (f'<!doctype html>\n<html lang="{html.escape(document.language)}">\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="{POLICY}">\n'
            f'<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>{html.escape(document.title)}</title>\n'
            f"<style>\n{(HERE / 'artifact.css').read_text(encoding='utf-8')}</style>\n<main>\n{body}\n</main>\n</html>\n")
    (stage / "index.html").write_text(page, encoding="utf-8")
    return {"name": source.name, "title": document.title, "text": document.plain(), "videos": media.videos}


# The drawing. Herdr cannot show HTML, so WebKit draws the page for the width and the look of the pane.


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


def webkit(*args, seconds=DRAW_SECONDS):
    done = sets.program(OSASCRIPT, "-l", "JavaScript", HERE / "snapshot.js", *args, seconds=seconds)
    if not done.strip():
        raise Failure("macOS could not draw the page. This needs a Mac, and a sandbox can stop it.")
    return json.loads(done)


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
    with sets.work_folder(folder.parent) as temporary:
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


def saved(name):
    if not sets.ID.fullmatch(name):
        raise Failure("This is no ID of an artifact.")
    folder = sets.root(KIND) / name
    try:
        return folder, json.loads((folder / "set.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise Failure("A newer save replaced this artifact.") from None


def save(source):
    if not OSASCRIPT.exists():
        raise sets.NoSession("artifacts need macOS, which draws them.")
    owner, where, folder = sets.session(sets.terminal()), sets.place(), sets.root(KIND)
    with sets.work_folder(folder) as work:
        stage = Path(work) / "set"
        stage.mkdir()
        about = build(source, stage)
        target = sets.publish(folder, stage, [owner["tool"], owner["profile"], owner["id"], about["name"]], {"session": owner, **where, **about}, OWN, AGAIN)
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
        with sets.work_folder(folder.parent) as work:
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
        print(json.dumps(draw(folder, int(args[2]), look_of(sets.parsed(args[3])))))
    elif len(args) == 3 and args[0] == "clip":  # by the pane: ID VIDEO
        print(json.dumps({"clip": video_clip(*args[1:])}))
    else:
        raise Failure("Use `artifact.py save FILE.html` or `artifact.py look FILE.html OUT.png`. `artifact.py --help` describes the document.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except sets.NoSession as reason:
        print(f"Nothing saved: {reason}")
    except Failure as failure:
        sys.exit(str(failure))
    except OSError as error:
        sys.exit(f"The artifact could not be saved or drawn: {error.strerror}.")
