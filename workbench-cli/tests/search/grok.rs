//! The sessions of Grok: its exports, its project logs, and what stays when an export fails.

use crate::fixture::{install, write};
use crate::lsof::lsof;
use crate::support::{rows, run};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

const ID: &str = "98bb4599-a282-4c3d-9189-b46bf77b1c6e";
const OTHER: &str = "f591829f-99a3-4a44-88bd-08b0b3d6aec8";
const CHILD: &str = "6ee574bf-b21a-4380-a7f4-455b32d11bd7";

fn exporter(home: &Path, script: impl AsRef<[u8]>) -> PathBuf {
    let path = write(home.join("grok"), script);
    fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
    path
}

fn meta(home: &Path, id: &str, mut fields: Value) {
    fields["sessionId"] = json!(id);
    fields["workspacePaths"] = json!(["/src/a b"]);
    fields["updatedAtMs"] = json!(1700000000999_i64);
    fields["origin"] = json!("host-native");
    write(
        home.join(format!(
            "accounts/grok-default/.grok/agent-host/sessions/{id}/meta.json"
        )),
        fields.to_string(),
    );
}

fn prompts(home: &Path) {
    write(
        home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl"),
        [
            (ID, "Ask birch", false),
            (ID, "excluded", true),
            (OTHER, "Orphan prompt", false),
            (
                "98840e4e-93a0-43ea-ab2b-a34acf618392",
                "Brief: excluded. Report: worker. Coordinator: t3.\n<coordinator>",
                false,
            ),
        ]
        .map(|(id, text, bash)| {
            json!({"session_id":id,"prompt":text,"is_bash":bash,"timestamp":"2025-07-01T00:00:00Z"})
                .to_string()
        })
        .join("\n")
            + "\n",
    );
}

#[test]
fn grok_exports_once_and_keeps_code_headings_inside_their_message() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"Grok notes","isArchived":true}));
    prompts(home);
    let tool = exporter(
        home,
        format!(
            r#"#!/bin/sh
[ "$1" = export ] && [ "$2" = {ID} ] && [ "$#" = 2 ] || exit 1
echo call >> "${{GROK_HOME%/*}}/calls"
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
END
"#
        ),
    );
    run(home, json!({"op":"refresh","stage":"main"}));
    assert!(!home.join("accounts/grok-default/calls").exists());
    assert_eq!(rows(home, "you:birch")[0]["name"], "Grok notes");
    assert_eq!(rows(home, "you:orphan")[0]["id"], OTHER);
    run(home, json!({"op":"refresh","stage":"exports"}));
    let row = &rows(home, "tool:grok birch")[0];
    assert_eq!(row["count"], 2);
    assert_eq!(row["profile"], "grok-default");
    assert_eq!(row["name"], "Grok notes");
    let prompts = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(prompts["tools"]["grok"], json!({"sessions":1,"prompts":1}));
    assert_eq!(prompts["rows"][0]["role"], "user");
    assert_eq!(row["time"], 1700000000999_i64);
    assert_eq!(rows(home, "ai:literal")[0]["id"], ID);
    assert_eq!(rows(home, "ai:paragraph")[0]["id"], ID);
    assert!(rows(home, "you:literal").is_empty());
    assert!(rows(home, "excluded").is_empty());
    run(home, json!({"op":"refresh"}));
    assert_eq!(
        fs::read_to_string(home.join("accounts/grok-default/calls")).unwrap(),
        "call\n"
    );
    let hidden = home.join("hidden");
    fs::rename(&tool, &hidden).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "ai:birch").len(), 1);
    let cached = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(cached["rows"][0]["stale"], true);
    let log = home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let followup = json!({"session_id":ID,"prompt":"More details","is_bash":false});
    let original = fs::read_to_string(&log).unwrap();
    fs::write(&log, format!("{original}{followup}\n{followup}\n")).unwrap();
    for _ in 0..2 {
        run(home, json!({"op":"refresh"}));
        let page = run(
            home,
            json!({"op":"insights","view":"prompts","q":"details"}),
        );
        assert_eq!(page["counts"]["prompts"], 2);
        assert_eq!(page["coverage"]["unordered"], 1);
        assert_eq!(page["rows"][0]["stale"], true);
        assert_eq!(rows(home, "ai:birch").len(), 1);
    }
    fs::write(&log, original).unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(rows(home, "you:details").is_empty());
    fs::rename(&hidden, &tool).unwrap();
    run(home, json!({"op":"refresh"}));
    let recovered = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(recovered["rows"][0]["stale"], false);
    assert_eq!(rows(home, "ai:birch").len(), 1);
}

