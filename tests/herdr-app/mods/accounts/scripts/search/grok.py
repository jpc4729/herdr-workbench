"""The sessions of Grok: its exports, its project logs, and what stays when an export fails."""

import os
import select
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SECOND, THIRD, accounts, check

GROK = "accounts/grok-default/.grok"
LOG = GROK + "/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl"
KEY = "grok-default:" + ID
OFFLINE = ["Grok export is unavailable. Showing cached history, prompts and names."]
FAILED = ["Some grok history is unavailable."]
EMPTY = """echo call >> "${GROK_HOME%/*}/calls-$2"
echo "Error: Session '$2' has no conversation content to export" >&2
exit 1"""


def session(sid):
    return f"{GROK}/agent-host/sessions/{sid}"


def meta(home, sid, **fields):
    return home.write(session(sid) + "/meta.json", {
        "sessionId": sid, "workspacePaths": ["/src/a b"], "updatedAtMs": 1700000000999,
        "origin": "host-native", **fields})


def prompt(text, sid=ID, **fields):
    return {"session_id": sid, "prompt": text, "is_bash": False, "timestamp": "2025-07-01T00:00:00Z", **fields}


def prompts(home):
    brief = "Brief: excluded. Report: worker. Coordinator: t3.\n<coordinator>"
    return home.write(LOG, prompt("Ask birch"), prompt("excluded", is_bash=True), prompt("Orphan prompt", SECOND),
                      prompt(brief, "98840e4e-93a0-43ea-ab2b-a34acf618392"))


def says(*turns):
    """A script that exports these texts, by turns of the user and Grok."""
    text = "".join(f"## {'Assistant' if i % 2 else 'User'}\n{turn}\n" for i, turn in enumerate(turns))
    return f"/bin/cat <<'END'\n{text}END"


def calls(home, sid=ID):
    path = home.root / f"accounts/grok-default/calls-{sid}"
    return path.read_text().count("call") if path.exists() else 0


@accounts("grok-default")
def an_export_runs_once_and_a_heading_in_code_is_text(home):
    meta(home, ID, title="Grok notes", isArchived=True)
    log = prompts(home)
    program = home.program("grok", f"""[ "$1" = export ] && [ "$2" = {ID} ] && [ "$#" = 2 ] || exit 1
echo call >> "${{GROK_HOME%/*}}/calls-$2"
/bin/cat <<'END'
## User

Ask birch

## Tools

excluded

## Assistant

Birch response
```md
## User
literal
```

## More details

Normal paragraph

## System

excluded
END""")
    assert home.refresh(stage="main")["more"]
    assert not calls(home)
    assert home.query("you:birch")[0]["name"] == "Grok notes"
    assert home.query("you:orphan")[0]["id"] == SECOND
    assert not home.refresh(stage="exports")["more"]
    row, = home.query("tool:grok birch")
    assert (row["count"], row["name"], row["time"]) == (2, "Grok notes", 1700000000999)
    assert home.query("ai:literal") and home.query("ai:paragraph")
    assert not home.query("you:literal") and not home.query("excluded")
    home.refresh()
    assert not home.refresh(stage="main")["more"]
    assert calls(home) == 1

    # Without the program, the replies stay and new prompts come after them.
    program.rename(home.root / "hidden")
    assert home.refresh()["warnings"] == OFFLINE
    assert home.query("ai:birch")
    before = log.read_text()
    home.append(log, prompt("More details"), prompt("More details"))
    for _ in range(2):
        assert home.refresh()["warnings"] == OFFLINE
        assert home.query("you:details")[0]["count"] == 2 and home.query("ai:birch")
    home.write(log, before)
    home.refresh()
    assert not home.query("you:details")
    (home.root / "hidden").rename(program)
    assert home.refresh()["warnings"] == []
    assert home.query("ai:birch")


