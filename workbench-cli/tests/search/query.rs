//! Which sessions a search finds, their order and their counts.

use crate::support::{Home, ID, SECOND, append};
use serde_json::json;
use std::fs;

#[test]
fn role_boundaries_prefix_phrase_rank_count_page_and_exact_anchor() {
    let home = Home::new(&["claude-default", "claude-regular", "claude-team1"]);
    let file = home.claude("claude-team1", ID, "Zulu");
    home.claude("claude-default", ID, "Quick selection");
    home.claude("claude-regular", SECOND, "Alpha");
    for row in [
        json!({"type":"assistant","message":{"content":[{"type":"text","text":"quick response"},{"type":"tool_use","text":"excluded"}]}}),
        json!({"type":"user","message":{"content":[{"type":"text","text":"Quick green apple"},{"type":"tool_result","content":"excluded"}]}}),
        json!({"type":"user","isMeta":true,"message":{"content":"excluded"}}),
        json!({"type":"user","isCompactSummary":true,"message":{"content":"excluded"}}),
        json!({"type":"user","message":{"content":"<task-notification>excluded"}}),
        json!({"type":"user","message":{"content":"another quick selection"}}),
    ] {
        append(&file, row);
    }
    assert_eq!(home.run(json!({"op":"refresh"}))["changed"], true);
    assert_eq!(home.run(json!({"op":"refresh"}))["changed"], false);
    let rows = home.query("qui");
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["profile"], "claude-default");
    assert_eq!(rows[1]["at"], 2);
    assert_eq!(rows[1]["role"], "user");
    assert_eq!(rows[1]["count"], 3);
    assert!(
        rows[1]["excerpt"]
            .as_str()
            .unwrap()
            .contains("Quick green apple")
    );
    assert_eq!(home.query("ai:quick")[0]["count"], 1);
    assert_eq!(home.query("you:")[0]["role"], "user");
    assert_eq!(home.query("you:\"green apple\"")[0]["count"], 1);
    assert!(home.query("\"quick apple\"").is_empty());
    assert!(home.query("excluded").is_empty());
    assert!(home.query("tool:codex").is_empty());
    assert!(home.query("repo:nosuchfolder").is_empty());
    let cwd = rows[0]["cwd"].as_str().unwrap();
    let part = &cwd[..cwd.len() - 1];
    assert_eq!(home.query(&format!("repo:\"{cwd}/\"")).len(), 3);
    assert_eq!(home.query(&format!("repo:\"{part}\"")).len(), 3);
    assert!(home.query(&format!("repo:\"{part}/\"")).is_empty());
    assert_eq!(home.query("after:7d tool:claude is:saved").len(), 3);
    let page = home.run(json!({"op":"query","sort":"name","limit":1,"offset":1}));
    assert_eq!(page["rows"][0]["name"], "Quick selection");
    assert_eq!(page["more"], true);
    let read = home.run(json!({"op":"read","key":rows[1]["key"],"at":rows[1]["at"],"limit":2}));
    assert_eq!(read["offset"], 1);
    assert_eq!(
        read["messages"][1],
        json!({"at":2,"text":"Quick green apple","role":"user"})
    );
    assert_eq!(read["more"], true);
    let tail = home.run(json!({"op":"read","key":rows[1]["key"],"offset":3}));
    assert_eq!(tail["messages"][0]["text"], "another quick selection");
    assert_eq!(tail["more"], false);
    let empty = home.run(json!({"op":"read","key":rows[1]["key"],"cursor":{"offset":4}}));
    assert_eq!(empty["prev"], json!({"offset":3,"byte":0,"reverse":true}));
    let prompts =
        home.run(json!({"op":"read","key":rows[1]["key"],"prompts":true,"offset":1,"limit":1}));
    assert_eq!(prompts["messages"][0]["at"], 2);
    assert_eq!(prompts["more"], true);
}

