"""What a refresh keeps, and what a search sees meanwhile, when files are written, unreadable or gone."""

import json
import os
import shutil
import sys
from contextlib import closing
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE / "support"), str(HERE)]
from agy import log_path, step, summaries
from home import ID, SCRIPTS, SECOND, accounts, install

sys.dont_write_bytecode = True
sys.path.insert(0, str(SCRIPTS))
from search_index import antigravity, database, files, grok, logs, query, scan, store
from search_index.files import sqlite_uri

USER = {"type": "user", "message": {"content": "more"}}


def refresh(home):
    # Never find a real `grok`.
    with patch.dict(os.environ, home.environment):
        return scan.refresh(str(home.root), str(home.cache), home.ready(), None)


def names(home, **request):
    return sorted(row["name"] for row in home.query(**request))


@accounts("claude-default")
def a_search_never_sees_half_a_refresh(home):
    log = home.claude("claude-default", ID, "Alpha")
    home.claude("claude-default", SECOND, "Other")
    rebuild = store.rebuild

    def during(*arguments):
        rebuild(*arguments)
        assert [row["name"] for row in home.query("alpha")] == expected
        assert home.ask("insights", view="prompts").get("code") == code

    # The first refresh shows nothing until all of it is there.
    home.query()
    expected = []
    code = "upgrade"
    with patch.object(store, "rebuild", during):
        refresh(home)
    expected = ["Alpha"]
    code = None
    with closing(database.reader(str(home.cache))) as reader:
        home.write(log, log.read_text().replace("Alpha", "Beta"))
        with patch.object(store, "rebuild", during):
            assert refresh(home)["changed"]
        # A search that began before keeps the index that it opened.
        assert query.search(reader, {"q": "alpha"}, [])["counts"]["all"] == 1
    assert not home.query("alpha") and len(home.query("beta")) == 1

    def fail(*arguments):
        rebuild(*arguments)
        raise OSError

    home.append(log, {"type": "custom-title", "customTitle": "Third"})
    with patch.object(store, "rebuild", fail):
        assert refresh(home) == {"changed": True, "more": False,
                                 "warnings": ["Could not read all claude-default sessions."]}
    assert len(home.query("beta")) == 1
    assert home.refresh()["changed"] and len(home.query("third")) == 1


@accounts("claude-default")
def a_refresh_reads_only_what_is_new(home):
    log = home.claude("claude-default", ID, "First", USER, {"type": "tool", "data": "x" * 70000})
    assert home.refresh()["changed"]
    with patch.object(logs, "open_file", side_effect=AssertionError("It opened a file that did not change")):
        assert not refresh(home)["changed"]
    home.append(log, USER)
    with patch.object(logs, "row", wraps=logs.row) as parsed:
        assert refresh(home)["changed"] and parsed.call_count == 1


@accounts("claude-default", "codex-regular")
def an_account_with_another_folder_starts_again(home):
    home.claude("claude-default", ID, "zebratoken99")
    home.refresh()
    ready = home.ready()
    ready["claude-default"] = str(home.write("other/projects/x/y").parents[2])
    with closing(database.reader(str(home.cache))) as db:
        database.show_only(db, ready)
        assert not query.search(db, {"q": ""}, [])["rows"], "It showed an account whose folder changed"
    assert scan.refresh(str(home.root), str(home.cache), ready, None)["changed"]
    assert not any(b"zebratoken99" in file.read_bytes() for file in home.cache.glob("*sqlite3*"))


@accounts("claude-default")
def a_connected_account_shows_its_history_without_a_read(home):
    home.claude("claude-default", ID, "Kept")
    home.refresh()
    marker = home.config("claude-default").parent / ".removed"
    home.private(marker, "")
    assert not home.refresh()["changed"] and not home.query()
    marker.unlink()
    with patch.object(logs, "open_file", side_effect=AssertionError("It read the log again")):
        assert not refresh(home)["changed"]
    assert len(home.query("kept")) == 1
    # What was deleted while the account was away does not come back with it.
    other = home.claude("claude-default", SECOND, "Lost")
    home.refresh()
    home.private(marker, "")
    other.unlink()
    home.refresh()
    marker.unlink()
    home.refresh()
    assert names(home) == ["Kept"]


