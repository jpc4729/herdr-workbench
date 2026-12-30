"""Run artifact.py of the artifact skill in a scratch app home, with a fake hc, session reader and WebKit."""

import base64
import json
import os
import re
import shutil
import stat
import struct
import subprocess as sp
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SKILL = REPO / "skills/artifact/scripts"
SETS = REPO / "workbench-cli/helpers/workbench-sets.py"
SECRET = "PRIVATETEXT"
SESSION = "01942906-c44c-7501-90cb-a471bc665c89"
PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 40
# One second of H.264, red and then green, of ffmpeg.
FILM = zlib.decompress(base64.b64decode(
    "eNp9VL2PHDUU9+xx+YAUSFxCiiuMCCJFdm9m9oPLCYcLp8AKgUSTVKCR1/bsjNae8dnevdk0iUQKkBAFBUL8BWmooUGiiEQR0XMSRWgQNCD+guV5bjc3OUKssd/X7334Pe8ihHDq5jq3"
    "pUKohTyFHdMZi5TuRQitnVJlOUMISTXLOHpirf1R7wD573gFT6JOyrvomasF301n6AT4j9ykzrn232g+97PzPDUvXm6ELgnuLNBNIa079ljGrX2DnxXPqfdQ/OTdd+t980EttDMuzcoy"
    "y7loIm+BXA5pwaXwmKBSeZECszFTddBmmZf4kW2TG5E2rnFuaiQ+4oNt60YS+O+ts7yBue+H9j+t8JfGaAh0uEKcex/wWOajKh70njaIi4sFnB1A7QVv//j84jd0YQz08Kx8btePxB/B"
    "2oPPvgzQevbwk4e+vhc1tXqZ3++NkTPL5p6/vIprXd34VZ2t5UQ24D5Nvd+boGMndK2G7faJh/MF0JePYrGyMdQBUDLlzg+zr0RN/XqlOTgYtqFay2YTzuRHr+NMagRMtfWt4hTklj61"
    "vljIX2/8+cPvh8PvvrryCz589a+/fStxG7PSCBwN+th04zjGo25/EPYpGIYdAGx98OGNd9s9fP3WHiC5YGDYK/VcitThOAy77TiM+6DMnNM7W1sHBwcd/6ZKSYtOacZbPksnc0oCptQu"
    "Lwu7gxkdUUZCDO+GdDEXI1myCYl2wp0Q04LKuRUkrECuoijCSpBMVNhOR8C9gbWdk8ifieEk6oTgBAdWeSV44iN6j8TQYixINMAsM6WiCbhG2BkhZW6B2662OXNQAttXcHJB+e2yECSO"
    "rkDGlFqXaDvJNUCXAfZ1UqapFY60Y+wyAx4+kCzLCc1ASI51VuZMHCtCXJg6B8sVdb6OvHDCSAog0I/k1NB5wkqlaV0RtAj+UvICQgDQUI9JDVXChzoQ+ThzGriJmIOZxP0Vm8BvlcTY"
    "MlEINnWkF+La3zfFCJv5hrPkccHebhhhJsUKXr7whYFA4m4nxPu+HBJ2BsBqH7emtCKDq8BYJzTp4VxDm2GkMAWIRfdhgn4e6C68wQvi03vrb75zGb3w3k8o6H39CPXWX/+4AstL17/Z"
    "Pnvn/iP02ngTnf78n2t33rr7L+yyRk8="))
MP4 = b"\0\0\0\x18ftypmp42" + b"x" * 40

