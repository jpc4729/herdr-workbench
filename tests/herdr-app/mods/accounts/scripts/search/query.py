"""Which sessions a search finds, their order and their counts."""

import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, THIRD, accounts, check


def user(content, **fields):
    return {"type": "user", "message": {"content": content}, **fields}


def assistant(content):
    return {"type": "assistant", "message": {"content": content}}


@accounts("claude-default", "claude-regular", "claude-team1")
def roles_prefixes_phrases_ranks_counts_and_pages(home):
    home.claude(
        "claude-team1", ID, "Zulu",
        assistant([{"type": "text", "text": "quick response"}, {"type": "tool_use", "text": "excluded"}]),
        user([{"type": "text", "text": "Quick green apple"}, {"type": "tool_result", "content": "excluded"}]),
        user("excluded", isMeta=True), user("excluded", isCompactSummary=True), user("<task-notification>excluded"),
        user("another quick selection"))
    home.claude("claude-default", ID, "Quick selection")
    home.claude("claude-regular", SECOND, "Alpha")
    assert home.refresh()["changed"]
    assert not home.refresh()["changed"]
    rows = home.query("qui")
    assert [row["profile"] for row in rows] == ["claude-default", "claude-team1"]
    hit = rows[1]
    assert (hit["at"], hit["role"], hit["count"]) == (2, "user", 3)
    assert "Quick green apple" in hit["excerpt"]
    assert home.query("ai:quick")[0]["count"] == 1
    assert home.query("you:")[0]["role"] == "user"
    assert home.query('you:"green apple"')[0]["count"] == 1
    for nothing in '"quick apple"', "excluded", "tool:codex", "repo:nosuchfolder":
        assert not home.query(nothing), nothing
    cwd = str(home.root)
    assert len(home.query(f'repo:"{cwd}/"')) == len(home.query(f'repo:"{cwd[:-1]}"')) == 3
    assert not home.query(f'repo:"{cwd[:-1]}/"')
    assert len(home.query("after:7000d tool:claude is:saved")) == 3
    for odd in "after:d", "after:99999999999d", "is:other", "a:b", '"', '""', ":", "tool:", "-quick", "qui* NOT x", \
            "café's":
        home.query(odd)
    page = home.run("query", q="", sort="name", limit=1, offset=1)
    assert page["rows"][0]["name"] == "Quick selection" and page["more"]
    for sort in "best", "recent", "oldest", "name", "other":
        home.query("quick", sort=sort)

    read = home.run("read", key=hit["key"], at=hit["at"], limit=2)
    assert read["offset"] == 1 and read["more"]
    assert read["messages"][1] == {"at": 2, "text": "Quick green apple", "role": "user"}
    tail = home.run("read", key=hit["key"], offset=3)
    assert tail["messages"][0]["text"] == "another quick selection" and not tail["more"]
    assert home.run("read", key=hit["key"], cursor={"offset": 4})["prev"] == {"offset": 3, "byte": 0, "reverse": True}
    prompts = home.run("read", key=hit["key"], prompts=True, offset=1, limit=1)
    assert prompts["messages"][0]["at"] == 2 and prompts["more"]


@accounts("claude-default")
def a_page_shows_when_the_rows_moved(home):
    first = home.claude("claude-default", ID, "Alpha")
    home.claude("claude-default", SECOND, "Bravo")
    home.refresh()

    def revision(offset):
        return home.run("query", sort="name", limit=1, offset=offset)["revision"]

    before = revision(0)
    assert revision(1) == before
    first.unlink()
    home.refresh()
    assert revision(1) != before


@accounts("claude-default", "claude-team1")
def recent_sessions_go_by_the_later_of_close_and_last_message(home):
    folder = home.root / "worktree"
    folder.mkdir()
    for sid, name in (ID, "Alpha"), (SECOND, "Bravo"):
        home.claude("claude-default", sid, name)
    home.write(home.config("claude-team1") / f"projects/test/{THIRD}.jsonl",
               user("Charlie", cwd=str(folder), sessionId=THIRD))
    home.refresh()
    folder.rmdir()
    alpha, bravo = f"claude-default:{ID}", f"claude-default:{SECOND}"
    late = 4_000_000_000_000

    def closed(limit, times):
        return home.run("query", q="is:saved", sort="closed", limit=limit, closed=times)

    # Alpha got a message after its terminal closed, so its close does not count.
    first = closed(1, {alpha: 1, bravo: late})
    assert (first["rows"][0]["key"], first["rows"][0]["closed"], first["more"]) == (bravo, late, True)
    assert closed(1, {alpha: late, bravo: 1})["rows"][0]["key"] == alpha
    rows = closed(9, {alpha: 1})["rows"]
    times = [row["time"] for row in rows]
    assert len(times) == 3 and times == sorted(times, reverse=True)
    assert all(row.get("gone", False) == (row["cwd"] == str(folder)) for row in rows)
    # `after:` goes by the same time as the order.
    for time, found in (1, 0), (late, 1):
        assert home.run("query", q="after:0d", closed={alpha: time})["counts"]["all"] == found
    # Other searches do not look at the folders.
    assert not any("gone" in row or "closed" in row for row in home.query())


@accounts("claude-default")
def a_title_match_keeps_its_rank_and_opens_the_message(home):
    home.claude("claude-default", ID, "Bold typography", assistant("avoid bold headings"))
    home.claude("claude-default", SECOND, "Design", user("bold text"))
    home.refresh()
    hit = home.query("bold")[0]
    assert (hit["name"], hit["at"], hit["role"]) == ("Bold typography", 1, "assistant")
    assert hit["excerpt"] == "avoid bold headings" and hit["anchor"]