#[test]
fn pages_detect_reordered_or_removed_matches() {
    let home = Home::new(&["claude-default"]);
    let first = home.claude("claude-default", ID, "Alpha");
    home.claude("claude-default", SECOND, "Bravo");
    home.run(json!({"op":"refresh"}));
    let page = |offset| home.run(json!({"op":"query","sort":"name","limit":1,"offset":offset}));
    let revision = page(0)["revision"].clone();
    assert_eq!(page(1)["revision"], revision);
    fs::remove_file(first).unwrap();
    home.run(json!({"op":"refresh"}));
    assert_ne!(page(1)["revision"], revision);
}

#[test]
fn recent_sessions_go_by_the_later_of_close_and_last_message() {
    const THIRD: &str = "01942906-c44c-7501-90cb-a471bc665c91";
    let home = Home::new(&["claude-default", "claude-team1"]);
    let folder = home.root().join("worktree");
    fs::create_dir(&folder).unwrap();
    for (id, name) in [(ID, "Alpha"), (SECOND, "Bravo")] {
        home.claude("claude-default", id, name);
    }
    home.write(
        &format!("accounts/claude-team1/.claude/projects/test/{THIRD}.jsonl"),
        &[json!({"type":"user","cwd":folder,"sessionId":THIRD,"message":{"content":"Charlie"}})],
    );
    home.run(json!({"op":"refresh"}));
    fs::remove_dir(&folder).unwrap();
    let list = |limit, closed| {
        home.run(json!({"op":"query","q":"is:saved","sort":"closed","limit":limit,"closed":closed}))
    };
    let (alpha, bravo) = (
        format!("claude-default:{ID}"),
        format!("claude-default:{SECOND}"),
    );
    // Bravo closed last. Alpha got a message after its terminal closed, so that old time does not count.
    let late = 4_000_000_000_000_i64;
    let first = list(1, json!({&alpha:1,&bravo:late}));
    assert_eq!(first["rows"][0]["key"], bravo);
    assert_eq!(first["rows"][0]["closed"], late);
    assert_eq!(first["more"], true);
    assert_eq!(
        list(1, json!({&alpha:late,&bravo:1}))["rows"][0]["key"],
        alpha
    );
    let all = list(9, json!({&alpha:1}))["rows"].clone();
    let times: Vec<_> = all
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["time"].as_i64().unwrap())
        .collect();
    assert_eq!(times.len(), 3);
    assert!(times.is_sorted_by(|a, b| a >= b), "{times:?}");
    for s in all.as_array().unwrap() {
        assert_eq!(s["gone"] == true, s["cwd"] == json!(folder), "{s}");
    }
    // `after:` goes by the same time as the order.
    for (closed, found) in [(1, 0), (late, 1)] {
        let page = home.run(json!({"op":"query","q":"after:0d","closed":{&alpha:closed}}));
        assert_eq!(page["counts"]["all"], found);
    }
    // Other searches do not look at the folders.
    assert!(
        home.query("")
            .iter()
            .all(|s| s["gone"].is_null() && s["closed"].is_null())
    );
}

#[test]
fn a_title_match_keeps_its_rank_and_opens_the_matching_message() {
    let home = Home::new(&["claude-default"]);
    let file = home.claude("claude-default", ID, "Bold typography");
    append(
        &file,
        json!({"type":"assistant","message":{"content":"avoid bold headings"}}),
    );
    let other = home.claude("claude-default", SECOND, "Design");
    append(
        &other,
        json!({"type":"user","message":{"content":"bold text"}}),
    );
    home.run(json!({"op":"refresh"}));
    let rows = home.query("bold");
    let hit = &rows[0];
    assert_eq!(hit["name"], "Bold typography");
    assert_eq!(hit["at"], 1);
    assert_eq!(hit["role"], "assistant");
    assert_eq!(hit["excerpt"], "avoid bold headings");
    assert!(hit["anchor"].is_string());
}