@accounts("claude-default", "codex-default", "agy-default", "grok-default")
def a_file_that_is_written_during_a_refresh_is_found(home):
    said = step("USER_INPUT", "USER_EXPLICIT", "early words")
    prompt = {"session_id": ID, "prompt": "early words", "is_bash": False}
    event = {"type": "event_msg", "payload": {"type": "user_message", "message": "early words"}}
    meta = "accounts/grok-default/.grok/agent-host/sessions"
    logs_of = {
        logs: [(home.claude("claude-default", ID, "Claude", {**USER, "message": {"content": "early words"}}), USER),
               (home.codex("codex-default", ID, event), json.loads(json.dumps(event).replace("early words", "more")))],
        antigravity: [(home.write(log_path(summaries(home, (ID, "Agy", 0, ["file:///repo"])), ID), said),
                       {**said, "content": "more"})],
        grok: [(home.write("accounts/grok-default/.grok/sessions/%2Fsrc/prompt_history.jsonl", prompt),
                {**prompt, "prompt": "more"})],
    }
    title = home.write(f"{meta}/{SECOND}/meta.json", {"sessionId": SECOND, "title": "early words"})
    home.program("grok", "exit 1")

    def written(reader):
        inventory = reader.inventory

        def late(tool, config):
            found = inventory(tool, config)
            for path, record in logs_of[reader]:
                home.append(path, record)
            if reader is grok:
                home.write(title, {"sessionId": SECOND, "title": "early words, later"})
            return found
        return patch.object(reader, "inventory", late)

    home.query()  # This makes the folder of the index.
    with written(logs), written(antigravity), written(grok):
        warnings = refresh(home)["warnings"]
    assert warnings == ["Some grok history is unavailable."], warnings  # The program gives no reply.
    assert len(home.query("early")) == 5
    home.refresh()
    assert len(home.query("you:more")) == 4 and len(home.query("later")) == 1


@accounts("agy-default")
def half_of_a_write_is_not_read(home):
    path = summaries(home, (ID, "One", 0, ["file:///repo"])) / antigravity.SUMMARIES
    home.refresh()
    path.unlink()
    summaries(home, (SECOND, "Two", 0, ["file:///repo"]))

    # SQLite reads the database without a lock, and Antigravity writes in it at the same time.
    with patch.object(antigravity, "sqlite_uri", lambda *arguments: (os.utime(path), sqlite_uri(*arguments))[1]):
        assert refresh(home)["warnings"] == ["Some agy history is unavailable."] and names(home) == ["One"]
    assert home.refresh()["warnings"] == [] and names(home) == ["Two"]


@accounts("claude-default", "grok-default")
def a_first_refresh_for_the_replies_reads_all(home):
    home.claude("claude-default", ID, "Walrus")
    home.refresh(stage="exports")
    assert names(home) == ["Walrus"]


@accounts("claude-default", "codex-default")
def an_unreadable_file_after_a_new_sign_in_hides_nothing(home):
    bad = home.claude("claude-default", ID, "Bad")
    home.claude("claude-default", SECOND, "Good")
    home.refresh()
    ready = home.config("claude-default").parent / ".ready"
    ready.unlink()
    home.refresh()
    assert not home.query()
    bad.chmod(0)
    home.private(ready, "")
    for _ in range(2):
        assert home.refresh()["warnings"] == ["A claude-default file is unavailable."]
        assert names(home) == ["Bad", "Good"]
    stale = {row["name"]: row["stale"] for row in home.run("insights", view="sessions")["rows"]}
    assert stale == {"Bad": True, "Good": False}


@accounts("claude-default", "claude-team1")
def a_search_of_other_accounts_works_while_one_goes(home):
    home.claude("claude-default", ID, "Walrus")
    home.claude("claude-team1", SECOND, "Walrus of the team")
    home.refresh()
    folder = home.config("claude-team1").parent
    seen = []

    def during(function):
        def call(*arguments):
            result = function(*arguments)
            seen.append(names(home, q="walrus"))
            assert "error" in home.ask("read", key="claude-team1:" + SECOND)
            return result
        return call

    # Its marker is gone, it was removed, and its folder is gone.
    for change in (lambda: (folder / ".ready").unlink(), lambda: home.private(folder / ".removed", ""),
                   lambda: shutil.rmtree(folder)):
        change()
        assert names(home, q="walrus") == ["Walrus"]
        with patch.object(scan.Account, "keep", during(scan.Account.keep)), \
                patch.object(store, "index_words", during(store.index_words)):
            refresh(home)
        assert names(home, q="walrus") == ["Walrus"]
    assert seen == [["Walrus"]] * 3


@accounts("claude-default")
def no_word_of_a_deleted_text_stays(home):
    words = [f"zebra{number}token" for number in range(400)]
    logs_of = [home.claude("claude-default", sid, "Chat " + sid[-1],
                           *({"type": "user", "message": {"content": word}} for word in words[part::2]))
               for part, sid in enumerate((ID, SECOND))]

    def kept():
        """The words in the word index, and those in any file."""
        data = b"".join(file.read_bytes() for file in home.cache.glob("sessions.sqlite3*"))
        with home.tables() as db:
            db.execute("CREATE VIRTUAL TABLE temp.found USING fts5vocab(main, docs, row)")
            found = {word for word, in db.execute("SELECT term FROM found")}
        return found.intersection(words), {word for word in words if word.encode() in data}

    home.refresh()
    assert kept()[0] == set(words)
    logs_of[0].unlink()
    # A message in the middle goes too.
    home.write(logs_of[1], logs_of[1].read_text().replace(words[201], "other"))
    home.refresh()
    assert kept() == (set(words[1::2]) - {words[201]},) * 2


