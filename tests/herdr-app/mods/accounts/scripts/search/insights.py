"""The prompts and sessions for Insights: their totals, filters, pages and texts."""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, THIRD, accounts, check


def user(text, **fields):
    return {"type": "user", "message": {"content": text}, **fields}


def reply(text):
    return {"type": "assistant", "message": {"content": text}}


def claude(home, number, cwd, ms, *records):
    """A session that ended at this time, in milliseconds."""
    path = home.write(home.config("claude-default") / f"projects/test/01942906-c44c-7501-90cb-{number:012}.jsonl",
                      *(dict(record, cwd=cwd) for record in records))
    os.utime(path, ns=(ms * 1_000_000, ms * 1_000_000))
    return path


def prompts(home, **request):
    return home.run("insights", view="prompts", **request)


def sessions(home, **request):
    return home.run("insights", view="sessions", **request)


def pages(home, **request):
    """All rows of a list, page after page."""
    page = home.run("insights", **request)
    rows = page["rows"]
    while page["next"]:
        page = home.run("insights", **request, cursor=page["next"])
        assert page["rows"]
        rows += page["rows"]
    return rows


def refuses(home, **request):
    """Whether a read gives an error."""
    return "error" in home.ask("read", **request)


def target(row):
    """The request for one message, as prompt-insights/history/data/messages.js makes it."""
    names = "key", "sessionRevision", "at", "role", "turn", "anchor", "byte"
    return {**{name: row[name] for name in names if name in row}, "limit": 1}


@accounts("grok-default", "claude-default")
def the_totals_are_of_the_sessions_that_the_filters_let_through(home):
    claude(home, 1, "/app", 1000, user("quick green apple"), reply("quick green apple"), user("quick green apple"),
           user("pear"))
    claude(home, 2, "/app/web", 2000, user("quick apple"))
    grok = home.config("grok-default") / f"agent-host/sessions/{ID}/meta.json"
    home.write(grok, {"sessionId": ID, "title": "quick green apple", "workspacePaths": ["/app"]})
    assert home.ask("insights", view="prompts")["code"] == "upgrade"
    home.refresh(stage="main")

    every = sessions(home)
    assert every["counts"] == {"projects": 2, "sessions": 3, "prompts": 4}
    assert every["tools"] == {"claude": {"sessions": 2, "prompts": 4}, "grok": {"sessions": 1, "prompts": 0}}
    assert [row["time"] for row in every["rows"]] == [2000, 1000, 0]
    # Nothing can export the replies of Grok here.
    assert every["coverage"] == {"stale": 1, "unordered": 0, "withoutReplies": 1, "titleOnly": 1}
    for scope, count in (
        ({"from": 1000, "to": 2000}, 3), ({"from": 1001}, 1), ({"to": 1000}, 0), ({"to": 5000}, 4),
        ({"projects": ["/app"]}, 3), ({"projects": []}, 4), ({"projects": ["/app/web"]}, 1),
        ({"projects": ["/app", "/app/web", "/gone"]}, 4),
        ({"projects": ["/gone"]}, 0), ({"tool": "claude"}, 4), ({"tool": "grok"}, 0), ({"tool": "codex"}, 0),
        ({"q": "quic app"}, 3), ({"q": '"green apple"'}, 2), ({"q": "APPLE tool:claude"}, 0), ({"q": "!!!"}, 0),
        ({"q": " "}, 4), ({"q": "apple", "projects": ["/app"], "from": 1000}, 2),
    ):
        found = prompts(home, **scope)
        assert found["counts"]["prompts"] == len(found["rows"]) == count, (scope, found)
        sessions(home, **scope)
    hit, = sessions(home, q='"green apple"')["rows"]
    assert (hit["at"], hit["matched"], hit["prompts"], hit["messages"]) == (0, 2, 3, 4)
    for scope in ({"from": 5, "to": 5}, {"q": 1}, {"projects": "/app"}, {"from": "1"}, {"cursor": {}},
                  {"cursor": {"revision": every["revision"], "offset": 1, "scope": "x"}}):
        assert home.ask("insights", view="prompts", **scope)["code"] == "invalid", scope
    assert home.ask("insights", view="other")["code"] == "invalid"


