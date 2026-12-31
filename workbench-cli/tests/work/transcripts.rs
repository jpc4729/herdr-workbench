//! Which records of a transcript are steps of the session.

use crate::fixture::lines;
use crate::lsof::lsof;
use crate::support::records::{bash, claude_session, codex_session, said, shell, stamp};
use crate::support::{AGENT, Home, ID, INNER, OTHER, ids, step, time};
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

#[test]
fn both_tools_give_the_same_shape() {
    for (tool, session) in [
        ("claude", claude_session as fn(&Home)),
        ("codex", codex_session),
    ] {
        let home = Home::new();
        session(&home);
        let reply = home.work(tool);
        let file = home.file("repo/a.rs");
        let mut steps = vec![
            json!({"agent":"","id":"ask","kind":"prompt","at":time(0),"end":time(0),
                "state":"done","text":"Fix the table","images":0}),
            json!({"agent":"","id":"edit","kind":"edit","at":time(1),"end":time(2),"state":"done",
                "files":[{"path":file,"change":"update","added":2,"removed":1}]}),
            json!({"agent":"","id":"test","kind":"command","at":time(3),"end":time(5),
                "state":"done","text":"cargo test","cwd":"/repo","folder":"/repo","exit":101,"test":true,"masked":false}),
            json!({"agent":"","id":"view","kind":"image","at":time(7),"end":time(8),
                "state":"done","path":"/shot.png"}),
            json!({"agent":AGENT,"id":"read","kind":"command","at":time(12),"end":time(13),
                "state":"done","text":"git diff","cwd":"/repo","folder":"/repo","exit":0,"test":false,"masked":false}),
        ];
        if tool == "claude" {
            // Only Claude writes to an agent with a tool.
            steps.push(json!({"agent":"","id":"again","kind":"tool","at":time(30),
                "end":time(31),"state":"done","name":"SendMessage","text":"","images":0}));
        }
        assert_eq!(
            reply,
            json!({
                "status":"ok",
                "session":{"tool":tool,"profile":format!("{tool}-default"),"id":ID,"cwd":home.path,"model":"model-a",
                    "start":time(0),"end":time(40)},
                "steps":steps,
                "files":[{"path":file,"checkout":home.path.join("repo"),"added":2,"removed":1,
                    "edits":1,"last":time(2)}],
                "agents":[{"id":AGENT,"type":"reviewer","name":"look","model":"model-a",
                    "parent":"","via":"native","recorded":true,"runs":[
                        {"id":"review","start":time(10),"end":time(20),"state":"done"},
                        {"id":"again","start":time(30),"end":time(40),"state":"done"}]}],
                "checkouts":[{"path":home.path.join("repo"),"files":1,"added":2,"removed":1,
                    "edits":1,"last":time(2)}],
                "cut":{"steps":0,"files":0,"agents":0},
            })
        );
    }
}

#[test]
fn a_split_with_another_session_header_cannot_supply_evidence() {
    let home = Home::new();
    let main = home.codex(ID, json!({}), &[shell(1, 2, ID, "own", "ls", json!(0))]);
    home.codex(
        &format!("{ID}_{AGENT}"),
        json!({"id": OTHER}),
        &[shell(3, 4, OTHER, "foreign", "cargo test", json!(0))],
    );
    lsof(&home.path, &[main]);
    assert_eq!(ids(&home.work("codex")), ["own"]);
}

#[test]
fn copied_records_count_once() {
    let home = Home::new();
    claude_session(&home);
    let path = format!("accounts/claude-default/.claude/projects/p/{ID}.jsonl");
    let mut text = fs::read_to_string(home.path.join(&path)).unwrap();
    // A resumed session can repeat a record, and a request repeats all of them.
    let copies: String = text
        .lines()
        .filter(|line| line.contains("\"edit\"") || line.contains("cargo test"))
        .map(|line| {
            let message = serde_json::from_str::<Value>(line).unwrap()["message"].clone();
            let blob = json!({"type":"api-request-blob","timestamp":stamp(50),"message":message});
            format!("{line}\n{blob}\n")
        })
        .collect();
    text.push_str(&copies);
    // The type can also come last.
    text.push_str("{\"message\":{\"content\":[{\"type\":\"tool_use\",\"id\":\"blob\",\"name\":\"Bash\"}]},\"type\":\"api-request-blob\"}\n");
    home.write(&path, &text);
    // An agent that forks the session starts with a copy of its records.
    let own = lines(&bash(12, "read", "git diff"));
    home.write(
        &format!("accounts/claude-default/.claude/projects/p/{ID}/subagents/agent-{AGENT}.jsonl"),
        &format!("{text}{own}"),
    );
    let reply = home.work("claude");
    assert_eq!(
        ids(&reply),
        ["ask", "edit", "test", "view", "read", "again"]
    );
    assert_eq!(step(&reply, "edit")["agent"], "");
    assert_eq!(reply["files"][0]["edits"], 1);
    assert_eq!(reply["agents"].as_array().unwrap().len(), 1);
    assert_eq!(reply["agents"][0]["runs"].as_array().unwrap().len(), 2);
}

