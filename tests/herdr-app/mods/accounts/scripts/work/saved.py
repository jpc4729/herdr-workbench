"""The saved state changes no answer, stays private and has a limit."""

import json
import os
import sys
import time as clock
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from session import (
    ID,
    OTHER,
    bash,
    check,
    command,
    full_session,
    said,
    scenario,
    texts,
)

DAY = 24 * 60 * 60


@scenario
def a_changed_transcript_gives_the_same_as_a_first_read(home):
    def check_tool(tool):
        def lines(second, script):
            return "".join(json.dumps(record) + "\n" for record in command(tool, second, script, script))

        path = home.session(tool, *([said(0, "ask", "Fix it")] if tool == "claude" else []))
        header = path.read_text()

        def expect(about, *expected):
            assert texts(home.work(tool)) == list(expected), f"{tool}: {about}"

        expect("start")
        home.append(path, lines(1, "one"))
        expect("a new line", "one")
        following = lines(3, "two")
        home.append(path, following[:-9])
        # Claude Code has the call in an earlier line than the result.
        expect("half a line", *(["one", "two"] if tool == "claude" else ["one"]))
        home.append(path, following[-9:])
        expect("the other half", "one", "two")
        home.append(path, lines(5, "one"))
        expect("a copy", "one", "two")
        text = header + lines(1, "six") + following
        home.write(path, text)
        expect("a rewrite", "six", "two")
        home.write(path, text.replace("six", "ten"))
        expect("a rewrite of the same size", "ten", "two")
        long = text + json.dumps({"padding": "x" * 80_000}) + "\n"
        home.write(path, long)
        expect("a long line", "six", "two")
        home.write(path, long.replace("six", "ten") + lines(5, "end"))
        expect("a rewrite with a new line at the end", "ten", "two", "end")
        home.write(path, header + lines(1, "ten"))
        expect("a shorter file", "ten")
        os.replace(home.write("other", header + following + lines(5, "end")), path)
        expect("another file", "two", "end")

    check_tool("claude")
    check_tool("codex")


@scenario
def the_saved_state_is_private_and_goes_with_its_transcript(home):
    full_session(home, "claude")
    gone = home.claude(*bash(60, "gone", "echo a-deleted-command", text="a-secret"), sid=OTHER)
    home.show(OTHER)
    home.work("claude")
    assert home.holds("a-deleted-command")
    gone.unlink()
    home.show(ID)
    home.work("claude")
    assert not home.holds("a-deleted-command") and not home.holds(OTHER)
    # No output, prompt or image is there.
    assert home.holds("cargo test")
    for text in "hidden-text", "a-secret", "Fix the table", "AAAA":
        assert not home.holds(text), text
    assert home.saved.stat().st_mode & 0o777 == 0o700
    assert {path.stat().st_mode & 0o777 for path in home.saved.iterdir()} == {0o600}


@scenario
def a_cache_that_cannot_open_is_no_failure(home):
    full_session(home, "claude")
    before = home.work("claude")
    entries = {path: path.read_bytes() for path in home.saved.iterdir()}
    for damage in b"", b"{}\n{}", b"\xff", entries[max(entries)][:-9]:
        for path in entries:
            path.write_bytes(damage)
        assert home.ask("claude") == before, damage
        assert {path: path.read_bytes() for path in home.saved.iterdir()} == entries
    # A log of another shape, or of an older version, is of a program that read other things.
    for path, entry in entries.items():
        header, log = entry.split(b"\n")
        fields = json.loads(log)
        del fields["tasks"]
        older = json.dumps({**json.loads(header), "version": 1}).encode()
        for damage in ((header, b"{}"), (header, b"[]"), (header, json.dumps(fields).encode()),
                       (older, log.replace(b"cargo test", b"cargo nope"))):
            path.write_bytes(b"\n".join(damage))
            assert home.work("claude") == before, damage
            assert path.read_bytes() == entry
    # A file that another user can read, or a link, says nothing.
    for path, entry in entries.items():
        path.write_bytes(entry.replace(b"cargo test", b"cargo nope"))
        path.chmod(0o644)
    assert home.ask("claude") == before
    for path in entries:
        path.unlink()
    home.saved.chmod(0o755)
    assert home.ask("claude") == before and not list(home.saved.iterdir())


@scenario
def the_saved_state_has_an_age_and_a_size(home):
    def show(sid):
        home.show(sid)
        return home.ask("claude")

    def entry(text):
        (found,) = (path for path in home.saved.iterdir() if text in path.read_bytes())
        return found

    names = [f"01942906-c44c-7501-90cb-a471bc665d{n:02}" for n in range(5)]
    for n, sid in enumerate(names):
        home.claude(*bash(0, "run", f"echo number-{n}"), sid=sid)
    show(names[0])
    show(names[1])
    for n, age in (0, 15), (1, 13):
        os.utime(entry(b"number-%d" % n), (clock.time() - age * DAY,) * 2)
    show(names[1])
    assert home.holds("number-0"), "only a new transcript looks for old ones"
    old = show(names[2])
    assert not home.holds("number-0") and home.holds("number-1") and home.holds("number-2")
    # The oldest one goes first.
    with entry(b"number-1").open("ab") as file:
        file.truncate(40 << 20)
    with entry(b"number-2").open("ab") as file:
        file.truncate(40 << 20)
    os.utime(entry(b"number-2"), (clock.time() - DAY,) * 2)
    show(names[3])
    assert sum(path.stat().st_size for path in home.saved.iterdir()) < 64 << 20
    assert home.holds("number-3")
    assert show(names[2]) == old


@scenario
def a_failed_save_keeps_no_draft(home):
    sys.path.insert(0, str(Path(__file__).resolve().parents[6] / "herdr-app/mods/accounts/scripts"))
    from session_work.saved import Saved

    path = home.session("claude", *bash(1, "test", "npm test"))
    home.saved.mkdir(parents=True)
    saved = Saved(str(home.saved))
    with mock.patch("session_work.saved.os.replace", side_effect=OSError("full disk")):
        assert saved.read("claude", str(path), "new")["steps"]["test"]["exit"] == 0
    assert not list(home.saved.iterdir())


check(a_failed_save_keeps_no_draft, a_changed_transcript_gives_the_same_as_a_first_read, the_saved_state_is_private_and_goes_with_its_transcript,
      a_cache_that_cannot_open_is_no_failure, the_saved_state_has_an_age_and_a_size)
