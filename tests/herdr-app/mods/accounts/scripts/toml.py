"""The reader of TOML for an old Python: right values for what a config can have, and an error for the rest.

A newer Python compares it with tomllib too, also on many files with random mistakes.
"""

import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[5] / "herdr-app/mods/accounts/scripts"))
from workbench.toml import loads

CONFIG = r'''model = "gpt-6"
developer_instructions = """
Be "brief". \
   Next"""
notify = ["a", 'C:\b', ["c"], # one
]
sandbox.mode = "read"
sandbox.net = true
[plugins."on@market"]
enabled = true
[projects."/a b/c.d"]
trust_level = 'trusted'
[tui]
size = -1_000
ratio = 1.5e3
seen = { "gpt-5" = 4, b.c = [1, 2,], b.d = {} }
[[skills.config]]
path = "/x\u00e9"
enabled = false
[[skills.config]]
[skills.config.more]
mask = 0x1F
'''
FOUND = {
    "model": "gpt-6", "developer_instructions": 'Be "brief". Next', "notify": ["a", "C:\\b", ["c"]], "sandbox": {"mode": "read", "net": True},
    "plugins": {"on@market": {"enabled": True}}, "projects": {"/a b/c.d": {"trust_level": "trusted"}},
    "tui": {"size": -1000, "ratio": 1500.0, "seen": {"gpt-5": 4, "b": {"c": [1, 2], "d": {}}}},
    "skills": {"config": [{"path": "/x\u00e9", "enabled": False}, {"more": {"mask": 31}}]},
}
VALID = {
    "": {}, "# only a comment": {}, "a = 1\r\nb = 2": {"a": 1, "b": 2}, "a = ''''x'''''": {"a": "'x''"}, 'a = """"x\\""""': {"a": '"x"'},
    'a = """\\\n\n  x"""': {"a": "x"}, "'a b'.\"c\" = 0o17": {"a b": {"c": 15}}, "a = +0.5\nb = 0b11": {"a": 0.5, "b": 3}, "a = inf": {"a": float("inf")},
    "[a.b]\nc = 1\n[a]\nd = 2": {"a": {"b": {"c": 1}, "d": 2}}, "a = 9223372036854775807": {"a": (1 << 63) - 1}, "[[a]]\nb.c = 1\n[[a]]\nb.c = 2": {"a": [{"b": {"c": 1}}, {"b": {"c": 2}}]},
}
# The first line has what TOML allows and a config does not have.
INVALID = ["a = 1979-05-27", "a = 07:32:00", "a = [1979-05-27T07:32:00Z]", "a = 9223372036854775808",
           "a", "a =", "= 1", "a = 1 b = 2", "a = 1\na = 2", "a.b = 1\na = 2", "a = 1\na.b = 2", "a = 01", "a = 1_", "a = 1.", "a = .5", "a = True", "a = x",
           "a = 'x", 'a = "\\q"', 'a = "\\ud800"', 'a = "x\ny"', "a = '''x", "a = '''x''''''", "a = [1", "a = [1 2]", "a = [,]", "a = {b = 1,}", "a = {b = 1\n}",
           "a = {b = 1", "a = {b = 1, b = 2}", "[a", "[a]]", "[[a]", "[[a] ]", "[]", "[a.]", "[a] b = 1", "[a]\n[a]", "[a]\n[[a]]", "[[a]]\n[a]", "a = []\n[[a]]",
           "a = {}\n[a.b]", "a = {}\na.b = 1", "a.b = 1\n[a]", "[a.b]\n[a]\nb.c = 1", "[a]\nb.c = 1\n[a.b]", "a = 1\n[a.b]", '"""a""" = 1', "a = \x00", "# \x07", "a = 1\rb = 2"]


def outcome(read, text):
    try:
        return repr(read(text))  # it also tells 1 from 1.0 and from True, and has the order
    except (ValueError, RecursionError):
        return "error"


def same_as_tomllib(tomllib):
    for text in (CONFIG, *VALID, *INVALID[4:]):
        assert outcome(loads, text) == outcome(tomllib.loads, text), text
    chance = random.Random(4)
    pieces = [*"[]{}=.,\n\n#'\"\\ ", '"""', "'''", "a", "1", "true", "a.b = 1", "[a]", "[[a]]", "[tui]", "tui.x = 1", "1_0", "\\u00e9", "\r\n", "\x00"]
    for _ in range(5000):
        letters = list(CONFIG)
        for _ in range(chance.randint(1, 3)):
            at = chance.randrange(len(letters))
            letters[at:at + chance.randint(0, 2)] = [chance.choice(pieces)]
        text = "".join(letters)
        assert outcome(loads, text) == outcome(tomllib.loads, text), text


def main():
    assert loads(CONFIG) == FOUND
    for text, found in VALID.items():
        assert loads(text) == found, text
    for text in INVALID:
        assert outcome(loads, text) == "error", text
    try:
        loads('key = "secret')
    except ValueError as error:
        assert "secret" not in str(error)
    try:
        import tomllib
    except ImportError:  # Apple's Python. CI has a newer one.
        return
    same_as_tomllib(tomllib)


if __name__ == "__main__":
    main()