#[test]
fn live_overlay_counts_identity_and_recovery() {
    let home = Home::new(&["claude-default", "claude-team1"]);
    let transcript = home.claude("claude-team1", ID, "Same");
    home.claude("claude-default", ID, "Same");
    home.write(
        "accounts/claude-team1/.claude/sessions/42.json",
        &[json!({"pid":42,"sessionId":ID,"cwd":home.root()})],
    );
    let live = json!([{"pid":42,"tool":"claude","name":"Same","cwd":home.root(),"terminal":"studio/t2","time":1,"state":"blocked"}]);
    let current = home.run(json!({"op":"identify","live":live}));
    assert_eq!(current["live"][0]["profile"], "claude-team1");
    home.run(json!({"op":"refresh"}));
    let page = home.run(json!({"op":"query","state":"blocked","live":live,"limit":1}));
    assert_eq!(
        page["counts"],
        json!({"all":2,"blocked":1,"completed":0,"running":0,"idle":0})
    );
    assert_eq!(page["rows"][0]["profile"], "claude-team1");
    assert_eq!(page["rows"][0]["terminal"], "studio/t2");
    let mut renamed = live.clone();
    renamed[0]["time"] = json!(4_000_000_000_000_i64);
    renamed[0]["name"] = json!("Terminal label");
    for title in ["Same", "Terminal label"] {
        let result = home.run(json!({"op":"query","state":"blocked","live":renamed,"q":title}));
        assert_eq!(result["rows"][0]["name"], title);
        assert_eq!(result["rows"][0]["terminal"], "studio/t2");
        assert_eq!(result["rows"][0]["time"], renamed[0]["time"]);
        assert_eq!(result["rows"][0]["savedTime"], page["rows"][0]["time"]);
    }
    assert_eq!(
        home.run(json!({"op":"query","q":"is:saved","live":live}))["rows"][0]["profile"],
        "claude-default"
    );
    assert_eq!(
        home.run(json!({"op":"query","q":"is:running","live":live}))["rows"],
        json!([])
    );
    let same_name = json!([
        {"tool":"claude","name":"Review","terminal":"t3","state":"running","cwd":"/src/project/fix"},
        {"tool":"claude","name":"Review","terminal":"t4","state":"running","cwd":"/src/other/fix"}
    ]);
    let targeted =
        home.run(json!({"op":"query","q":"is:running tool:claude repo:project","live":same_name}));
    assert_eq!(targeted["rows"][0]["terminal"], "t3");
    assert_eq!(targeted["counts"]["all"], 1);
    let key = &page["rows"][0]["key"];
    fs::remove_file(transcript).unwrap();
    assert!(home.run(json!({"op":"validate","key":key}))["error"].is_string());
}

#[test]
fn names_match_without_accents_as_messages_do() {
    let home = Home::new(&["claude-default"]);
    home.claude("claude-default", ID, "Café plan");
    home.run(json!({"op":"refresh"}));
    let live =
        json!([{"tool":"claude","name":"Résumé","terminal":"t1","state":"running","cwd":"/src"}]);
    for q in ["cafe", "CAFÉ pl", "\"cafe plan\""] {
        assert_eq!(home.query(q).len(), 1, "{q}");
    }
    assert!(home.query("\"cafe pl\"").is_empty());
    let page = home.run(json!({"op":"query","q":"resume","live":live}));
    assert_eq!(page["rows"][0]["terminal"], "t1");
}

#[test]
fn two_terminals_on_one_session_keep_their_own_rows() {
    let home = Home::new(&["claude-default"]);
    home.claude("claude-default", ID, "Shared");
    let live: Vec<_> = [(41, "blocked"), (42, "running")]
        .iter()
        .map(|(pid, state)| {
            home.write(
                &format!("accounts/claude-default/.claude/sessions/{pid}.json"),
                &[json!({"pid":pid,"sessionId":ID,"cwd":home.root()})],
            );
            json!({"pid":pid,"tool":"claude","name":"Shared","cwd":home.root(),"terminal":format!("t{pid}"),"state":state})
        })
        .collect();
    home.run(json!({"op":"refresh"}));
    let page = home.run(json!({"op":"query","live":live}));
    assert_eq!(
        page["counts"],
        json!({"all":2,"blocked":1,"completed":0,"running":1,"idle":0})
    );
}
