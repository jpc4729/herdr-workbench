"""What a refresh keeps, changes and deletes in the private index."""

import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, accounts, check


def user(text, **fields):
    return {"type": "user", "message": {"content": text}, **fields}


def stored(home, word):
    return any(word.encode() in file.read_bytes() for file in home.cache.glob("*sqlite3*"))


@accounts("claude-default")
def an_edit_in_the_middle_with_new_lines_keeps_no_old_text(home):
    pad = {"type": "assistant", "message": {"content": "x" * 2000}}
    log = home.claude("claude-default", ID, "Chat", pad, user("secret"), pad)
    home.refresh()
    assert len(home.query("secret")) == 1
    home.write(log, log.read_text().replace("secret", "public"), user("next"))
    home.refresh()
    assert not home.query("secret")
    assert len(home.query("public")) == len(home.query("next")) == 1


@accounts("claude-default")
def a_log_can_grow_be_replaced_and_become_a_link(home):
    log = home.claude("claude-default", ID, "Before")
    home.refresh()
    assert home.cache.stat().st_mode & 0o777 == 0o700
    assert all(file.stat().st_mode & 0o077 == 0 for file in home.cache.rglob("*"))
    # The tool can be in the middle of a line.
    home.append(log, '{"type":"user","message"')
    home.refresh()
    home.append(log, ':{"content":"appended"}}\n')
    home.refresh()
    hit, = home.query("appended")
    assert hit["at"] == 1
    request = {"key": hit["key"], "at": 1, "anchor": hit["anchor"]}
    assert home.run("read", **request)["messages"][1]["text"] == "appended"
    home.claude("claude-default", ID, "After", user("different"))
    home.refresh()
    assert "error" in home.ask("read", **request)
    assert not home.query("appended") and home.query("after")[0]["key"] == hit["key"]
    outside = home.write("outside", user("linked"))
    log.unlink()
    log.symlink_to(outside)
    home.refresh()
    assert not home.query()
    log.unlink()
    os.link(outside, log)
    home.refresh()
    assert not home.query()
    home.cache.rename(home.root / "old")
    home.cache.symlink_to(home.root / "old")
    assert "error" in home.ask("refresh")


@accounts("claude-default")
def a_search_works_during_two_refreshes(home):
    home.claude("claude-default", ID, "Initial")
    home.refresh()
    home.claude("claude-default", SECOND, "Second", "{damaged record\n",
                *({"type": "assistant", "message": {"content": f"hit {i}"}} for i in range(2500)))
    with subprocess.Popen([*home.command(), '{"op":"refresh"}'], env=home.environment, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE) as other:
        assert len(home.query()) in (1, 2)
        home.refresh()
        output, errors = other.communicate()
    assert b"error" not in output and not errors
    assert home.query("hit")[0]["count"] == 2500


@accounts("claude-default")
def an_unreadable_project_does_not_hide_the_others(home):
    folder = home.config("claude-default") / "projects"
    for name, sid in ("one", ID), ("two", SECOND):
        home.write(folder / name / f"{sid}.jsonl", user(name, cwd="/repo"))
    (folder / "one").chmod(0)
    for _ in range(2):
        assert home.refresh()["warnings"] == ["Could not read all claude-default sessions."]
        assert not home.query("one") and len(home.query("two")) == 1
    (folder / "one").chmod(0o700)
    assert home.refresh()["warnings"] == [] and len(home.query("one")) == 1
    # What was read before stays while its folder or file cannot be read, and goes with it.
    (folder / "one").chmod(0)
    home.refresh()
    assert len(home.query("one")) == 1
    (folder / "one").chmod(0o700)
    log = folder / f"two/{SECOND}.jsonl"
    log.chmod(0)
    assert home.refresh()["warnings"] == ["A claude-default file is unavailable."]
    assert len(home.query("two")) == 1
    (folder / f"one/{ID}.jsonl").unlink()
    log.unlink()
    assert home.refresh()["warnings"] == [] and not home.query()


@accounts("claude-default")
def an_index_of_another_version_is_empty_until_a_refresh(home):
    home.claude("claude-default", ID, "Rebuilt")
    home.refresh()
    with home.tables() as db:
        db.execute("ALTER TABLE parts ADD COLUMN extra")
        db.execute("PRAGMA user_version=99")
    assert not home.query("rebuilt")
    home.refresh()
    assert len(home.query("rebuilt")) == 1
    # The first version had other tables, and was never released.
    with home.tables() as db:
        db.execute("ALTER TABLE profiles ADD COLUMN hidden")
        db.execute("PRAGMA user_version=1")
    assert not home.query("rebuilt")
    home.refresh()
    assert len(home.query("rebuilt")) == 1


@accounts("claude-default")
def the_word_index_follows_each_title_and_text(home):
    log = home.claude("claude-default", ID, "Café notes")
    home.claude("claude-default", SECOND, "Café notes")
    home.refresh()
    pages = [home.run("query", q='"cafe notes"', limit=1, offset=offset) for offset in (0, 1)]
    assert pages[0]["counts"]["all"] == 2 and pages[0]["revision"] == pages[1]["revision"]
    assert pages[0]["rows"][0]["key"] != pages[1]["rows"][0]["key"]
    home.claude("claude-default", ID, "Edited", user("more words"))
    home.refresh()
    assert len(home.query("cafe")) == 1 and home.query("edi")[0]["id"] == ID
    log.unlink()
    home.refresh()
    assert not home.query("edited") and not home.query("words")
    with home.tables() as db:
        for table in "docs", "titles":
            db.execute(f"INSERT INTO {table}({table}, rank) VALUES('integrity-check', 1)")


@accounts("claude-default")
def a_deleted_log_leaves_no_text(home):
    log = home.claude("claude-default", ID, "zebratoken99 Chat", user("zebratoken99 leaked"))
    home.claude("claude-default", SECOND, "Other")
    home.refresh()
    assert stored(home, "zebratoken99")
    log.unlink()
    home.refresh()
    assert not stored(home, "zebratoken99")


@accounts("claude-default", "claude-team1")
def a_removed_account_keeps_its_history_only_with_its_files(home):
    log = home.claude("claude-team1", ID, "zebratoken99")
    home.claude("claude-default", SECOND, "Other")
    home.refresh()
    marker = home.config("claude-team1").parent / ".removed"
    home.private(marker, "removed\n")
    home.refresh()
    assert not home.query("zebratoken99") and stored(home, "zebratoken99")
    marker.unlink()
    home.refresh()
    assert len(home.query("zebratoken99")) == 1
    home.private(marker, "removed\n")
    home.refresh()
    log.unlink()
    home.refresh()
    assert not stored(home, "zebratoken99")
    marker.unlink()
    home.refresh()
    assert not home.query("zebratoken99") and len(home.query("other")) == 1


if __name__ == "__main__":
    check(an_edit_in_the_middle_with_new_lines_keeps_no_old_text, a_log_can_grow_be_replaced_and_become_a_link,
          a_search_works_during_two_refreshes, an_unreadable_project_does_not_hide_the_others,
          an_index_of_another_version_is_empty_until_a_refresh, the_word_index_follows_each_title_and_text,
          a_deleted_log_leaves_no_text, a_removed_account_keeps_its_history_only_with_its_files)