@accounts("grok-default")
def prompts_after_an_export_follow_it(home):
    meta(home, ID, title="Questions", isArchived=False)
    home.write(LOG, *(prompt(text) for text in ("  First\n", "Second", "\tSecond\n\n")))
    home.program("grok", says("First", "Reply"))
    home.refresh()
    expected = ["  First\n", "Reply", "Second", "\tSecond\n\n"]
    assert home.texts(KEY) == expected
    # The next export has them. The log still has their outer spaces.
    home.program("grok", says("First", "Reply") + "\nprintf '## User\\nSecond\\n## User\\nSecond\\n'")
    meta(home, ID, title="All questions", isArchived=False)
    home.refresh()
    assert home.texts(KEY) == expected
    assert home.query("all questions")


def blocked_export(home, stage, during):
    """Refresh with five waiting exports, and call `during` while the last one runs."""
    meta(home, ID, title="Before")
    prompts(home)
    home.program("grok", says("Ask birch", "Original"))
    home.refresh()
    home.write(session(ID) + "/session.sqlite", "first")
    for i in range(4):
        meta(home, f"01942906-c44c-7501-90cb-{i:012}")
    home.program("grok", """id=$2
: > "${GROK_HOME%/*}/call-$id"
set -- "${GROK_HOME%/*}"/call-*
if [ "$#" -eq 5 ]; then
    echo ready > "${GROK_HOME%/*}/blocked"
    read -r reply < "${GROK_HOME%/*}/release" || exit 1
fi
if [ -f "$GROK_HOME/agent-host/sessions/$id/session.sqlite" ]; then
    printf '## User\\nAsk birch\\n## Assistant\\nObsolete\\n'
else
    printf '## User\\nAnother\\n## Assistant\\nBatched\\n'
fi""")
    pipes = []
    for name in "blocked", "release":
        path = home.root / "accounts/grok-default" / name
        os.mkfifo(path)
        pipes.append(os.open(path, os.O_RDWR))
    results = []
    refresh = threading.Thread(target=lambda: results.append(home.refresh(stage=stage)))
    refresh.start()
    try:
        assert select.select(pipes[:1], [], [], 10)[0], "The last export did not start"
        # Nothing of the exports that ended is public yet, and nobody waits for the others.
        assert not home.query("ai:batched")
        during()
    finally:
        os.write(pipes[1], b"go\n")
        refresh.join()
        for pipe in pipes:
            os.close(pipe)
    assert len(home.query("ai:batched")) == 4
    assert not home.query("ai:obsolete") and len(home.query("ai:original")) == 1
    return results[0]


@accounts("grok-default")
def an_export_of_an_older_session_is_not_stored(home):
    def write():
        home.write(session(ID) + "/session.sqlite-wal", "second")

    assert blocked_export(home, "exports", write)["warnings"] == FAILED


@accounts("grok-default")
def an_export_does_not_replace_that_of_another_refresh(home):
    def write():
        with home.tables() as db:
            db.execute("PRAGMA busy_timeout=100")
            assert db.execute("UPDATE exports SET done=wanted WHERE key=?", (KEY,)).rowcount == 1

    blocked_export(home, "", write)


@accounts("grok-default")
def a_change_of_the_database_or_its_wal_exports_again(home):
    meta(home, ID, title="Notes", isArchived=False)
    home.program("grok", """db="$GROK_HOME/agent-host/sessions/$2/session.sqlite"
printf '## User\\n\\nHelp\\n\\n## Assistant\\n\\n'
if [ -f "$db-wal" ]; then /bin/cat "$db-wal"; else /bin/cat "$db"; fi""")
    for name, text, old in ("", "oak", "none"), ("", "maple", "oak"), ("-wal", "pine", "maple"):
        home.write(session(ID) + "/session.sqlite" + name, text)
        home.refresh()
        assert len(home.query("ai:" + text)) == 1 and not home.query("ai:" + old)
    assert not home.refresh()["changed"]


