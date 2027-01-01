"""The HTML that the agent writes, and the page that it becomes."""

import html
import os
import re
from html.parser import HTMLParser
from pathlib import Path

from saved_sets.common import Failure

from .media import Media
from .names import COLORS, short

DOCUMENT_BYTES = 512 * 1024
TITLE = 80  # characters
POLICY = "default-src 'none'; img-src 'self' file:; media-src 'self' file:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"
LINE = {"strong", "em", "b", "i", "code", "kbd", "a", "mark", "span", "br"}
BLOCK = {"h1", "h2", "h3", "p", "ul", "ol", "li", "dl", "dt", "dd", "blockquote", "hr", "pre", "table", "thead", "tbody",
         "tr", "th", "td", "div", "figure", "figcaption", "img", "video"}
VOID = {"br", "hr", "img"}
CLASSES = {"div": {"columns"}, "th": {"num"}, "td": {"num"}}
ATTRIBUTES = {"a": {"href"}, "img": {"src", "alt"}, "video": {"src", "aria-label"}, "th": {"colspan", "rowspan"}, "td": {"colspan", "rowspan"},
              "ol": {"start"}, "h1": {"lang"}}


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
            f"<style>\n{Path(__file__).with_name('artifact.css').read_text(encoding='utf-8')}</style>\n<main>\n{body}\n</main>\n</html>\n")
    (stage / "index.html").write_text(page, encoding="utf-8")
    return {"name": source.name, "title": document.title, "text": document.plain(), "videos": media.videos}