#[test]
fn a_clear_shows_the_new_session_and_a_resume_the_old_one() {
    let home = Home::new();
    claude_session(&home);
    // Claude writes no transcript before the first prompt.
    home.show(OTHER);
    let empty = home.work("claude");
    assert_eq!(empty["session"]["id"], OTHER);
    for key in ["steps", "files", "agents"] {
        assert_eq!(empty[key], json!([]));
    }
    home.claude(OTHER, &[said(60, "new", json!("Next task"))]);
    assert_eq!(ids(&home.work("claude")), ["new"]);
    home.show(ID);
    assert_eq!(home.work("claude")["steps"].as_array().unwrap().len(), 6);

    codex_session(&home);
    let old = fs::read_to_string(home.path.join("open")).unwrap();
    let new = home.codex(OTHER, json!({}), &[]);
    lsof(&home.path, &[new]);
    let empty = home.work("codex");
    assert_eq!(empty["session"]["id"], OTHER);
    assert_eq!(empty["steps"], json!([]));
    // A rewound thread goes on in a second file.
    home.codex(
        &format!("{ID}_{INNER}"),
        json!({}),
        &[shell(50, 51, ID, "later", "ls", json!(0))],
    );
    fs::write(home.path.join("open"), old).unwrap();
    let reply = home.work("codex");
    assert_eq!(
        ids(&reply),
        ["ask", "edit", "test", "view", "read", "later"]
    );
}

#[test]
fn what_cannot_be_read_is_unknown() {
    let home = Home::new();
    let unknown = |tool: &str, reason: &str| {
        assert_eq!(
            home.request(tool),
            json!({"status":"unknown","reason":reason}),
            "{tool}"
        );
    };
    unknown("agy", "tool");
    unknown("grok", "tool");
    unknown("", "tool");
    unknown("claude", "session");
    unknown("codex", "session");
    claude_session(&home);
    let agent =
        format!("accounts/claude-default/.claude/projects/p/{ID}/subagents/agent-{AGENT}.jsonl");
    let main = format!("accounts/claude-default/.claude/projects/p/{ID}.jsonl");
    for path in [agent, main] {
        let path = home.path.join(path);
        fs::set_permissions(&path, fs::Permissions::from_mode(0o000)).unwrap();
        unknown("claude", "unreadable");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        home.work("claude");
    }
}

#[test]
fn a_malformed_record_hides_no_other_step() {
    for (tool, session) in [
        ("claude", claude_session as fn(&Home)),
        ("codex", codex_session),
    ] {
        let home = Home::new();
        session(&home);
        let before = home.work(tool);
        let path = if tool == "claude" {
            home.path.join(format!(
                "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
            ))
        } else {
            let open = fs::read_to_string(home.path.join("open")).unwrap();
            PathBuf::from(open.trim().strip_prefix('n').unwrap())
        };
        let bad = [
            "",
            "{\"type\":\"user\",\"message\":",
            "null",
            "[]",
            "{\"type\":7}",
            "{\"type\":\"user\",\"timestamp\":1,\"message\":{\"content\":[7,{\"type\":\"tool_result\"}]}}",
            "{\"type\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\"}]}}",
            "{\"type\":\"event_msg\",\"payload\":{\"type\":\"item_completed\",\"item\":[]}}",
        ]
        .join("\n");
        let text = fs::read_to_string(&path).unwrap();
        let mut mixed = String::new();
        for (i, line) in text.lines().enumerate() {
            mixed.push_str(line);
            mixed.push('\n');
            // The first line of a rollout names its session.
            if tool == "claude" || i > 0 {
                mixed.push_str(&bad);
                mixed.push('\n');
            }
        }
        fs::write(&path, mixed).unwrap();
        assert_eq!(home.work(tool), before);
    }
}

#[test]
fn only_a_prompt_of_the_user_is_a_prompt() {
    let home = Home::new();
    home.show(ID);
    let long = "é".repeat(1001);
    home.claude(
        ID,
        &[
            said(0, "clear", json!("<command-name>/clear</command-name>")),
            said(1, "mail", json!("<hc from=\"t1\">Done</hc>")),
            said(
                2,
                "look",
                json!([{"type":"text","text":"Like this"},{"type":"image","source":{"data":"AAAA"}}]),
            ),
            said(3, "long", json!(long)),
        ],
    );
    let reply = home.work("claude");
    assert_eq!(ids(&reply), ["look", "long"]);
    assert_eq!(step(&reply, "look")["images"], 1);
    assert_eq!(step(&reply, "look")["cut"], Value::Null);
    assert_eq!(step(&reply, "long")["cut"], true);
    assert_eq!(step(&reply, "long")["text"], long[..2000]);
}