#[test]
fn grok_partial_exports_keep_follow_ups_and_assistant_text() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"Questions","isArchived":false}));
    let prompts = ["  First\n", "Second", "\tSecond\n\n"].map(|prompt| {
        json!({"session_id":ID,"prompt":prompt,"is_bash":false,"timestamp":"2025-07-01T00:00:00Z"}).to_string()
    });
    write(
        home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl"),
        prompts.join("\n"),
    );
    let tool = exporter(
        home,
        "#!/bin/sh\necho '## User\nFirst\n## Assistant\nReply'\n",
    );
    run(home, json!({"op":"refresh"}));
    let key = &rows(home, "ai:reply")[0]["key"];
    let revision = rows(home, "you:second")[0]["sessionRevision"].clone();
    let log = home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let replacement = home.join("replacement");
    fs::copy(&log, &replacement).unwrap();
    fs::rename(replacement, log).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_ne!(rows(home, "you:second")[0]["sessionRevision"], revision);
    let expected = json!([
        {"role":"user","text":"  First\n","at":0},
        {"role":"assistant","text":"Reply","at":1},
        {"role":"user","text":"Second","at":2},
        {"role":"user","text":"\tSecond\n\n","at":3}
    ]);
    assert_eq!(
        run(home, json!({"op":"read","key":key}))["messages"],
        expected
    );
    fs::write(
        &tool,
        "#!/bin/sh\necho '## User\nFirst\n## Assistant\nReply\n## User\nSecond\n## User\nSecond'\n",
    )
    .unwrap();
    meta(
        home,
        ID,
        json!({"title":"All questions","isArchived":false}),
    );
    run(home, json!({"op":"refresh"}));
    assert_eq!(
        run(home, json!({"op":"read","key":key}))["messages"],
        expected
    );
}

// The last exporter announces its arrival and blocks until the test releases it.
// Keep both ends open so a failed export cannot strand an open() call.
fn pipe(home: &Path, name: &str) -> fs::File {
    let path = home.join("accounts/grok-default").join(name);
    assert!(
        Command::new("mkfifo")
            .arg(&path)
            .status()
            .unwrap()
            .success()
    );
    fs::File::options()
        .read(true)
        .write(true)
        .open(path)
        .unwrap()
}

