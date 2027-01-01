"""Read TOML with the Python of macOS, 3.9, which has no tomllib.

It reads all of TOML except a date, a time and a number of more than 64 bits, which no config of a tool has.
For each file it finds what tomllib finds, or raises a ValueError, which never has a part of the file, because
that can be a secret. As Codex, it also takes \\e and \\x41 of TOML 1.1 in a string.
"""

import re

LONG = r'"""(?:"{0,2}(?:\\[\s\S]|[^"\\]))*"{3,5}|' + r"'''(?:'{0,2}[^'])*'{3,5}"
SHORT = r'"(?:\\.|[^"\\\n])*"|' + r"'[^'\n]*'"
STRING = re.compile(f"{LONG}|{SHORT}")
KEY = re.compile(rf"[ \t]*({SHORT}|[A-Za-z0-9_-]+)[ \t]*([.=])")
BLANK = re.compile(r"(?:[ \t\r\n]|#[^\n]*)*")
END = re.compile(r"[ \t]*(?:#[^\n]*)?(?:\r?\n|\Z)")
ESCAPE = re.compile(r"\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2})|([ \t]*\r?\n[ \t\r\n]*)|([\s\S]))")
ESCAPED = {"b": "\b", "t": "\t", "n": "\n", "f": "\f", "r": "\r", "e": "\033", '"': '"', "\\": "\\"}
SPACE = re.compile(r"[ \t]*")
HEADER = re.compile(rf"(\[\[?)((?:[ \t]*(?:{SHORT}|[A-Za-z0-9_-]+)[ \t]*\.)*[ \t]*(?:{SHORT}|[A-Za-z0-9_-]+)[ \t]*)(\]\]?)")
NAME = re.compile(rf"{SHORT}|[A-Za-z0-9_-]+")
NUMBER = re.compile(r"(0x[0-9A-Fa-f](?:_?[0-9A-Fa-f])*|0o[0-7](?:_?[0-7])*|0b[01](?:_?[01])*)"
                    r"|([+-]?(?:0|[1-9](?:_?[0-9])*))((?:\.[0-9](?:_?[0-9])*)?(?:[eE][+-]?[0-9](?:_?[0-9])*)?)|([+-]?(?:inf|nan))")
WORDS = {"true": True, "false": False}
# TOML allows these nowhere, also not in a comment.
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def unescape(match):
    code = match[1] or match[2] or match[3]
    if code:
        char = chr(int(code, 16))
        char.encode()  # refuses half of a surrogate pair
        return char
    return "" if match[4] else ESCAPED[match[5]]


def string(raw):
    size = 3 if raw[:3] in ('"""', "'''") else 1
    value = raw[size:-size]
    if size == 3:
        value = re.sub(r"\A\r?\n", "", value)
    return value if raw[0] == "'" else ESCAPE.sub(unescape, value)


def name(raw):
    return string(raw) if raw[0] in "\"'" else raw


def keys(text, at):
    """The parts of a.b."c" = and the place after it."""
    path, sign = [], "."
    while sign == ".":
        key = KEY.match(text, at)
        path.append(name(key[1]))
        sign, at = key[2], key.end()
    return path, SPACE.match(text, at).end()


def loads(text):
    try:
        return Reader(text.replace("\r\n", "\n")).read()
    except (AttributeError, IndexError, KeyError, TypeError, ValueError, OverflowError):
        raise ValueError("Invalid TOML, or a value that Workbench does not read") from None


class Reader:
    """An expression that does not match gives None, and a character after the end an IndexError. Both mean invalid."""

    def __init__(self, text):
        if CONTROL.search(text):
            raise ValueError
        self.text = text
        self.root = {}
        # The IDs of the tables that have their own header or keys with a dot, and of the values that nothing can add to.
        self.defined, self.closed = set(), set()

    def read(self):
        text, at, table, dotted = self.text, 0, self.root, set()
        while (at := BLANK.match(text, at).end()) < len(text):
            if text[at] == "[":
                self.defined |= dotted
                dotted = set()
                header = HEADER.match(text, at)
                table = self.header([name(part) for part in NAME.findall(header[2])], header[1], header[3])
                at = header.end()
            else:
                path, at = keys(text, at)
                value, at = self.value(at)
                self.put(table, path, value, dotted)
            at = END.match(text, at).end()
        return self.root

    def header(self, path, start, end):
        table = self.root
        for part in path[:-1]:
            table = self.inside(table, part)
        if len(start) != len(end):
            raise ValueError
        if start == "[[":
            rows = table.setdefault(path[-1], [])
            if not isinstance(rows, list) or id(rows) in self.closed:
                raise ValueError
            rows.append({})
        table = self.inside(table, path[-1])
        if id(table) in self.defined:
            raise ValueError
        self.defined.add(id(table))
        return table

    def inside(self, table, part):
        """The table with this name, or the last one of [[name]]."""
        found = table.setdefault(part, {})
        if id(found) in self.closed:
            raise ValueError
        found = found[-1] if isinstance(found, list) else found
        if not isinstance(found, dict):
            raise ValueError
        return found

    def put(self, table, path, value, dotted):
        """`dotted` has the tables that the keys of this same table made. Others cannot add to them later."""
        for part in path[:-1]:
            table = self.inside(table, part)
            if id(table) in self.defined:
                raise ValueError
            dotted.add(id(table))
        if path[-1] in table:
            raise ValueError
        table[path[-1]] = value
        if isinstance(value, (dict, list)):
            self.closed.add(id(value))

    def value(self, at):
        """A value and the place after it."""
        text = self.text
        if found := STRING.match(text, at):
            return string(found[0]), found.end()
        if text[at] == "[":
            return self.array(at + 1)
        if text[at] == "{":
            return self.inline(at + 1)
        for word, value in WORDS.items():
            if text.startswith(word, at):
                return value, at + len(word)
        found = NUMBER.match(text, at)
        based, whole, rest, special = found.groups()
        if rest or special:
            return float(found[0].replace("_", "")), found.end()
        if len(found[0]) > 99 or not -(1 << 63) <= (number := int((based or whole).replace("_", ""), 0 if based else 10)) < 1 << 63:
            raise ValueError
        return number, found.end()

    def array(self, at):
        values = []
        while self.text[(at := BLANK.match(self.text, at).end())] != "]":
            value, at = self.value(at)
            values.append(value)
            at = BLANK.match(self.text, at).end()
            if self.text[at] == ",":
                at += 1
            elif self.text[at] != "]":
                raise ValueError
        return values, at + 1

    def inline(self, at):
        table, dotted, sign = {}, set(), ","
        at = SPACE.match(self.text, at).end()
        if self.text[at] == "}":
            return table, at + 1
        while sign == ",":
            path, at = keys(self.text, at)
            value, at = self.value(at)
            self.put(table, path, value, dotted)
            at = SPACE.match(self.text, at).end()
            sign, at = self.text[at], at + 1
        if sign != "}":
            raise ValueError
        return table, at
