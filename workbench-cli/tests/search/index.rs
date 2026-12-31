//! What a refresh keeps, changes and deletes in the private index.

use crate::fixture;
use crate::support::{Home, ID, SECOND, append};
use serde_json::{Value, json};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{PermissionsExt, symlink};

#[test]
fn a_middle_edit_and_append_do_not_preserve_deleted_text() {
    let home = Home::new(&["claude-default"]);
    let file = home.claude("claude-default", ID, "Chat");
    let pad = json!({"type":"assistant","message":{"content":"x".repeat(2000)}});
    append(&file, pad.clone());
    append(&file, json!({"type":"user","message":{"content":"secret"}}));
    append(&file, pad);
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("secret").len(), 1);
    let data = fs::read_to_string(&file)
        .unwrap()
        .replace("secret", "public");
    fs::write(&file, data).unwrap();
    append(&file, json!({"type":"user","message":{"content":"next"}}));
    home.run(json!({"op":"refresh"}));
    assert!(home.query("secret").is_empty());
    assert_eq!(home.query("public").len(), 1);
    assert_eq!(home.query("next").len(), 1);
}

#[test]
fn private_cache_append_partial_replace_truncate_delete_and_links() {
    let home = Home::new(&["claude-default"]);
    let file = home.claude("claude-default", ID, "Before");
    let cache = home.root().join("cache/workbench-search");
    home.run(json!({"op":"refresh"}));
    assert_eq!(
        cache.metadata().unwrap().permissions().mode() & 0o777,
        0o700
    );
    let row = json!({"type":"user","message":{"content":"appended"}});
    let mut out = OpenOptions::new().append(true).open(&file).unwrap();
    write!(out, "{{").unwrap();
    home.run(json!({"op":"refresh"}));
    writeln!(out, "{}", &row.to_string()[1..]).unwrap();
    home.run(json!({"op":"refresh"}));
    let found = home.query("appended").remove(0);
    assert_eq!(found["at"], 1);
    let read = json!({"op":"read","key":found["key"],"at":1,"anchor":found["anchor"]});
    assert_eq!(home.run(read.clone())["messages"][1]["text"], "appended");
    let before = home.query("before")[0]["key"].clone();
    home.claude("claude-default", ID, "After");
    append(
        &file,
        json!({"type":"user","message":{"content":"different"}}),
    );
    home.run(json!({"op":"refresh"}));
    assert!(home.run(read)["error"].is_string());
    assert!(home.query("appended").is_empty());
    assert_eq!(home.query("after")[0]["key"], before);
    fs::remove_file(&file).unwrap();
    symlink(home.write("outside", &[row]), &file).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(home.query("").is_empty());
    fs::rename(&cache, home.root().join("old")).unwrap();
    symlink(home.root().join("old"), &cache).unwrap();
    assert!(home.run(json!({"op":"refresh"}))["error"].is_string());
}

#[test]
fn refresh_is_atomic_while_another_view_opens() {
    use std::process::Stdio;
    let home = Home::new(&["claude-default"]);
    home.claude("claude-default", ID, "Initial");
    home.run(json!({"op":"refresh"}));
    let path = home.claude("claude-default", SECOND, "Second");
    let mut output = OpenOptions::new().append(true).open(&path).unwrap();
    writeln!(output, "{{damaged record").unwrap();
    for i in 0..2500 {
        writeln!(
            output,
            "{}",
            json!({"type":"assistant","message":{"content":format!("hit {i}")}})
        )
        .unwrap();
    }
    let process = fixture::command(home.root())
        .arg(json!({"op":"refresh"}).to_string())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let count = home.query("").len();
    assert!(matches!(count, 1 | 2));
    let update = home.run(json!({"op":"refresh"}));
    assert!(update["error"].is_null());
    let output = process.wait_with_output().unwrap();
    assert!(output.stderr.is_empty());
    assert!(serde_json::from_slice::<Value>(&output.stdout).unwrap()["error"].is_null());
    assert_eq!(home.query("hit")[0]["count"], 2500);
}

#[test]
fn an_unreadable_project_does_not_hide_readable_siblings() {
    let home = Home::new(&["claude-default"]);
    let dir = home.root().join("accounts/claude-default/.claude/projects");
    for name in ["one", "two"] {
        home.write(
            &format!("accounts/claude-default/.claude/projects/{name}/{ID}.jsonl"),
            &[json!({"type":"user","cwd":home.root(),"message":{"content":name}})],
        );
    }
    let mut projects = dir.read_dir().unwrap().map(|entry| entry.unwrap().path());
    let first = projects.next().unwrap();
    let second = projects.next().unwrap();
    fs::set_permissions(&first, fs::Permissions::from_mode(0o000)).unwrap();
    let refresh = home.run(json!({"op":"refresh"}));
    let inaccessible = first.read_dir().is_err();
    fs::set_permissions(first, fs::Permissions::from_mode(0o700)).unwrap();
    if inaccessible {
        assert_eq!(
            refresh["warnings"],
            json!(["Could not read all claude-default sessions."])
        );
    }
    assert_eq!(
        home.query(second.file_name().unwrap().to_str().unwrap())
            .len(),
        1
    );
}

