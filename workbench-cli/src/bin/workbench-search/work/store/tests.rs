use super::Store;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use std::path::Path;

// All that the store has of a transcript after one more read.
fn saved(db: &Connection, path: &Path) -> Value {
    let store = Store::new(db, "/home/u").unwrap();
    let (row, log) = store.read("claude", path).unwrap();
    let keys = store.keys(row).unwrap().into_iter();
    let steps: Vec<_> = keys
        .map(|key| {
            let step = store.step(row, key.place).unwrap();
            assert_eq!(
                (&key.id, key.at, key.script),
                (&step.id, step.at, step.script)
            );
            json!([key.place, key.edit, step.script, step.record, step])
        })
        .collect();
    json!({"log":log,"steps":steps})
}

#[test]
fn a_saved_log_continues_at_any_line() {
    let at = |second: u32| format!("2026-01-02T03:04:{second:02}.000Z");
    let said = |second, content: Value| json!({"type":"user","timestamp":at(second),"message":{"content":content}});
    let call = |second, id: &str, name: &str, input: Value| {
        json!({"type":"assistant","timestamp":at(second),"message":{"model":"m","content":[
            {"type":"tool_use","id":id,"name":name,"input":input}]}})
    };
    let result = |second, id: &str, extra: Value| {
        json!({"type":"user","timestamp":at(second),"toolUseResult":extra,
            "message":{"content":[{"type":"tool_result","tool_use_id":id,"content":"ok"}]}})
    };
    let start = "herd.py start --run r --name look --template claude-reviewer";
    let lines: Vec<_> = [
        said(0, json!("first")),
        call(1, "c1", "Bash", json!({"command":start})),
        result(2, "c1", json!({"stdout":""})),
        call(3, "c2", "Bash", json!({"command":"cargo test"})),
        result(4, "c2", json!({"backgroundTaskId":"b1"})),
        call(5, "a1", "Agent", json!({"subagent_type":"reviewer"})),
        result(6, "a1", json!({"status":"async_launched","agentId":"x"})),
        call(7, "s1", "TaskStop", json!({"task_id":"b1"})),
        result(8, "s1", json!({})),
        said(9, json!("second")),
    ]
    .iter()
    .map(|line| format!("{line}\n"))
    .collect();
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("log.jsonl");
    let memory = || Connection::open_in_memory().unwrap();
    fs::write(&path, lines.concat()).unwrap();
    let whole = saved(&memory(), &path);
    assert_eq!(whole["steps"].as_array().unwrap().len(), 3);
    for split in 0..lines.len() {
        let db = memory();
        for lines in [&lines[..split], &lines[..]] {
            fs::write(&path, lines.concat()).unwrap();
            saved(&db, &path);
        }
        assert_eq!(saved(&db, &path), whole, "split at {split}");
    }
}