fn blocked_export(
    home: &Path,
    stage: &str,
    during: impl FnOnce(&Connection) -> rusqlite::Result<usize>,
) -> Value {
    meta(home, ID, json!({"title":"Before"}));
    prompts(home);
    let tool = exporter(
        home,
        "#!/bin/sh\nprintf '## User\\nAsk birch\\n## Assistant\\nOriginal\\n'\n",
    );
    run(home, json!({"op":"refresh"}));
    let db = home.join(format!(
        "accounts/grok-default/.grok/agent-host/sessions/{ID}/session.sqlite"
    ));
    write(db, "first");
    for i in 0..4 {
        meta(home, &format!("01942906-c44c-7501-90cb-{i:012}"), json!({}));
    }
    fs::write(
        &tool,
        r#"#!/bin/sh
id=$2
: > "${GROK_HOME%/*}/call-$id"
set -- "${GROK_HOME%/*}"/call-*
if [ "$#" -eq 5 ]; then
    echo ready > "${GROK_HOME%/*}/blocked"
    read -r reply < "${GROK_HOME%/*}/release" || exit 1
fi
if [ -f "$GROK_HOME/agent-host/sessions/$id/session.sqlite" ]; then
    printf '## User\nAsk birch\n## Assistant\nObsolete\n'
else
    printf '## User\nAnother\n## Assistant\nBatched\n'
fi
"#,
    )
    .unwrap();
    let cache = Connection::open(home.join("cache/workbench-search/index.sqlite3")).unwrap();
    cache.busy_timeout(Duration::from_millis(100)).unwrap();
    let blocked = pipe(home, "blocked");
    let mut release = pipe(home, "release");
    thread::scope(|scope| {
        let refresh = scope.spawn(|| run(home, json!({"op":"refresh","stage":stage})));
        let (send, ready) = mpsc::channel();
        let mut reader = &blocked;
        scope.spawn(move || {
            let _ = send.send(reader.read_exact(&mut [0]));
        });
        let started = ready.recv_timeout(Duration::from_secs(10));
        if started.is_err() {
            // Wake the reader even if the exporter never reached the pipe.
            (&blocked).write_all(b"x").unwrap();
        }
        started.unwrap().unwrap();
        // The fifth export has started, but the first batch must still be private.
        let visible = rows(home, "ai:batched");
        let written = during(&cache);
        release.write_all(b"go\n").unwrap();
        let result = refresh.join().unwrap();
        assert_eq!(written.unwrap(), 1);
        assert!(visible.is_empty());
        assert_eq!(rows(home, "ai:batched").len(), 4);
        result
    })
}

#[test]
fn blocked_grok_export_leaves_feedback_writable_and_rechecks_the_source() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    let result = blocked_export(home, "exports", |cache| {
        write(
            home.join(format!(
                "accounts/grok-default/.grok/agent-host/sessions/{ID}/session.sqlite-wal"
            )),
            "second",
        );
        cache.execute(
            "INSERT INTO insight_feedback SELECT 'test',key,revision,'useful'
             FROM insight_sessions WHERE key=?",
            [format!("grok-default:{OTHER}")],
        )
    });
    assert!(!result["warnings"].as_array().unwrap().is_empty());
    assert!(rows(home, "ai:obsolete").is_empty());
    assert_eq!(rows(home, "ai:original").len(), 1);
    let page = run(home, json!({"op":"insights","view":"prompts","q":"birch"}));
    assert_eq!(page["rows"][0]["stale"], true);
    let cache = Connection::open(home.join("cache/workbench-search/index.sqlite3")).unwrap();
    let saved: i64 = cache
        .query_row("SELECT count(*) FROM insight_feedback", [], |r| r.get(0))
        .unwrap();
    assert_eq!(saved, 1);
}

#[test]
fn blocked_grok_export_cannot_replace_a_newer_index_revision() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    blocked_export(home, "", |cache| {
        cache.execute(
            "UPDATE insight_sessions SET revision='newer' WHERE key=?",
            [format!("grok-default:{ID}")],
        )
    });
    assert!(rows(home, "ai:obsolete").is_empty());
    assert_eq!(rows(home, "ai:original").len(), 1);
    let cache = Connection::open(home.join("cache/workbench-search/index.sqlite3")).unwrap();
    let revision: String = cache
        .query_row(
            "SELECT revision FROM insight_sessions WHERE key=?",
            [format!("grok-default:{ID}")],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(revision, "newer");
}