@accounts("claude-default", "codex-regular")
def a_filter_finds_the_turn_and_its_text(home):
    home.codex("codex-regular", ID, *({"type": "event_msg", "payload": {"type": "user_message", "message": text}}
                                      for text in ("first", "next café")))
    text = "x" * 65535 + "🐦 bold " + "馬" * 500
    claude(home, 1, "/app", 1000, user(text))
    prefix = "Check the instruction in this document. " * 8
    claude(home, 2, "/app", 2000, user(prefix + "overuse of bold fonts\nin the summary"), user("… overuse AND bold"))
    home.refresh()
    hit, = prompts(home, q="cafe")["rows"]
    assert (hit["tool"], hit["at"], hit["byte"]) == ("codex", 1, 5)
    hit, = prompts(home, q="BOL", projects=["/app"], to=1001)["rows"]
    assert (hit["byte"], hit["excerptAt"], len(hit["excerpt"])) == (65540, 81, 220)
    assert "🐦 bold 馬" in hit["excerpt"]
    hit, = prompts(home, q="overuse of bold fonts")["rows"]
    assert hit["byte"] == len(prefix) and "overuse of bold fonts\nin" in hit["excerpt"]
    assert prompts(home, q='"overuse AND bold"')["rows"][0]["excerptAt"] == 2


@accounts("claude-default")
def a_page_continues_only_the_same_list(home):
    for number in 1, 2:
        claude(home, number, "/app", 1000, *[user("Repeat")] * 31)
    home.refresh()
    request = {"view": "prompts", "q": "rep", "limit": 500}
    first = home.run("insights", **request)
    rows = pages(home, **request)
    assert len(first["rows"]) == 30 and len(rows) == 62
    assert [row["at"] for row in rows] == [*range(31)] * 2 and rows[0]["key"] < rows[31]["key"]
    assert rows[0]["anchor"] == rows[1]["anchor"] and len({row["turn"] for row in rows}) == 62
    following = {**request, "cursor": first["next"]}
    moved = {**first["next"], "offset": 1}
    for change in {"cursor": moved}, {"projects": ["/app"]}, {"view": "sessions"}, {"q": "repeat"}:
        assert home.ask("insights", **{**following, **change})["code"] == "invalid", change
    assert "code" not in home.ask("insights", **following, revision=first["revision"])
    claude(home, 3, "/other", 3000, user("repeat"))
    home.refresh()
    assert home.ask("insights", **following)["code"] == "changed"
    assert home.ask("insights", **request, revision=first["revision"])["code"] == "changed"


@accounts("claude-default")
def a_page_has_a_size_limit(home):
    claude(home, 1, "/app", 2000, *[user("\x01" * 300)] * 40)
    claude(home, 2, "x" * 65536, 1000, user("too large"))
    home.refresh()
    seen, cursor = 0, None
    while seen < 40:
        page = home.ask("insights", view="prompts", cursor=cursor)
        assert 0 < len(page["rows"]) < 30
        assert [row["at"] for row in page["rows"]] == [*range(seen, seen + len(page["rows"]))]
        seen += len(page["rows"])
        cursor = page["next"]
    assert home.ask("insights", view="prompts", cursor=cursor)["code"] == "oversized"


@accounts("claude-default")
def one_message_opens_whole_and_only_while_it_is_the_same(home):
    text = "\n  line\t\"\\🐦" * 11000 + "🐦 bold"

    def write(text, title="Project", sid="target"):
        home.claude("claude-default", ID, title, reply("Reply"), user(text, uuid=sid), user("Last"))
        assert home.refresh()["changed"]

    write(text)
    prompt, = prompts(home, q="bold")["rows"]
    hit, = home.query("bold")
    assert target(hit) == target(prompt) and hit["at"] == 2 and hit["byte"] == len(text.encode()) - 4
    late = home.run("read", **target(hit))
    last, = late["messages"]
    assert last["end"] == last["total"] == len(text.encode()) and last["text"].endswith("🐦 bold")
    assert (late["messageCount"], late["promptCount"], late["ordered"], late["stale"]) == (4, 3, True, False)
    assert last["origin"] == hit["key"]
    earlier = home.run("read", **target(hit), cursor=late["prev"])
    assert earlier["messages"][0]["end"] == last["start"]
    # Copy reads larger parts, and each has to follow the last one.
    for copy in False, True:
        request = {**target(hit), "single": True, "byte": 0, "copy": copy}
        copied, cursor = "", None
        while True:
            page = home.run("read", **request, cursor=cursor)
            message, = page["messages"]
            assert message["start"] == len(copied.encode()) and all(message[name] == hit[name] for name in
                                                                    ("at", "role", "turn", "anchor"))
            copied += message["text"]
            cursor = page["next"]
            if not cursor:
                break
            for change in {"turn": "x"}, {"anchor": "x"}, {"byte": 1}, {"cursor": {**cursor, "byte": 1}}, {"limit": 2}:
                assert refuses(home, **{**request, "cursor": cursor, **change}) == ("byte" not in change), change
        assert copied == text
    for change in ({"at": 1}, {"at": 9}, {"role": "assistant"}, {"turn": "x"}, {"anchor": "x"}, {"offset": 9},
                   {"sessionRevision": None}, {"byte": -1}, {"copy": True}, {"cursor": {"offset": 1}},
                   {"key": "live:1"}):
        assert refuses(home, **{**target(hit), **change}), change
    write(text, title="Renamed")
    assert refuses(home, **target(hit))
    hit, = home.query("bold")
    write(text, sid="other")
    assert refuses(home, **target(hit))


