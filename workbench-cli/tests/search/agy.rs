//! The sessions of Antigravity.

use crate::fixture::{install, write};
use crate::lsof::lsof;
use crate::support::{rows, run};
use rusqlite::{Connection, params};
use serde_json::json;
use std::fs;
use std::os::unix::fs::symlink;

const ID: &str = "98bb4599-a282-4c3d-9189-b46bf77b1c6e";
const OTHER: &str = "f591829f-99a3-4a44-88bd-08b0b3d6aec8";
const CHILD: &str = "6ee574bf-b21a-4380-a7f4-455b32d11bd7";

#[test]
fn agy_joins_top_level_summaries_to_explicit_requests_and_planner_text() {
    let dir = crate::fixture::install_with_prefix("home #1", &["agy-default"]);
    let home = dir.path().to_owned();
    let state = home.join("accounts/agy-default/.gemini/antigravity-cli");
    fs::create_dir_all(&state).unwrap();
    let summary = state.join("conversation_summaries.db");
    let db = Connection::open(&summary).unwrap();
    db.execute_batch(
        "CREATE TABLE conversation_summaries (
            conversation_id, title, preview, last_modified_time, workspace_uris, status,
            nesting_depth, parent_conversation_id, not_fully_idle, killed, step_count
        );",
    )
    .unwrap();
    for (id, title, depth) in [
        (ID, "Agy title", 0),
        (OTHER, "Old notes", 0),
        (CHILD, "excluded", 1),
    ] {
        // A Workbench session also has the folder of its setup open.
        let mut uris = vec!["file:///repo%20%23m%C3%A1in".to_owned()];
        if id == ID {
            let setup = home.join("setup/agy").display().to_string();
            let setup = setup.replace(' ', "%20").replace('#', "%23");
            uris.push(format!("file://{setup}"));
        }
        db.execute(
            "INSERT INTO conversation_summaries VALUES (
                ?1, ?2, 'preview', '1970-01-01 01:02:00.123+01:00', ?3,
                'CASCADE_RUN_STATUS_IDLE', ?4, '', 0, 0, 2
            )",
            params![id, title, json!(uris).to_string(), depth],
        )
        .unwrap();
        write(state.join(format!("conversations/{id}.db")), "");
    }
    drop(db);
    let path = state.join(format!(
        "brain/{ID}/.system_generated/logs/transcript_full.jsonl"
    ));
    let log = [
        json!({"type":"USER_INPUT","source":"USER_EXPLICIT","status":"DONE","content":"<USER_REQUEST>\n  ask maple\n\n</USER_REQUEST>\n<ADDITIONAL_METADATA>excluded</ADDITIONAL_METADATA>"}),
        json!({"type":"USER_INPUT","source":"SYSTEM","status":"DONE","content":"excluded"}),
        json!({"type":"SYSTEM_MESSAGE","content":"excluded"}),
        json!({"type":"GENERIC","content":"excluded"}),
        json!({"type":"PLANNER_RESPONSE","source":"MODEL","status":"DONE","content":"  maple reply\n","thinking":"excluded","tool_calls":[{"text":"excluded"}]}),
        json!({"type":"USER_INPUT","source":"USER_EXPLICIT","status":"DONE","content":"\tplain prompt  \n"}),
    ].map(|v| v.to_string()).join("\n");
    write(path.clone(), format!("{log}\n{{"));
    run(&home, json!({"op":"refresh"}));
    let results = rows(&home, "you:maple");
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["name"], "Agy title");
    assert_eq!(results[0]["profile"], "agy-default");
    assert_eq!(results[0]["cwd"], "/repo #máin");
    assert_eq!(results[0]["time"], 120123);
    assert_eq!(rows(&home, "ai:maple")[0]["at"], 1);
    let read = run(&home, json!({"op":"read","key":results[0]["key"]}));
    assert_eq!(
        read["messages"],
        json!([
            {"at":0,"role":"user","text":"  ask maple\n"},
            {"at":1,"role":"assistant","text":"  maple reply\n"},
            {"at":2,"role":"user","text":"\tplain prompt  \n"}
        ])
    );
    assert_eq!(rows(&home, "old")[0]["id"], OTHER);
    let overview = run(&home, json!({"op":"insights","view":"overview"}));
    assert_eq!(overview["tools"]["agy"], json!({"sessions":2,"prompts":2}));
    assert_eq!(overview["coverage"]["titleOnly"], 1);
    assert!(rows(&home, "excluded").is_empty());
    assert!(!state.join("conversation_summaries.db-shm").exists());
    // A database that agy closed badly can keep a WAL without its index.
    let wal = state.join("conversation_summaries.db-wal");
    write(wal.clone(), "");
    assert_eq!(
        run(&home, json!({"op":"refresh"}))["warnings"],
        json!(["Some agy history is unavailable."])
    );
    assert_eq!(rows(&home, "you:maple").len(), 1);
    fs::remove_file(wal).unwrap();
    fs::rename(&path, home.join("private")).unwrap();
    symlink(home.join("private"), path).unwrap();
    run(&home, json!({"op":"refresh"}));
    assert!(rows(&home, "maple").is_empty());
}

#[test]
fn agy_resumes_through_the_managed_launcher() {
    let dir = install(&["agy-default"]);
    let home = dir.path().to_owned();
    let state = home.join("accounts/agy-default/.gemini/antigravity-cli");
    write(state.join(format!("conversations/{ID}.db")), "");
    lsof(&home, &[]);
    let db = Connection::open(state.join("conversation_summaries.db")).unwrap();
    db.execute_batch(&format!(
        "CREATE TABLE conversation_summaries AS SELECT '{ID}' conversation_id, 'Plan' title,
         '' preview, '2026-01-01' last_modified_time, '[\"file://{}\"]' workspace_uris,
         'CASCADE_RUN_STATUS_IDLE' status, 0 nesting_depth, '' parent_conversation_id,
         0 not_fully_idle, 0 killed, 2 step_count",
        home.display()
    ))
    .unwrap();
    drop(db);
    run(&home, json!({"op":"refresh"}));
    let resume = run(
        &home,
        json!({"op":"validate","key":format!("agy-default:{ID}")}),
    );
    assert_eq!(
        resume["argv"],
        json!([
            home.join("bin/workbench"),
            "--account-helper",
            "agy-default",
            "recover",
            ID
        ])
    );
}
