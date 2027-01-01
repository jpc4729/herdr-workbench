"""The pages of one session lose and repeat no text."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, accounts, check


def check_pages(home, texts, at, prompts):
    home.write(home.config("claude-default") / f"projects/test/{ID}.jsonl", *(
        {"type": "assistant" if i % 2 else "user", "cwd": "/repo", "sessionId": ID, "message": {"content": text}}
        for i, text in enumerate(texts)))
    home.refresh()
    hit, = home.query("needle")
    assert hit["at"] == at
    request = {name: hit[name] for name in ("key", "at", "anchor", "byte")}
    center = home.run("read", **request, prompts=prompts)
    assert any(message["at"] == at and "needle" in message["text"] for message in center["messages"])
    pages = [center]
    for direction in "prev", "next":
        page = center
        while page.get(direction):
            assert len(pages) < 200, "The pages do not end"
            assert page["more"] == bool(page.get("next"))
            page = home.run("read", **request, prompts=prompts, cursor=page[direction])
            pages.insert(0 if direction == "prev" else len(pages), page)
    read = [""] * len(texts)
    for page in pages:
        assert page["messages"]
        for message in page["messages"]:
            assert not prompts or message["role"] == "user"
            read[message["at"]] += message["text"]
    assert read == ["" if prompts and i % 2 else text for i, text in enumerate(texts)]


@accounts("claude-default")
def large_messages_around_a_match(home):
    check_pages(home, [f"{i} " + "\x01" * 50_000 + (" needle" if i == 15 else "") for i in range(30)], 15, False)


@accounts("claude-default")
def one_huge_prompt_opens_on_the_match_and_cuts_no_character(home):
    pad = "\x01\x01\x01\x01🐦" * 160_000
    check_pages(home, ["first", "one", f"{pad} needle {pad}", "two", "last"], 2, True)


@accounts("claude-default")
def an_invalid_place_or_anchor_shows_no_text(home):
    home.claude("claude-default", ID, "Chat", {"type": "assistant", "message": {"content": "a reply"}})
    home.refresh()
    hit, = home.query("reply")
    request = {"key": hit["key"], "at": hit["at"]}
    assert home.ask("read", **request, anchor="wrong")["error"] == "The matching message changed. Search again."
    assert "error" in home.ask("read", key="claude-default:" + SECOND)
    for cursor in "bad", {"offset": -1}, {"offset": "1"}, {"offset": 9}, {"offset": 1 << 62}, {"offset": True}:
        home.run("read", **request, cursor=cursor)
    assert home.run("read", key="live:t1") == {"messages": [], "more": False, "offset": 0}


if __name__ == "__main__":
    check(large_messages_around_a_match, one_huge_prompt_opens_on_the_match_and_cuts_no_character,
          an_invalid_place_or_anchor_shows_no_text)