#[test]
fn grok_reexports_when_only_the_database_or_wal_changes() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"Notes","isArchived":false}));
    let db = home.join(format!(
        "accounts/grok-default/.grok/agent-host/sessions/{ID}/session.sqlite"
    ));
    exporter(
        home,
        r#"#!/bin/sh
db="$GROK_HOME/agent-host/sessions/$2/session.sqlite"
printf '## User\n\nHelp\n\n## Assistant\n\n'
if [ -f "$db-wal" ]; then /bin/cat "$db-wal"; else /bin/cat "$db"; fi
"#,
    );
    let refresh = || run(home, json!({"op":"refresh"}));
    write(db.clone(), "oak");
    refresh();
    assert_eq!(rows(home, "ai:oak").len(), 1);
    write(db.clone(), "maple");
    refresh();
    assert!(rows(home, "ai:oak").is_empty());
    assert_eq!(rows(home, "ai:maple").len(), 1);
    write(db.with_extension("sqlite-wal"), "pine");
    refresh();
    assert_eq!(rows(home, "ai:pine").len(), 1);
    assert_eq!(refresh()["changed"], false);
}

#[test]
fn grok_caches_empty_exports_until_prompts_or_metadata_change() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(
        home,
        ID,
        json!({"title":"Found by prompt","isArchived":false}),
    );
    meta(
        home,
        CHILD,
        json!({"title":"Only a title","isArchived":false}),
    );
    prompts(home);
    let tool = exporter(
        home,
        r#"#!/bin/sh
echo call >> "${GROK_HOME%/*}/$2"
echo "Error: Session '$2' has no conversation content to export" >&2
exit 1
"#,
    );
    let first = run(home, json!({"op":"refresh"}));
    assert_eq!(first["warnings"], json!([]));
    assert_eq!(rows(home, "you:birch")[0]["id"], ID);
    assert_eq!(rows(home, "title")[0]["id"], CHILD);
    let warm = run(home, json!({"op":"refresh"}));
    assert_eq!(warm["changed"], false);
    assert_eq!(warm["warnings"], json!([]));
    let calls = |id: &str| fs::read_to_string(home.join("accounts/grok-default").join(id)).unwrap();
    assert_eq!(calls(ID), "call\n");
    assert_eq!(calls(CHILD), "call\n");
    let history =
        home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let updated = fs::read_to_string(&history)
        .unwrap()
        .replace("birch", "maple");
    fs::write(&history, updated).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:maple")[0]["id"], ID);
    assert!(rows(home, "you:birch").is_empty());
    assert_eq!(calls(ID), "call\ncall\n");
    assert_eq!(calls(CHILD), "call\n");
    meta(home, CHILD, json!({"title":"Renamed","isArchived":false}));
    run(home, json!({"op":"refresh"}));
    assert_eq!(calls(CHILD), "call\ncall\n");
    fs::remove_file(&tool).unwrap();
    fs::remove_file(&history).unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(
        rows(home, "you:maple").is_empty(),
        "an empty export cannot preserve a removed project log"
    );
    assert_eq!(rows(home, "found")[0]["id"], ID);
}

#[test]
fn grok_retains_prompts_when_export_is_missing_or_fails_after_writing() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"In progress","isArchived":false}));
    meta(
        home,
        CHILD,
        json!({"title":"Metadata only","isArchived":false}),
    );
    prompts(home);
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:birch")[0]["name"], "In progress");
    assert_eq!(rows(home, "metadata")[0]["id"], CHILD);
    assert_eq!(rows(home, "you:orphan")[0]["cwd"], "/src/a b");
    assert!(rows(home, "excluded").is_empty());
    exporter(
        home,
        "#!/bin/sh\necho '## Assistant\nexcluded'\necho excluded >&2\nexit 1\n",
    );
    meta(home, ID, json!({"title":"Retitled","isArchived":false}));
    let refresh = run(home, json!({"op":"refresh"}));
    assert!(!refresh.to_string().contains("excluded"));
    assert!(!refresh["warnings"].as_array().unwrap().is_empty());
    assert_eq!(rows(home, "you:birch")[0]["name"], "Retitled");
    assert!(rows(home, "excluded").is_empty());
    fs::write(
        home.join("grok"),
        "#!/bin/sh\necho 'Unknown export format'\n",
    )
    .unwrap();
    let retry = run(home, json!({"op":"refresh"}));
    assert!(!retry["warnings"].as_array().unwrap().is_empty());
    assert_eq!(rows(home, "you:birch")[0]["name"], "Retitled");
}