HC = r'''#!@PYTHON@ -I
import sys
from pathlib import Path
file = Path(__file__).resolve().parents[1] / "terminal"
if sys.argv[1:] != ["get", "t7", "--json"] or not file.exists():
    sys.exit(3)
print(file.read_text())
'''
READER = r'''#!@PYTHON@ -I
import json, sys
from pathlib import Path
plan = json.loads((Path(__file__).resolve().parents[1] / "plan").read_text())
print(json.dumps({"live": [{**json.loads(sys.argv[1])["live"][0], **plan}]}))
'''
# As snapshot.js: it writes what WebKit would and logs its arguments.
OSASCRIPT = r'''#!@PYTHON@ -I
import json, sys
from pathlib import Path
what, *args = sys.argv[4:]
with (Path(__file__).resolve().parents[1] / "log").open("a") as log:
    log.write(json.dumps([what, *args]) + "\n")
if what == "page":
    file, folder, name, width, tile, look = args
    page = Path(file).read_text()
    (Path(__file__).resolve().parents[1] / "drawn").write_text(page)
    assert all((Path(folder) / src).exists() for src in __import__("re").findall(r'src="([^"]+)"', page))
    Path(folder, f"{name}-1.png").write_bytes(b"tile")
    print(json.dumps({"width": int(width), "height": 9, "tiles": [{"image": f"{name}-1.png", "height": 9}], "spots": [], **({"problems": ["a"]} if json.loads(look)["solid"] else {})}))
elif what == "poster" and b"broken" in Path(args[0]).read_bytes():
    sys.exit(1)
elif what == "poster":
    Path(args[1]).write_bytes(b"poster")
    print('{"saved": true}')
else:
    frames = 0 if (Path(__file__).resolve().parents[1] / "long").exists() else 3
    if frames:
        Path(args[1]).write_bytes(b"GIF89a")
    print(json.dumps({"frames": frames}))
'''