@accounts("claude-default")
def an_excerpt_shows_the_first_term_of_a_long_message(home):
    home.claude("claude-default", ID, "Long", user("é" * 400 + " tail\nCAFÉ-plan with " + "x" * 400 + " needle"),
                assistant("needle " + "y" * 400), assistant("short\nneedle"))
    home.refresh()
    for words in "needle", "cafe needle", "needle cafe", '"cafe plan"', "you:", "ai:needle":
        row, = home.query(words)
        assert 0 < len(row["excerpt"]) <= 220
    row, = home.query("cafe")
    assert "CAFÉ-plan" in row["excerpt"] and row["excerpt"].startswith("…")
    assert ("é" * 400 + " tail\nCAFÉ-plan").encode()[row["byte"]:].decode() == "CAFÉ-plan"


@accounts("claude-default", "claude-team1")
def a_terminal_joins_its_session_and_counts_by_state(home):
    log = home.claude("claude-team1", ID, "Same")
    home.claude("claude-default", ID, "Same")
    cwd = str(home.root)
    home.write(home.config("claude-team1") / "sessions/42.json", {"pid": 42, "sessionId": ID, "cwd": cwd})
    pane = {"pid": 42, "tool": "claude", "name": "Same", "cwd": cwd, "terminal": "studio/t2", "time": 1,
            "state": "blocked"}
    assert home.run("identify", live=[pane])["live"][0]["profile"] == "claude-team1"
    home.refresh()
    page = home.run("query", state="blocked", live=[pane], limit=1)
    row = page["rows"][0]
    assert page["counts"] == {"all": 2, "blocked": 1, "completed": 0, "running": 0, "idle": 0}
    assert (row["profile"], row["terminal"]) == ("claude-team1", "studio/t2")
    # A new name of the terminal does not hide that the saved title matches.
    late = dict(pane, time=4_000_000_000_000, name="Terminal label")
    for title in "Same", "Terminal label":
        found = home.query(title, state="blocked", live=[late])[0]
        assert (found["name"], found["terminal"], found["time"]) == (title, "studio/t2", late["time"])
        assert found["savedTime"] == row["time"]
    assert home.query("is:saved", live=[pane])[0]["profile"] == "claude-default"
    assert not home.query("is:running", live=[pane])
    # A profile in the request proves nothing.
    other = dict(pane, pid=43, state="running", profile="claude-team1", id=ID)
    assert home.query("is:running", live=[other])[0]["profile"] == ""
    same = [{"tool": "claude", "name": "Review", "terminal": terminal, "state": "running", "cwd": cwd}
            for terminal, cwd in (("t3", "/src/project/fix"), ("t4", "/src/other/fix"))]
    targeted = home.run("query", q="is:running tool:claude repo:project", live=same)
    assert targeted["rows"][0]["terminal"] == "t3" and targeted["counts"]["all"] == 1
    assert home.run("query", live=[None, 4, [], {}, {"terminal": 1}])["counts"]["all"] == 2
    log.unlink()
    assert "error" in home.ask("validate", key=row["key"])


@accounts("claude-default")
def titles_match_without_accents_as_messages_do(home):
    home.claude("claude-default", ID, "Café plan")
    home.refresh()
    for words in "cafe", "CAFÉ pl", '"cafe plan"':
        assert len(home.query(words)) == 1, words
    assert not home.query('"cafe pl"')
    pane = {"tool": "claude", "name": "Résumé", "terminal": "t1", "state": "running", "cwd": "/src"}
    assert home.query("resume", live=[pane])[0]["terminal"] == "t1"
    # An accent can be a character of its own.
    for words, name in ("re\u0301sume\u0301", "Résumé"), ("\u0130stanbul", "Istanbul"):
        assert home.query(words, live=[{**pane, "name": name}]), words
    # A title that ends in half of an emoji stops no search.
    assert len(home.query("cafe", live=[{**pane, "name": "Half \ud83d"}])) == 1


@accounts("claude-default")
def two_terminals_on_one_session_keep_their_own_rows(home):
    home.claude("claude-default", ID, "Shared")
    cwd = str(home.root)
    live = []
    for pid, state in (41, "blocked"), (42, "running"):
        home.write(home.config("claude-default") / f"sessions/{pid}.json", {"pid": pid, "sessionId": ID, "cwd": cwd})
        live.append({"pid": pid, "tool": "claude", "name": "Shared", "cwd": cwd, "terminal": f"t{pid}", "state": state})
    home.refresh()
    page = home.run("query", live=live)
    assert page["counts"] == {"all": 2, "blocked": 1, "completed": 0, "running": 1, "idle": 0}


@accounts("claude-default")
def an_empty_or_unknown_request_is_safe(home):
    assert home.run("query")["rows"] == []
    assert "error" in home.ask("read", key="claude-default:" + ID)
    assert "error" in home.ask("validate", key="claude-default:" + ID)
    assert "error" in home.ask("nothing")
    home.claude("claude-default", ID, "Chat")
    home.refresh()
    shutil.rmtree(home.cache)
    assert home.run("query")["rows"] == []


if __name__ == "__main__":
    check(roles_prefixes_phrases_ranks_counts_and_pages, a_page_shows_when_the_rows_moved,
          recent_sessions_go_by_the_later_of_close_and_last_message,
          a_title_match_keeps_its_rank_and_opens_the_message, an_excerpt_shows_the_first_term_of_a_long_message,
          a_terminal_joins_its_session_and_counts_by_state, titles_match_without_accents_as_messages_do,
          two_terminals_on_one_session_keep_their_own_rows, an_empty_or_unknown_request_is_safe)