#[test]
fn grok_does_not_treat_removed_project_prompts_as_exported_turns() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    prompts(home);
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "you:birch").len(), 1);
    // Older project-only sessions predate the export boundary.
    let cache = Connection::open(home.join("cache/workbench-search/index.sqlite3")).unwrap();
    cache.execute("UPDATE parts SET data=CAST(json_remove(CAST(data AS TEXT),'$.exported_turns') AS BLOB) WHERE key=?", [format!("grok-default:{ID}")]).unwrap();
    meta(home, ID, json!({"title":"Retained title"}));
    fs::remove_file(
        home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl"),
    )
    .unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(rows(home, "you:birch").is_empty());
    assert_eq!(rows(home, "retained")[0]["id"], ID);
}

#[test]
fn grok_keeps_exported_replies_when_a_later_export_fails() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"Before","isArchived":false}));
    let tool = exporter(
        home,
        "#!/bin/sh\nprintf '## User\\n\\n  ask\\n\\n\\n## Assistant\\n\\n  walrus\\n\\n'\n",
    );
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "ai:walrus")[0]["name"], "Before");
    let read = run(
        home,
        json!({"op":"read","key":format!("grok-default:{ID}")}),
    );
    assert_eq!(read["messages"][0]["text"], "  ask\n");
    assert_eq!(read["messages"][1]["text"], "  walrus");
    fs::write(&tool, "#!/bin/sh\nexit 1\n").unwrap();
    meta(home, ID, json!({"title":"After","isArchived":false}));
    run(home, json!({"op":"refresh"}));
    assert_eq!(rows(home, "ai:walrus")[0]["name"], "After");
    fs::write(&tool, "#!/bin/sh\necho 'Unknown export format'\n").unwrap();
    let retry = run(home, json!({"op":"refresh"}));
    assert!(!retry["warnings"].as_array().unwrap().is_empty());
    assert_eq!(rows(home, "ai:walrus")[0]["name"], "After");
}

#[test]
fn grok_does_not_export_a_linked_database() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"Private","isArchived":false}));
    let tool = exporter(
        home,
        "#!/bin/sh\necho call > \"${GROK_HOME%/*}/calls\"\necho '## User\nexcluded'\n",
    );
    symlink(
        &tool,
        home.join(format!(
            "accounts/grok-default/.grok/agent-host/sessions/{ID}/session.sqlite"
        )),
    )
    .unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(!home.join("accounts/grok-default/calls").exists());
    assert!(rows(home, "excluded").is_empty());
}

#[test]
fn unreadable_grok_project_does_not_hide_or_freeze_other_projects() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    prompts(home);
    let log = home.join("accounts/grok-default/.grok/sessions/%2Fother/prompt_history.jsonl");
    let private = home.join("private");
    write(
        private.clone(),
        json!({"session_id":CHILD,"prompt":"Private","is_bash":false}).to_string(),
    );
    fs::create_dir_all(log.parent().unwrap()).unwrap();
    symlink(&private, &log).unwrap();
    let refresh = || run(home, json!({"op":"refresh"}));
    let stale =
        || run(home, json!({"op":"insights","view":"overview"}))["coverage"]["stale"].clone();
    let warning = json!(["Some Grok prompts are unavailable."]);
    assert_eq!(refresh()["warnings"], warning);
    assert_eq!(rows(home, "you:birch").len(), 1);
    assert!(rows(home, "private").is_empty());
    assert_eq!(stale(), 0);

    fs::remove_file(&log).unwrap();
    fs::copy(&private, &log).unwrap();
    assert_eq!(refresh()["warnings"], json!([]));
    assert_eq!(rows(home, "you:private").len(), 1);
    fs::remove_file(&log).unwrap();
    symlink(&private, &log).unwrap();
    let healthy =
        home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let updated = fs::read_to_string(&healthy)
        .unwrap()
        .replace("birch", "elm");
    fs::write(healthy, updated).unwrap();
    for _ in 0..2 {
        assert_eq!(refresh()["warnings"], warning);
        assert_eq!(rows(home, "you:elm").len(), 1);
        assert_eq!(rows(home, "you:private").len(), 1);
        assert_eq!(stale(), 1);
    }
    fs::remove_file(log).unwrap();
    assert_eq!(refresh()["warnings"], json!([]));
    assert!(rows(home, "private").is_empty());
    assert_eq!(stale(), 0);
}