@accounts("grok-default")
def an_empty_export_counts_until_the_session_changes(home):
    meta(home, ID, title="Found by prompt", isArchived=False)
    log = prompts(home)
    program = home.program("grok", EMPTY)
    assert home.refresh()["warnings"] == []
    meta(home, THIRD, title="Only a title", isArchived=False)
    assert home.refresh()["warnings"] == []
    assert home.query("you:birch")[0]["id"] == ID and home.query("title")[0]["id"] == THIRD
    again = home.refresh()
    assert not again["changed"] and again["warnings"] == []
    assert (calls(home), calls(home, THIRD)) == (1, 1)
    home.write(log, log.read_text().replace("birch", "maple"))
    home.refresh()
    assert home.query("you:maple")[0]["id"] == ID and not home.query("you:birch")
    assert (calls(home), calls(home, THIRD)) == (2, 1)
    meta(home, THIRD, title="Renamed", isArchived=False)
    home.refresh()
    assert (calls(home), calls(home, THIRD)) == (2, 2)
    # An empty export cannot keep the prompts of a log that is gone.
    program.unlink()
    log.unlink()
    home.refresh()
    assert not home.query("you:maple") and home.query("found")[0]["id"] == ID


@accounts("grok-default")
def prompts_stay_when_an_export_is_missing_or_fails(home):
    meta(home, ID, title="In progress", isArchived=False)
    meta(home, THIRD, title="Metadata only", isArchived=False)
    prompts(home)
    home.refresh()
    assert home.query("you:birch")[0]["name"] == "In progress"
    assert home.query("metadata")[0]["id"] == THIRD
    assert home.query("you:orphan")[0]["cwd"] == "/src/a b"
    assert not home.query("excluded")
    home.program("grok", "echo '## Assistant\nexcluded'\necho excluded >&2\nexit 1")
    meta(home, ID, title="Retitled", isArchived=False)
    for script in (None, "echo 'Unknown export format'", "printf '## Assistant\\nexcluded\\n'",
                   "printf '## User\\n\\377'"):
        if script:
            home.program("grok", script)
        assert home.refresh()["warnings"] == FAILED
        assert home.query("you:birch")[0]["name"] == "Retitled"


@accounts("grok-default")
def a_failed_export_keeps_the_replies_of_the_last_one(home):
    meta(home, ID, title="Before", isArchived=False)
    home.program("grok", "printf '## User\\n\\n  ask\\n\\n\\n## Assistant\\n\\n  walrus\\n\\n'")
    home.refresh()
    assert home.texts(KEY) == ["  ask\n", "  walrus"]
    home.program("grok", "exit 1")
    meta(home, ID, title="After", isArchived=False)
    for script in "exit 1", "echo 'Unknown export format'":
        home.program("grok", script)
        assert home.refresh()["warnings"] == FAILED
        assert home.query("ai:walrus")[0]["name"] == "After"


@accounts("grok-default")
def a_linked_database_is_not_exported(home):
    meta(home, ID, title="Private", isArchived=False)
    program = home.program("grok", f"echo call > \"${{GROK_HOME%/*}}/calls-{ID}\"\necho '## User\nexcluded'")
    (home.root / session(ID) / "session.sqlite").symlink_to(program)
    home.refresh()
    assert not calls(home) and not home.query("excluded")


@accounts("grok-default")
def an_unreadable_project_neither_hides_nor_stops_the_others(home):
    log = prompts(home)
    private = home.write("private", prompt("Private", THIRD))
    other = home.root / GROK / "sessions/%2Fother/prompt_history.jsonl"
    other.parent.mkdir(parents=True)
    other.symlink_to(private)
    warning = ["Some Grok prompts are unavailable."]
    assert home.refresh()["warnings"] == warning
    assert home.query("you:birch") and not home.query("private")
    other.unlink()
    home.write(other, prompt("Private", THIRD))
    assert home.refresh()["warnings"] == []
    assert home.query("you:private")
    other.unlink()
    other.symlink_to(private)
    home.write(log, log.read_text().replace("birch", "elm"))
    for _ in range(2):
        assert home.refresh()["warnings"] == warning
        assert home.query("you:elm") and home.query("you:private")
    other.unlink()
    assert home.refresh()["warnings"] == []
    assert not home.query("private")