@accounts("claude-default")
def a_copy_has_a_limit(home):
    size = 1024 * 1024
    home.claude("claude-default", ID, "Large", user("needle " + "\x01" * (8 * size - 7)),
                user("beyond" + "x" * 8 * size))
    home.refresh()
    for word, whole in ("needle", True), ("beyond", False):
        hit, = prompts(home, q=word)["rows"]
        request = {**target(hit), "single": True, "copy": True}
        page = home.ask("read", **request)
        assert ("error" not in page) == whole
        assert not whole or page["messages"][0]["end"] == size and home.run("read", **request, cursor=page["next"])


@accounts("claude-default")
def a_session_opens_at_each_message(home):
    home.claude("claude-default", ID, "Project", reply("Reply"), user("first prompt", uuid="again"), user("Last"))
    home.refresh()
    title, = home.query("project")
    row, = sessions(home)["rows"]
    assert title["sessionRevision"] == row["sessionRevision"] and "turn" not in title
    request = {"key": row["key"], "sessionRevision": row["sessionRevision"], "limit": 1}
    shown = [home.run("read", **request, offset=at)["messages"][0] for at in range(4)]
    assert [message["text"] for message in shown] == ["first prompt", "Reply", "first prompt", "Last"]
    assert shown[0]["anchor"] == shown[2]["anchor"] and shown[0]["turn"] != shown[2]["turn"]
    middle = home.run("read", **request, offset=2)
    for edge, at in ("prev", 1), ("next", 3):
        assert home.run("read", **request, offset=2, cursor=middle[edge])["messages"][0]["at"] == at
        assert refuses(home, **request, offset=2, cursor={**middle[edge], "offset": 0})
    assert refuses(home, **request, offset=4)


def meta(sid, **fields):
    return {"type": "session_meta", "payload": {"id": sid, "cwd": "/project", "source": "cli", **fields}}


def prompt(turn, text="Keep going"):
    return {"type": "event_msg", "payload": {"type": "user_message", "id": turn, "message": text}}


def codex(home, name, *records):
    return home.write(home.config("codex-regular") / f"sessions/{name}.jsonl", *records)


def origins(home, sid):
    """The ID of the session that each prompt was first written in, as the list and the session say it."""
    row, = [row for row in sessions(home)["rows"] if row["id"] == sid]
    listed = [prompt["origin"] for prompt in prompts(home)["rows"] if prompt["id"] == sid]
    messages = home.run("read", key=row["key"], sessionRevision=row["sessionRevision"])["messages"]
    assert listed == [message["origin"] for message in messages]
    return [origin and origin.partition(":")[2] for origin in listed]


@accounts("codex-regular")
def a_fork_names_the_session_of_each_prompt(home):
    leaf = "01942906-c44c-7501-90cb-a471bc665c92"
    codex(home, "a", meta(ID), prompt("a"))
    other = codex(home, "b", meta(THIRD), prompt("a"))
    codex(home, "c", meta(SECOND), meta(ID), prompt("a"), prompt(""), prompt("own"))
    codex(home, "d", meta(leaf, forked_from_id=SECOND), prompt("a"))
    home.refresh()
    assert origins(home, ID) == [ID] and origins(home, SECOND) == [ID, None, None] and origins(home, leaf) == [ID]
    codex(home, "c", meta(SECOND), meta(THIRD), prompt("a"))
    home.refresh()
    assert origins(home, leaf) == [THIRD]
    other.unlink()
    home.refresh()
    assert origins(home, leaf) == origins(home, SECOND) == [None]
    # The same ID with another text is another message.
    codex(home, "b", meta(THIRD), prompt("a", "Changed"))
    home.refresh()
    assert origins(home, leaf) == [None]
    codex(home, "c", meta(SECOND), meta(leaf), prompt("a"))
    home.refresh()
    assert origins(home, leaf) == origins(home, SECOND) == [None]
    codex(home, "d", meta(leaf, forked_from_id="none"), prompt("a"))
    home.refresh()
    assert origins(home, leaf) == [None]


@accounts("claude-default")
def a_fork_of_claude_names_its_parent(home):
    home.claude("claude-default", ID, "Parent", user("same", uuid="one"))
    home.claude("claude-default", SECOND, "Fork", user("same", uuid="one", sessionId=ID), user("same", uuid="two"))
    home.refresh()
    found = {(row["id"], row["at"]): row["origin"] for row in prompts(home, q="same")["rows"]}
    assert found == {(ID, 1): f"claude-default:{ID}", (SECOND, 1): f"claude-default:{ID}", (SECOND, 2): None}


