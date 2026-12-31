//! Which records of a Claude Code or Codex log are messages.

use crate::fixture::install;
use crate::support::{Home, ID, SECOND, append, rollout, run};
use serde_json::json;
use std::fs;

#[test]
fn codex_profiles_split_archive_titles_and_no_automated_records() {
    let home = Home::new(&["codex-default", "codex-regular"]);
    let meta = json!({"type":"session_meta","payload":{"cwd":home.root(),"id":ID,"source":"cli"}});
    let user = json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","id":"m1","content":[{"type":"text","text":"orange slice"}]}}});
    let first = home.write(&format!("accounts/codex-default/.codex/sessions/2026/01/01/rollout-a-{ID}.jsonl"), &[
        meta.clone(),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for excluded"}]}}),
        user.clone(),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"orange slice"}]}}),
        json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","content":[{"type":"Text","text":"violet answer"}]}}}),
        json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"CommandExecution","aggregated_output":"excluded"}}}),
    ]);
    home.write(
        &format!("accounts/codex-default/.codex/sessions/2026/01/02/rollout-b-{ID}-split.jsonl"),
        &[
            meta.clone(),
            user.clone(),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"orange tree"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"old format"}}),
        ],
    );
    home.write(
        &format!("accounts/codex-regular/.codex/archived_sessions/rollout-{ID}.jsonl"),
        &[meta, user],
    );
    home.write(
        "accounts/codex-default/.codex/session_index.jsonl",
        &[json!({"id":ID,"thread_name":"Citrus archive"})],
    );
    home.write(&format!("accounts/codex-default/.codex/sessions/rollout-{SECOND}.jsonl"), &[
        json!({"type":"session_meta","payload":{"cwd":home.root(),"id":SECOND,"source":{"subagent":{}}}}),
        json!({"type":"event_msg","payload":{"type":"user_message","message":"excluded"}}),
    ]);
    home.run(json!({"op":"refresh"}));
    let row = home.query("citrus").remove(0);
    assert_eq!(row["profile"], "codex-default");
    assert_eq!(home.query("you:orange").len(), 2);
    let read = home.run(json!({"op":"read","key":row["key"]}));
    let texts: Vec<_> = read["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| &m["text"])
        .collect();
    assert_eq!(
        texts,
        ["orange slice", "violet answer", "orange tree", "old format"]
    );
    assert!(home.query("excluded").is_empty());
    fs::remove_file(first).unwrap();
    home.run(json!({"op":"refresh"}));
    assert!(home.query("violet").is_empty());
}

#[test]
fn queued_and_mirrored_events_are_one_message_but_repeated_prompts_remain() {
    let home = Home::new(&["claude-default"]);
    let path = home.claude("claude-default", ID, "Chat");
    for row in [
        json!({"type":"attachment","attachment":{"type":"queued_command","commandMode":"prompt","prompt":"repeat me"}}),
        json!({"type":"user","uuid":"one","message":{"content":"repeat me"}}),
        json!({"type":"user","uuid":"two","message":{"content":"repeat me"}}),
    ] {
        append(&path, row);
    }
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("you:repeat")[0]["count"], 2);
}

#[test]
fn a_worker_brief_excludes_the_entire_split_session() {
    let home = Home::new(&["codex-default"]);
    for (name, text) in [
        (
            "a",
            "Brief: inspect. Report: file. Coordinator: t1. Mode: worker",
        ),
        ("b", "followup"),
    ] {
        home.write(
            &format!("accounts/codex-default/.codex/sessions/rollout-{name}-{ID}.jsonl"),
            &[
                json!({"type":"session_meta","payload":{"cwd":home.root(),"id":ID,"source":"cli"}}),
                json!({"type":"event_msg","payload":{"type":"user_message","message":text}}),
            ],
        );
    }
    home.run(json!({"op":"refresh"}));
    assert!(home.query("followup").is_empty());
}

#[test]
fn slash_commands_keep_their_arguments_and_injected_rules_are_no_prompt() {
    let home = Home::new(&["claude-default", "codex-default"]);
    let user = |text: &str| json!({"type":"user","cwd":home.root(),"message":{"content":text}});
    home.write(&format!("accounts/claude-default/.claude/projects/test/{ID}.jsonl"), &[
        user("<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>"),
        user("<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>the login fix</command-args>"),
    ]);
    home.write(&format!("accounts/codex-default/.codex/sessions/rollout-{SECOND}.jsonl"), &[
        json!({"type":"session_meta","payload":{"cwd":home.root(),"id":SECOND,"source":"cli"}}),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<user_instructions>house rules"}]}}),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"paint it"}]}}),
    ]);
    home.run(json!({"op":"refresh"}));
    let row = home.query("you:login").remove(0);
    assert_eq!(row["name"], "/review the login fix");
    assert_eq!(row["at"], 0);
    assert!(home.query("house").is_empty());
    assert_eq!(home.query("paint")[0]["name"], "paint it");
}

#[test]
fn retain_legacy_messages_alongside_new_events_without_mirrors_or_injections() {
    let temp = install(&["codex-default"]);
    let home = temp.path();
    let user = |text: &str| json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":text}]}});
    let reply = |text: &str| json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":text}]}});
    rollout(
        home,
        "codex-default",
        ID,
        &[
            user("# AGENTS.md instructions for excluded"),
            user("original prompt"),
            reply("original answer"),
            user("<environment_context>excluded"),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
                {"type":"input_text","text":"<image>"},{"type":"input_image"},
                {"type":"input_text","text":"</image>"},{"type":"input_text","text":"<image name=\"screenshot\">"},{"type":"input_image"},
                {"type":"input_text","text":"</image>"},{"type":"input_text","text":"photo caption"}
            ]}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"UserMessage","id":"msg1","content":[{"type":"text","text":"photo caption"}]}}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","item":{"type":"AgentMessage","id":"msg2","content":[{"type":"Text","text":"photo answer"}]}}}),
            reply("photo answer"),
            user("again"),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"again"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"again"}}),
            user("<subagent_notification>excluded"),
        ],
    );
    run(home, json!({"op":"refresh"}));
    let key = run(home, json!({"op":"query"}))["rows"][0]["key"].clone();
    let rows = run(home, json!({"op":"read","key":key}));
    let texts: Vec<_> = rows["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| &v["text"])
        .collect();
    assert_eq!(
        texts,
        [
            "original prompt",
            "original answer",
            "photo caption",
            "photo answer",
            "again",
            "again"
        ]
    );
}