@accounts("grok-default")
def unreadable_metadata_keeps_its_session(home):
    meta(home, THIRD, title="Fine")
    path = meta(home, ID, title="Sheet")
    home.refresh()
    text = path.read_text()
    home.write(path, "{")
    for _ in range(2):
        assert "Some Grok sessions are unavailable." in home.refresh()["warnings"]
        assert len(home.query("sheet")) == len(home.query("fine")) == 1
    home.write(path, text.replace("Sheet", "Paper"))
    assert home.refresh()["warnings"] == OFFLINE
    assert len(home.query("paper")) == 1


@accounts("grok-default")
def a_linked_folder_makes_the_account_unsafe(home):
    meta(home, ID, title="Visible", isArchived=False)
    (home.root / GROK / "sessions").symlink_to(home.root)
    home.refresh()
    assert not home.query("visible")


@accounts("grok-1", "grok-default")
def one_id_in_two_accounts_is_two_sessions(home):
    project = home.root / "projects/example"
    project.mkdir(parents=True)
    home.program("grok", """[ "${GROK_HOME##*/}" = .grok ] && [ "$1" = export ] || exit 1
account=${GROK_HOME%/*}
printf '## User\\n%s\\n' "${account##*/}\"""")
    home.lsof()
    for profile in "grok-default", "grok-1":
        folder = f"accounts/{profile}/.grok/agent-host/sessions/{ID}"
        home.write(folder + "/meta.json", {"sessionId": ID, "origin": "host-native", "workspacePaths": [str(project)],
                                            "isArchived": False})
        home.write(folder + "/session.sqlite")
    home.refresh()
    assert len(home.query()) == 2
    for profile in "grok-default", "grok-1":
        key = f"{profile}:{ID}"
        assert home.texts(key) == [profile]
        resume = home.run("validate", key=key)
        assert resume["argv"] == home.resumes(profile)
    (home.root / GROK / "auth.json").unlink()
    home.refresh()
    assert [row["profile"] for row in home.query()] == ["grok-1"]
    (home.root / "grok").unlink()
    assert "error" in home.ask("validate", key="grok-1:" + ID)


@accounts("grok-default")
def nothing_stays_of_a_deleted_file(home):
    path = meta(home, ID, title="zebratitle99", secret="metadata99")
    log = prompts(home)
    home.program("grok", says("Ask birch", "zebrareply99"))
    home.refresh()

    def stored(word):
        return any(word.encode() in file.read_bytes() for file in home.cache.glob("*sqlite3*"))

    assert stored("zebratitle99") and stored("zebrareply99") and stored("birch")
    assert not stored("metadata99") and not stored("excluded")
    path.unlink()
    home.refresh()
    assert not home.query("zebratitle99") and home.query("you:birch")[0]["id"] == ID
    assert not stored("zebrareply99") and not stored("zebratitle99")
    log.unlink()
    home.refresh()
    assert not home.query("tool:grok") and not stored("birch")


if __name__ == "__main__":
    check(an_export_runs_once_and_a_heading_in_code_is_text, prompts_after_an_export_follow_it,
          an_export_of_an_older_session_is_not_stored, an_export_does_not_replace_that_of_another_refresh,
          a_change_of_the_database_or_its_wal_exports_again, an_empty_export_counts_until_the_session_changes,
          prompts_stay_when_an_export_is_missing_or_fails, a_failed_export_keeps_the_replies_of_the_last_one,
          a_linked_database_is_not_exported, an_unreadable_project_neither_hides_nor_stops_the_others,
          unreadable_metadata_keeps_its_session, a_linked_folder_makes_the_account_unsafe,
          one_id_in_two_accounts_is_two_sessions, nothing_stays_of_a_deleted_file)