#[test]
fn a_linked_grok_directory_invalidates_the_whole_account() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"Visible","isArchived":false}));
    symlink(home, home.join("accounts/grok-default/.grok/sessions")).unwrap();
    run(home, json!({"op":"refresh"}));
    assert!(rows(home, "visible").is_empty());
}

#[test]
fn matching_grok_ids_keep_exports_and_launchers_separate() {
    let temp = install(&["grok-1", "grok-default"]);
    let root = temp.path();
    let cwd = root.join("projects/example");
    fs::create_dir_all(&cwd).unwrap();
    exporter(
        root,
        r#"#!/bin/sh
[ "${GROK_HOME##*/}" = .grok ] || exit 1
[ "$1" = export ] || exit 1
account=${GROK_HOME%/*}
printf '## User\n%s\n' "${account##*/}"
"#,
    );
    lsof(root, &[]);
    for profile in ["grok-default", "grok-1"] {
        let session = root.join(format!("accounts/{profile}/.grok/agent-host/sessions/{ID}"));
        write(
            session.join("meta.json"),
            json!({
                "sessionId":ID,"origin":"host-native","workspacePaths":[cwd],"isArchived":false
            })
            .to_string(),
        );
        write(session.join("session.sqlite"), "");
    }
    run(root, json!({"op":"refresh"}));
    assert_eq!(rows(root, "").len(), 2);
    for profile in ["grok-default", "grok-1"] {
        let key = format!("{profile}:{ID}");
        let read = run(root, json!({"op":"read","key":key}));
        assert_eq!(read["messages"][0]["text"], profile);
        let resume = run(root, json!({"op":"validate","key":key}));
        assert_eq!(
            resume["argv"],
            json!([
                root.join("bin/workbench"),
                "--account-helper",
                profile,
                "recover",
                ID
            ])
        );
    }
    fs::remove_file(root.join("accounts/grok-default/.grok/auth.json")).unwrap();
    run(root, json!({"op":"refresh"}));
    let remaining = rows(root, "");
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0]["profile"], "grok-1");
}

#[test]
fn grok_keeps_no_copy_of_a_deleted_input() {
    let dir = install(&["grok-default"]);
    let home = dir.path();
    meta(home, ID, json!({"title":"Sheet","isArchived":false}));
    prompts(home);
    let history =
        home.join("accounts/grok-default/.grok/sessions/%2Fsrc%2Fa%20b/prompt_history.jsonl");
    let metadata = home.join(format!(
        "accounts/grok-default/.grok/agent-host/sessions/{ID}/meta.json"
    ));
    run(home, json!({"op":"refresh"}));
    let cache = Connection::open(home.join("cache/workbench-search/index.sqlite3")).unwrap();
    let stored = || {
        cache
            .query_row(
                "SELECT count(*), coalesce(sum(instr(data, 'excluded')), 0) FROM grok_inputs",
                [],
                |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)),
            )
            .unwrap()
    };
    assert_eq!(stored(), (2, 0));
    fs::remove_file(metadata).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(stored(), (1, 0));
    assert!(rows(home, "sheet").is_empty());
    assert_eq!(rows(home, "you:birch")[0]["id"], ID);
    fs::remove_file(history).unwrap();
    run(home, json!({"op":"refresh"}));
    assert_eq!(stored(), (0, 0));
    assert!(rows(home, "tool:grok").is_empty());
}