@accounts("codex-regular")
def files_that_disagree_have_no_certain_order(home):
    def ordered():
        home.refresh()
        page = sessions(home)
        row, = page["rows"]
        assert page["coverage"]["unordered"] == (not row["ordered"])
        assert home.run("read", key=row["key"], sessionRevision=row["sessionRevision"])["ordered"] == row["ordered"]
        return row["ordered"], row["prompts"]

    codex(home, "a", meta(ID), prompt("a"), prompt("b"))
    codex(home, "b", meta(ID), prompt("b"), prompt("a"))
    assert ordered() == (False, 2)
    codex(home, "b", meta(ID), prompt("a"), prompt("b", "Different"))
    assert ordered() == (False, 2)
    codex(home, "b", meta(ID), prompt("a"), prompt("b"), prompt("c"))
    assert ordered() == (True, 3)


@accounts("claude-default", "codex-regular")
def a_session_whose_file_fails_is_out_of_date(home):
    def stale():
        page = sessions(home)
        assert page["coverage"]["stale"] == sum(row["stale"] for row in page["rows"])
        return sorted(row["id"] for row in page["rows"] if row["stale"])

    log = home.claude("claude-default", ID, "Plan")
    codex(home, "a", meta(SECOND), prompt("a"))
    codex(home, "b", meta(THIRD), prompt("b"))
    titles = home.write(home.config("codex-regular") / "session_index.jsonl", {"id": SECOND, "thread_name": "Title"})
    home.refresh()
    hit, = prompts(home, tool="claude")["rows"]
    assert not stale()
    for path, expected in (log, [ID]), (titles, [SECOND, THIRD]), (titles.parent / "sessions", [SECOND, THIRD]):
        mode = path.stat().st_mode & 0o777
        path.chmod(0)
        assert home.refresh()["changed"] and stale() == expected
        home.refresh(stage="exports")
        assert stale() == expected and not home.refresh()["changed"]
        # What was read before still opens, and says so.
        assert home.run("read", **target(hit))["stale"] == (path == log)
        path.chmod(mode)
        assert home.refresh()["changed"] and not stale()
        assert not home.run("read", **target(hit))["stale"]
    # An edit can keep the size and the time.
    info = log.stat()
    log.chmod(0)
    home.refresh()
    log.chmod(0o600)
    log.write_text(log.read_text().replace("first prompt", "other prompt"))
    os.utime(log, ns=(info.st_atime_ns, info.st_mtime_ns))
    home.refresh()
    assert prompts(home, tool="claude")["rows"][0]["excerpt"] == "other prompt" and not stale()
    assert refuses(home, **target(hit))


@accounts("grok-default")
def grok_says_what_its_export_lacks(home):
    folder = home.config("grok-default")

    def write(title):
        home.write(folder / f"agent-host/sessions/{ID}/meta.json",
                   {"sessionId": ID, "workspacePaths": ["/project"], "title": title})

    def state():
        row, = sessions(home)["rows"]
        return row["prompts"], row["messages"], row["ordered"], row["stale"]

    def exports(text, code=0):
        home.program("grok", f"/bin/cat <<'END'\n{text}\nEND\nexit {code}")

    write("First")
    home.write(folder / "sessions/%2Fproject/prompt_history.jsonl",
               *({"session_id": ID, "prompt": text, "is_bash": False} for text in ("First", "Follow up")))
    exports("## User\nFirst\n## Assistant\nReply")
    assert home.refresh(stage="main")["more"] and state() == (2, 2, True, True)
    home.refresh()
    assert state() == (2, 3, False, False)
    exports("## User\nFirst\n## Assistant\nReply\n## User\nFollow up")
    write("Complete")
    home.refresh()
    assert state() == (2, 3, True, False)
    exports("## User\nFollow up\n## User\nFirst")
    write("Other order")
    home.refresh()
    assert state() == (2, 2, False, False)
    exports("", 2)
    write("Later")
    assert home.refresh()["warnings"] and state() == (2, 2, False, True)
    assert not home.refresh()["changed"]
    exports("## User\nFirst\n## Assistant\nRecovered")
    assert home.refresh()["changed"] and state() == (2, 3, False, False)


if __name__ == "__main__":
    check(the_totals_are_of_the_sessions_that_the_filters_let_through, a_filter_finds_the_turn_and_its_text,
          a_page_continues_only_the_same_list, a_page_has_a_size_limit,
          one_message_opens_whole_and_only_while_it_is_the_same, a_copy_has_a_limit, a_session_opens_at_each_message,
          a_fork_names_the_session_of_each_prompt, a_fork_of_claude_names_its_parent,
          files_that_disagree_have_no_certain_order, a_session_whose_file_fails_is_out_of_date,
          grok_says_what_its_export_lacks)