#[test]
fn an_index_from_another_version_is_empty_until_a_refresh_rebuilds_it() {
    let home = Home::new(&["claude-default"]);
    home.claude("claude-default", ID, "Rebuilt");
    home.run(json!({"op":"refresh"}));
    let db = rusqlite::Connection::open(home.root().join("cache/workbench-search/index.sqlite3"))
        .unwrap();
    db.execute_batch("ALTER TABLE parts ADD COLUMN extra; PRAGMA user_version=0")
        .unwrap();
    drop(db);
    assert!(home.query("rebuilt").is_empty());
    assert!(home.run(json!({"op":"refresh"}))["error"].is_null());
    assert_eq!(home.query("rebuilt").len(), 1);
}

#[test]
fn an_account_with_a_new_id_keeps_its_unchanged_history() {
    for old in ["claude", "claude-old"] {
        let home = Home::new(&["claude-default"]);
        home.claude("claude-default", ID, "Kept");
        home.run(json!({"op":"refresh"}));
        let db =
            rusqlite::Connection::open(home.root().join("cache/workbench-search/index.sqlite3"))
                .unwrap();
        for table in ["parts", "sessions", "messages"] {
            db.execute(
                &format!("UPDATE {table} SET key=replace(key,'claude-default',?)"),
                [old],
            )
            .unwrap();
        }
        db.execute("UPDATE sessions SET profile=?", [old]).unwrap();
        // An ID of the old form means an old index, which is empty until the refresh.
        let before = home.run(json!({"op":"query"}));
        assert_eq!(before["error"].is_string(), old == "claude-old");
        assert!(before["rows"].as_array().is_none_or(Vec::is_empty));
        assert!(home.run(json!({"op":"refresh"}))["error"].is_null());
        let rows = home.query("kept");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["profile"], "claude-default");
    }
}

#[test]
fn title_index_upgrades_in_place_and_tracks_renames_and_deletions() {
    let home = Home::new(&["claude-default"]);
    let file = home.claude("claude-default", ID, "Café notes");
    home.claude("claude-default", SECOND, "Café notes");
    home.run(json!({"op":"refresh"}));
    let db = rusqlite::Connection::open(home.root().join("cache/workbench-search/index.sqlite3"))
        .unwrap();
    assert!(db.table_exists(None, "titles").unwrap());
    db.execute_batch(
        "DROP TRIGGER title_replace;
         DROP TRIGGER title_insert;
         DROP TRIGGER title_update;
         DROP TRIGGER title_delete;
         DROP TABLE titles;
         INSERT INTO insight_feedback SELECT 'test',key,revision,'useful' FROM insight_sessions;",
    )
    .unwrap();
    let page =
        |offset| home.run(json!({"op":"query","q":"\"cafe notes\"","limit":1,"offset":offset}));
    let before = page(0);
    assert_eq!(before["counts"]["all"], 2);
    assert!(!db.table_exists(None, "titles").unwrap());
    assert_eq!(home.run(json!({"op":"refresh"}))["changed"], false);
    let matches: usize = db
        .query_row(
            "SELECT count(*) FROM titles WHERE titles MATCH 'cafe'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(matches, 2);
    let feedback: usize = db
        .query_row("SELECT count(*) FROM insight_feedback", [], |r| r.get(0))
        .unwrap();
    assert_eq!(feedback, 2);
    assert_eq!(page(0), before);
    assert_eq!(page(1)["revision"], before["revision"]);
    assert_ne!(page(1)["rows"][0]["key"], before["rows"][0]["key"]);

    home.claude("claude-default", ID, "Edited");
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("cafe").len(), 1);
    assert_eq!(home.query("edi")[0]["id"], ID);
    db.execute("UPDATE sessions SET name='Renamed' WHERE id=?", [ID])
        .unwrap();
    assert!(home.query("edited").is_empty());
    assert_eq!(home.query("renamed")[0]["id"], ID);
    db.execute(
        "INSERT OR REPLACE INTO sessions
         SELECT key,tool,profile,id,cwd,'Legacy',time,path FROM sessions WHERE id=?",
        [ID],
    )
    .unwrap();
    assert!(home.query("renamed").is_empty());
    assert_eq!(home.query("legacy")[0]["id"], ID);
    fs::remove_file(file).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(home.query("legacy").is_empty());
    db.execute(
        "INSERT INTO titles(titles,rank) VALUES('integrity-check',1)",
        [],
    )
    .unwrap();
}

#[test]
fn a_deleted_transcript_leaves_no_text_in_the_index_files() {
    let home = Home::new(&["claude-default"]);
    let file = home.claude("claude-default", ID, "zebratoken99 Chat");
    home.claude("claude-default", SECOND, "Other");
    append(
        &file,
        json!({"type":"user","message":{"content":"zebratoken99 leaked"}}),
    );
    let cache = home.root().join("cache/workbench-search");
    let stored = || {
        cache.read_dir().unwrap().any(|f| {
            let bytes = fs::read(f.unwrap().path()).unwrap();
            bytes.windows(12).any(|w| w == b"zebratoken99")
        })
    };
    home.run(json!({"op":"refresh"}));
    assert!(stored());
    fs::remove_file(file).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(!stored());
}