@accounts("grok-default")
def a_linked_folder_that_is_away_keeps_its_replies(home):
    shutil.rmtree(home.config("grok-default"))
    disk = home.root / "disk"
    config = disk / "grok"
    config.mkdir(parents=True)
    config.chmod(0o700)
    home.private(config / "auth.json", "{}")
    home.private(home.config("grok-default").parent / ".linked", str(config))
    home.write(config / f"agent-host/sessions/{ID}/meta.json", {"sessionId": ID, "title": "Notes"})
    program = home.program("grok", "printf '## User\\nAsk\\n## Assistant\\nWalrus\\n'")
    home.refresh()
    assert len(home.query("ai:walrus")) == 1
    program.unlink()
    disk.rename(home.root / "away")
    for _ in range(2):
        home.refresh()
        assert not home.query()
    (home.root / "away").rename(disk)
    home.refresh()
    assert len(home.query("ai:walrus")) == 1
    # An empty folder is a deletion.
    shutil.rmtree(config / "agent-host")
    home.refresh()
    with home.tables() as db:
        assert not db.execute("SELECT key FROM exports UNION SELECT key FROM parts").fetchone()


@accounts("grok-default")
def nothing_asks_for_the_replies_of_a_removed_account(home):
    home.write(f"accounts/grok-default/.grok/agent-host/sessions/{ID}/meta.json", {"sessionId": ID, "title": "Notes"})
    program = home.program("grok", "exit 1")
    assert home.refresh(stage="main")["more"]
    home.private(home.config("grok-default").parent / ".removed", "")
    for _ in range(2):
        assert home.refresh(stage="main") == {"changed": False, "more": False, "warnings": []}
        program.unlink(missing_ok=True)


@accounts("grok-default")
def a_prompt_deleted_while_its_account_is_away_does_not_come_back(home):
    home.write(f"accounts/grok-default/.grok/agent-host/sessions/{ID}/meta.json",
               {"sessionId": ID, "title": "Notes", "workspacePaths": ["/src"]})
    log = home.write("accounts/grok-default/.grok/sessions/%2Fsrc/prompt_history.jsonl",
                     {"session_id": ID, "prompt": "walrus", "is_bash": False})
    home.refresh()
    marker = home.config("grok-default").parent / ".removed"
    home.private(marker, "")
    log.unlink()
    home.refresh()
    marker.unlink()
    home.refresh()
    assert names(home) == ["Notes"] and not home.query("walrus")


@accounts("claude-default", "claude-team1")
def an_account_behind_a_link_stops_no_other(home):
    home.claude("claude-default", ID, "Walrus")
    home.claude("claude-team1", SECOND, "Walrus of the team")
    folder = home.config("claude-team1")
    folder.rename(home.root / "team")
    (home.root / "link").symlink_to(home.root)
    home.private(folder.parent / ".linked", str(home.root / "link/team"))
    assert home.refresh()["warnings"] == ["Could not read all claude-team1 sessions."]
    assert names(home, q="walrus") == ["Walrus"]


@accounts("claude-default")
def a_file_can_have_a_large_number(home):
    mark_of = files.mark_of

    def large(info):
        values = {name: getattr(info, name) for name in dir(info) if name.startswith("st_")}
        return mark_of(SimpleNamespace(**{**values, "st_ino": (1 << 64) - 1}))

    home.claude("claude-default", ID, "Walrus")
    home.query()
    with patch.object(files, "mark_of", large):
        assert refresh(home)["changed"] and not refresh(home)["changed"]
    assert len(home.query("walrus")) == 1


if __name__ == "__main__":
    os.umask(0o077)
    for scenario in (
        a_search_never_sees_half_a_refresh, a_refresh_reads_only_what_is_new,
        an_account_with_another_folder_starts_again, a_connected_account_shows_its_history_without_a_read,
        a_file_that_is_written_during_a_refresh_is_found, half_of_a_write_is_not_read,
        a_first_refresh_for_the_replies_reads_all, an_unreadable_file_after_a_new_sign_in_hides_nothing,
        a_search_of_other_accounts_works_while_one_goes, no_word_of_a_deleted_text_stays,
        a_linked_folder_that_is_away_keeps_its_replies, nothing_asks_for_the_replies_of_a_removed_account,
        a_prompt_deleted_while_its_account_is_away_does_not_come_back, an_account_behind_a_link_stops_no_other,
        a_file_can_have_a_large_number,
    ):
        folder, home = install(scenario)
        with folder:
            scenario(home)