class Artifact(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.programs = Path(folder.name)
        for name, code in (("hc", HC), ("workbench-search", READER), ("osascript", OSASCRIPT)):
            (cls.programs / name).write_text(code.replace("@PYTHON@", sys.executable))
            (cls.programs / name).chmod(0o755)

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name).resolve()
        self.script = self.home / "skills/artifact/scripts/artifact.py"
        shutil.copytree(SKILL, self.script.parent, ignore=shutil.ignore_patterns("__pycache__"))
        self.sets = self.home / "herdr-app/data/artifacts"
        self.work = self.home / "work"
        for path in (self.home / "herdr-app", self.work, self.home / "bin"):
            path.mkdir()
        for name in ("hc", "workbench-search", "osascript"):
            os.link(self.programs / name, self.home / "bin" / name)
        shutil.copy(SETS, self.home / "bin")
        self.script.write_text(self.script.read_text().replace('"/usr/bin/osascript"', repr(str(self.home / "bin/osascript"))))
        self.env = {"HOME": str(self.home), "PATH": f"{self.home}/bin:{os.environ['PATH']}", "HC_TERMINAL_ID": "t7"}
        foreground = {"argv": ["claude"], "name": "2.1.358", "pid": os.getpid(), "cwd": str(self.work)}
        (self.home / "terminal").write_text(json.dumps({"address": "t7", "foreground": foreground}))
        self.identity()
        (self.work / "a.png").write_bytes(PNG)
        (self.work / "a.mp4").write_bytes(MP4)

    def identity(self, key=SESSION):
        (self.home / "plan").write_text(json.dumps({"tool": "claude", "profile": "claude-work", "id": key}))

    def run_(self, *args, **env):
        done = sp.run([sys.executable, "-I", self.script, *map(str, args)], env={**self.env, **env}, cwd=self.work, capture_output=True, text=True, timeout=60, check=False)
        self.assertNotIn("Traceback", done.stderr)
        self.assertNotIn(SECRET, done.stderr)
        return done

    def write(self, body, name="page.html", title="<h1>A title</h1>"):
        (self.work / name).write_text(title + body)
        return self.work / name

    def save(self, body, **more):
        done = self.run_("save", self.write(body, **more))
        self.assertEqual(done.returncode, 0, done.stderr)
        return self.saved()[0]

    def saved(self):
        return [(path, json.loads((path / "set.json").read_text())) for path in sorted(self.sets.glob("[0-9]*"), reverse=True)]

    def log(self):
        file = self.home / "log"
        return [json.loads(line) for line in file.read_text().splitlines()] if file.exists() else []

    def test_a_save_has_the_page_its_words_and_its_media(self):
        folder, about = self.save('<p>Hello &amp; <b>all</b></p><img src="a.png" alt="A shot"><video src="a.mp4" aria-label="A film"></video>', title='<h1 lang="es">Un título</h1>')
        self.assertEqual({path.name for path in folder.iterdir()}, {"set.json", "index.html", "1.png", "2.mp4", "2-poster.png"})
        self.assertEqual((about["schema"], about["name"], about["title"], about["videos"]), (1, "page.html", "Un título", ["2.mp4"]))
        self.assertEqual(about["session"], {"tool": "claude", "profile": "claude-work", "id": SESSION})
        self.assertEqual(about["text"], "Un título\nHello & all\n[A shot]\n[A film]")
        page = (folder / "index.html").read_text()
        self.assertIn('<html lang="es">', page)
        self.assertIn("default-src 'none'", page)
        self.assertIn('<p>Hello &amp; <b>all</b></p><img src="1.png" alt="A shot"><video src="2.mp4" aria-label="A film" controls preload="metadata"></video>', page)
        for path in (self.sets, folder):
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o700)
        for path in folder.iterdir():
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600, path.name)

    def test_the_same_file_name_replaces_and_another_name_or_session_adds(self):
        first, _ = self.save("<p>one</p>")
        second, _ = self.save("<p>two</p>")
        self.assertFalse(first.exists())
        self.save("<p>three</p>", name="other.html")
        self.identity("01942906-c44c-7501-90cb-a471bc665c90")
        self.save("<p>four</p>")
        self.assertEqual([about["text"].split()[-1] for _, about in self.saved()], ["four", "three", "two"])
        self.assertTrue(second.exists())

    def test_an_invalid_document_says_why_and_keeps_the_old_one(self):
        self.save("<p>one</p>")
        before = {path: path.read_bytes() for path in self.sets.rglob("*") if path.is_file()}
        (self.work / "link.png").symlink_to(self.work / "a.png")
        (self.work / "text.png").write_text(SECRET)
        (self.work / "text.mp4").write_text(SECRET * 9)
        (self.work / "broken.mp4").write_bytes(MP4 + b"broken")
        (self.work / "deep.svg").write_text(f'<svg viewBox="0 0 9 9">{"<g>" * 3000}{"</g>" * 3000}</svg>')
        cases = {
            "<style> is not in the style": "<style>p{}</style>", "<script> is not": "<script>1</script>", "write only the content": "<body><p>x</p></body>",
            "`style` is not possible on <p>": '<p style="color:red">x</p>', "`onclick` is not possible": '<p onclick="x">x</p>', "class `big` is not": '<p class="big">x</p>',
            "https address": '<a href="javascript:x">x</a>', "a link needs": '<a href="http://example.com">x</a>', "one <h1>": "<h1>two</h1>",
            "close <b> before </p>": "<p><b>x</p>", "<p> has no end": "<p>x", "`alt`": '<img src="a.png">', "`aria-label`": '<video src="a.mp4"></video>',
            "must be a file on this computer": '<img src="https://example.com/a.png" alt="x">', "it is a link": '<img src="link.png" alt="x">',
            "a picture must be png": '<img src="text.png" alt="x">', "a video must be mp4": '<video src="text.mp4" aria-label="x"></video>', "cannot read this video": '<video src="broken.mp4" aria-label="x"></video>', "too many groups": '<img src="deep.svg" alt="x">',
            "CDATA is not": "<p>x</p><![CDATA[y]]>", "not plain text": "<p>\x1b[201~</p>", "No such file": f'<img src="{SECRET}.png" alt="x">',
        }
        for message, body in cases.items():
            with self.subTest(message):
                done = self.run_("save", self.write(body))
                self.assertEqual((done.returncode, done.stdout), (1, ""))
                self.assertIn(message, done.stderr)
        for title in ("", "<p>x</p><h1>late</h1>", f"<h1>{'x' * 81}</h1>", "<h1></h1>"):
            self.assertEqual(self.run_("save", self.write("<p>x</p>", title=title)).returncode, 1, title)
        self.assertEqual({path: path.read_bytes() for path in self.sets.rglob("*") if path.is_file()}, before)
        self.assertEqual(list(self.sets.glob(".work-*")), [])

    def test_a_document_over_the_limit_of_all_sets_is_refused(self):
        helper = self.home / "bin/workbench-sets.py"
        helper.write_text(helper.read_text().replace("KEEP_BYTES = 500 * 1000 * 1000", "KEEP_BYTES = 2000"))
        done = self.run_("save", self.write("<p>x</p>"))
        self.assertEqual((done.returncode, done.stdout, self.saved()), (1, "", []))
        self.assertIn("The files together have more than", done.stderr)

    def test_a_file_over_a_limit_is_refused(self):
        limits = {"SVG_BYTES": ('<img src="big.svg" alt="x">', "at most 256 KB"), "PICTURE_BYTES": ('<img src="big.png" alt="x">', "at most 25 MB"),
                  "VIDEO_BYTES": ('<video src="big.mp4" aria-label="x"></video>', "at most 150 MB")}
        for name, size in (("big.svg", 256 * 1024), ("big.png", 25 * 1024 ** 2), ("big.mp4", 150 * 1024 ** 2)):
            with (self.work / name).open("wb") as file:
                file.truncate(size + 1)  # it takes no room on the disk
        for name, (body, message) in limits.items():
            with self.subTest(name):
                self.assertIn(message, self.run_("save", self.write(body)).stderr)
        for n in range(41):
            (self.work / f"{n}.png").write_bytes(PNG)
        many = [f'<img src="{n}.png" alt="x">' for n in range(41)]
        self.assertIn("at most 40 media files", self.run_("save", self.write("".join(many))).stderr)
        self.save("".join(many[:40]) + many[0])  # the same file counts once
        self.assertIn("more than 512 KB", self.run_("save", self.write("x" * 512 * 1024)).stderr)

    def test_drawings_go_before_a_document_does(self):
        old, _ = self.save("<p>one</p>")
        for name in ("view-0123456789abcdef-1000.png", "clip-1.gif"):
            with (old / name).open("wb") as file:
                file.truncate(300_000_000)
        new, _ = self.save("<p>two</p>", name="other.html")
        self.assertEqual({path.name for path in old.iterdir()}, {"set.json", "index.html"})
        # Many tiles are no reason to keep a set that a newer one replaced.
        (new / "view-0123456789abcdef-1000.png").touch()
        self.save("<p>three</p>", name="other.html")
        self.assertFalse(new.exists())

    def test_a_small_save_keeps_the_drawings_of_the_others(self):
        old, _ = self.save("<p>one</p>")
        (old / "view-0123456789abcdef-1.png").touch()
        self.save("<p>two</p>", name="other.html")
        self.assertTrue((old / "view-0123456789abcdef-1.png").exists())

    @unittest.skipUnless(hasattr(os, "chflags"), "macOS can lock a file")
    def test_a_locked_drawing_is_no_reason_to_remove_its_document(self):
        old, _ = self.save("<p>one</p>")
        drawing = old / "view-0123456789abcdef-1.png"
        with drawing.open("wb") as file:
            file.truncate(600_000_000)
        os.chflags(drawing, stat.UF_IMMUTABLE)
        self.addCleanup(os.chflags, drawing, 0)
        self.save("<p>two</p>", name="other.html")
        self.assertTrue((old / "index.html").exists())

    def test_a_locked_set_is_no_failure_of_the_save(self):
        old, _ = self.save("<p>one</p>")
        old.chmod(0)
        self.addCleanup(old.chmod, 0o700)
        done = self.run_("save", self.write("<p>two</p>"))
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        self.assertRegex(done.stdout, "^Saved in ")

    def test_a_diagram_becomes_a_part_of_the_page_with_only_geometry(self):
        good = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 40"><g transform="translate(1 2)"><rect class="box green" x="1" y="1" width="9" height="9"/></g><text class="middle" x="4" y="4">A &amp; B</text><path class="arrow" d="M1 1H9"/></svg>'
        (self.work / "d.svg").write_text(good)
        folder, _ = self.save('<img src="d.svg" alt="One &quot;flow&quot;">')
        page = (folder / "index.html").read_text()
        self.assertIn('<text class="middle" x="4" y="4">A &amp; B</text>', page)
        self.assertIn('aria-label="One &quot;flow&quot;"', page)
        self.assertEqual({path.name for path in folder.iterdir()}, {"set.json", "index.html"})
        for old, new in (("<rect", '<rect style="fill:red"'), ("<rect", '<rect onload="x"'), ("box green", "huge"), ("<g ", "<script/><g "), ("<g ", '<image href="x"/><g '), ('d="M1 1H9"', 'd="url(#x)"'),
                         ('viewBox="0 0 90 40"', ""), ("<svg", "<!DOCTYPE x><svg"), ("</svg>", "")):
            with self.subTest(new):
                (self.work / "d.svg").write_text(good.replace(old, new, 1))
                self.assertEqual(self.run_("save", self.write('<img src="d.svg" alt="x">')).returncode, 1)

    def test_outside_a_session_it_saves_nothing_and_says_so(self):
        for env in ({"HC_TERMINAL_ID": ""}, {"HC_TERMINAL_ID": "t8"}):
            done = self.run_("save", self.write("<p>x</p>"), **env)
            self.assertEqual(done.returncode, 0)
            self.assertRegex(done.stdout, "^Nothing saved: ")
        (self.home / "bin/workbench-sets.py").unlink()  # a copy of the skill for another tool
        done = self.run_("save", self.write("<p>x</p>"))
        self.assertEqual((done.returncode, self.saved()), (0, []))
        self.assertRegex(done.stdout, "^Nothing saved: ")

    def test_a_drawing_is_made_once_for_each_width_and_look(self):
        folder, _ = self.save('<p>x</p><video src="a.mp4" aria-label="A film"></video>')
        look = json.dumps({"font": 'Menlo"; x', "size": 11, "colors": {"accent": "#bd93f9", "muted": "url(x)"}, "scale": 2})
        view = json.loads(self.run_("draw", folder.name, "560", look).stdout)
        self.assertIn('<img data-video="1.mp4" src="1-poster.png" alt="A film">', (self.home / "drawn").read_text())
        self.assertTrue((folder / view["tiles"][0]["image"]).exists())
        self.assertEqual([entry[0] for entry in self.log()], ["poster", "page"])
        self.assertEqual(json.loads(self.log()[1][-1]), {"look": {"--accent": "#bd93f9", "--size": "11px"}, "line": 1, "scale": 2, "solid": False})
        self.assertEqual(json.loads(self.run_("draw", folder.name, "560", look).stdout), view)
        self.assertEqual(len(self.log()), 2)
        (folder / view["tiles"][0]["image"]).unlink()
        self.run_("draw", folder.name, "560", look)
        self.assertTrue((folder / view["tiles"][0]["image"]).exists())
        for width in range(600, 607):
            self.run_("draw", folder.name, str(width), look)
        self.assertEqual(len(list(folder.glob("view-*.json"))), 3)
        self.assertEqual(len(list(folder.glob("view-*.png"))), 3)
        self.assertEqual(list(self.sets.glob(".work-*")), [])
        # The drawings are no reason to keep a set that a newer one replaced.
        self.save("<p>y</p>")
        self.assertFalse(folder.exists())
        self.assertIn("A newer save", self.run_("draw", folder.name, "560", look).stderr)
        for name in ("..", "../session-visuals", folder.name + "/x"):
            self.assertEqual(self.run_("draw", name, "560", look).returncode, 1)

    def test_a_clip_is_made_once_and_a_long_video_has_none(self):
        folder, _ = self.save('<video src="a.mp4" aria-label="A film"></video>')
        (self.home / "long").touch()
        self.assertEqual(json.loads(self.run_("clip", folder.name, "1.mp4").stdout), {"clip": None})
        (self.home / "long").unlink()
        for _ in range(2):
            self.assertEqual(json.loads(self.run_("clip", folder.name, "1.mp4").stdout), {"clip": "clip-1.gif"})
        self.assertEqual([entry[0] for entry in self.log()], ["poster", "clip", "clip"])
        self.assertEqual(self.run_("clip", folder.name, "../1.mp4").returncode, 1)

    def test_a_look_draws_the_document_and_saves_nothing(self):
        out = self.work / "out.png"
        done = self.run_("look", self.write("<p>x</p>"), out, HC_TERMINAL_ID="")
        self.assertEqual((done.returncode, done.stdout), (0, f"{out}\nFix: a\n"))
        self.assertEqual(out.read_bytes(), b"tile")
        self.assertEqual(self.saved(), [])

    def test_the_help_names_each_tag_and_class_of_the_style(self):
        text = self.run_("--help").stdout
        source = (SKILL / "artifact.py").read_text()
        tags = {tag for group in re.findall(r"^(?:LINE|BLOCK|SHAPES) = \{(.*?)\}", source, re.M | re.S) for tag in re.findall(r'"(\w+)"', group)}
        for tag in tags - {"b", "i", "span", "div", "figure", "figcaption"} | {"columns", "num", "box", "arrow", "dashed", "middle"}:
            self.assertRegex(text, rf"\b{tag}\b")

    @unittest.skipUnless(sys.platform == "darwin", "WebKit of macOS draws a page")
    def test_webkit_draws_the_page_and_names_what_cannot_be_read(self):
        shutil.copytree(SKILL, self.script.parent, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__"))
        svg = '<svg viewBox="0 0 900 60"><rect class="box" x="60" y="1" width="40" height="36"/><text class="middle" x="80" y="19">Much too long</text></svg>'
        (self.work / "d.svg").write_text(svg)
        out = self.work / "out.png"
        done = self.run_("look", self.write('<p>x</p><img src="d.svg" alt="x">'), out)
        self.assertEqual(out.read_bytes()[:8], PNG[:8], done.stderr)
        self.assertRegex(done.stdout, "Fix: A diagram is 5\\d% of its size")
        self.assertIn("“Much too long” does not fit in its box", done.stdout)
        self.assertEqual(self.run_("look", self.write("<p>x</p>"), out).stdout, f"{out}\n")
        self.assertNotIn("Fix:", self.run_("look", self.write(f"<table><tr><td>{'x' * 300}</td></tr></table>"), out).stdout, "a cell breaks only if the table does not fit")
        row = "<tr><td>src/components/orders/OrderTable.tsx</td><td>1,204</td><td>Shows the orders of a day</td><td>failed</td></tr>"
        self.assertNotIn("table", self.run_("look", self.write(f"<table>{row}</table>"), out).stdout, "only the path breaks")
        self.assertIn("Fix: In a narrow pane of 360 px: A table is too wide", self.run_("look", self.write(f"<table><tr>{'<td>description</td>' * 6}</tr></table>"), out).stdout)
        self.assertIn("Fix: The picture “A shot” cannot be read", self.run_("look", self.write('<img src="a.png" alt="A shot">'), out).stdout)
        self.assertIn("macOS cannot read this video", self.run_("save", self.write('<video src="a.mp4" aria-label="x"></video>')).stderr)

    @unittest.skipUnless(sys.platform == "darwin", "WebKit of macOS draws a page")
    def test_webkit_gives_the_tiles_the_look_and_the_places_to_click(self):
        shutil.copytree(SKILL, self.script.parent, dirs_exist_ok=True, ignore=shutil.ignore_patterns("__pycache__"))
        (self.work / "a.png").write_bytes(picture(30, 20))
        (self.work / "a.mp4").write_bytes(FILM)
        body = '<p>See <a href="https://example.com/a">the rules</a></p><img src="a.png" alt="A shot"><video src="a.mp4" aria-label="A film"></video>' + "<p>line</p>" * 60
        folder, _ = self.save(body)
        look = {"font": "Menlo", "size": 11, "scale": 1, "solid": True, "colors": {"background": "#ff0000", "foreground": "#00ff00"}}
        view = json.loads(self.run_("draw", folder.name, "400", json.dumps(look)).stdout)
        self.assertEqual([(spot["kind"], spot["to"], spot["label"]) for spot in view["spots"]],
                         [("link", "https://example.com/a", "the rules"), ("image", "1.png", "A shot"), ("video", "2.mp4", "A film")])
        self.assertTrue(all(spot["width"] > 5 and spot["height"] > 5 for spot in view["spots"]))
        self.assertGreater(len(view["tiles"]), 1)
        self.assertEqual([tile["height"] for tile in view["tiles"]][:-1], [1000] * (len(view["tiles"]) - 1))
        self.assertEqual(sum(tile["height"] for tile in view["tiles"]), view["height"])
        for tile in view["tiles"]:
            self.assertEqual(struct.unpack(">2I", (folder / tile["image"]).read_bytes()[16:24]), (400, tile["height"]))
        # The first pixel is the background of the look, also after a color profile of the display.
        red, green, blue = pixel(folder / view["tiles"][0]["image"], self.work / "one.bmp")
        self.assertTrue(red > 200 and green < 80 and blue < 80, (red, green, blue))
        clip = json.loads(self.run_("clip", folder.name, "2.mp4").stdout)["clip"]
        data = (folder / clip).read_bytes()
        frames = data.rstrip(b";").split(b"!\xf9\x04")[1:]  # each one starts with its time
        self.assertEqual((data[:3], len(frames)), (b"GIF", 10))
        self.assertGreater(len(set(frames)), 2, "the picture changes")


def picture(width, height):
    """A blue PNG."""
    part = lambda name, data: struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    rows = (b"\0" + b"\0\0\xff" * width) * height
    return PNG[:8] + part(b"IHDR", struct.pack(">2I5B", width, height, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(rows)) + part(b"IEND", b"")


def pixel(file, work):
    """The color at the bottom left, which a BMP has first."""
    sp.run(["/usr/bin/sips", "-s", "format", "bmp", file, "--out", work], check=True, capture_output=True)
    data = work.read_bytes()
    start = struct.unpack("<I", data[10:14])[0]
    return tuple(reversed(data[start:start + 3]))


if __name__ == "__main__":
    unittest.main()
