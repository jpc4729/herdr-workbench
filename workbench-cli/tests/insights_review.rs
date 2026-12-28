#[path = "support/insights.rs"]
mod helper;
use helper::run as request;
use rusqlite::Connection;
use serde_json::json;
use std::fs;
use std::os::unix::fs::PermissionsExt;

#[test]
fn a_preview_is_local_and_cannot_be_sent() {
    let dir = helper::new();
    let home = dir.path();
    let logs = home.join("accounts/claude-default/.claude/projects/demo");
    fs::create_dir_all(&logs).unwrap();
    let secret = format!("PRIVATE {}", "🐦\"\n".repeat(4_000));
    let row = json!({"type":"user","message":{"content":secret}});
    fs::write(
        logs.join("01942906-c44c-7501-90cb-a471bc665c89.jsonl"),
        format!(
            "{row}\n{}\n",
            json!({"type":"custom-title","customTitle":"Demo"})
        ),
    )
    .unwrap();
    assert_eq!(request(home, json!({"op":"refresh"}))["changed"], true);
    let hit = &request(home, json!({"op":"query","q":"private"}))["rows"][0];
    assert_eq!(hit["role"], "user");
    let mut prepare = json!({
        "op":"assess-prepare","machine":"","kind":"prompt",
        "key":hit["key"], "sessionRevision":hit["sessionRevision"],
        "role":hit["role"], "at":hit["at"], "anchor":hit["anchor"], "turn":hit["turn"]
    });
    let first = request(home, prepare.clone());
    assert_eq!(first["allowed"], false);
    assert!(first["reason"].as_str().unwrap().contains("provider"));
    let reference = &first["reference"];
    let mut page = first.clone();
    assert!(page["next"].is_string());
    while !page["next"].is_null() {
        page = request(
            home,
            json!({"op":"assess-prepare","machine":"",
            "reference":reference,"cursor":page["next"]}),
        );
        assert_eq!(page["reference"], *reference);
    }
    prepare["machine"] = json!("remote");
    assert!(request(home, prepare)["error"].is_string());
    let cache = home.join("cache/workbench-search");
    let file = cache.join("reviews.sqlite3");
    assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    assert!(!String::from_utf8_lossy(&fs::read(file).unwrap()).contains("PRIVATE"));
    let refused = |op: &str| request(home, json!({"op":op,"reference":reference}))["code"].clone();
    assert_eq!(refused("assess-consent"), "unavailable");
    assert_eq!(refused("assess-run"), "cancelled");
    assert_eq!(refused("assess-lease"), "cancelled");
    let db = Connection::open(cache.join("index.sqlite3")).unwrap();
    db.execute_batch("BEGIN EXCLUSIVE").unwrap();
    // Stop works while the index is locked.
    for _ in 0..2 {
        assert_eq!(
            request(home, json!({"op":"assess-cancel","reference":reference})),
            json!({"cancelled":true})
        );
    }
    assert_eq!(refused("assess-consent"), "cancelled");
}
