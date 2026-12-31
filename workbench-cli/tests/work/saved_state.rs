//! The saved state changes no answer, stays private and goes with its transcript.

use crate::fixture::lines;
use crate::lsof::lsof;
use crate::support::records::{bash, claude_session, item, said, shell, stamp};
use crate::support::{AGENT, Home, ID, OTHER, append, ids, step};
use serde_json::json;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::time::{Duration, SystemTime};

#[test]
fn the_store_keeps_no_more_of_a_prompt_than_a_reply_shows() {
    // Two long prompts that differ only after the part that a reply shows.
    let start = "word ".repeat(300);
    let (one, two) = (format!("{start}tail-one"), format!("{start}tail-two"));
    let home = Home::new();
    home.show(ID);
    let queued = |second, id: &str, text: &str| {
        json!({"type":"attachment","uuid":id,"timestamp":stamp(second),"attachment":{
            "type":"queued_command","commandMode":"prompt","prompt":text}})
    };
    home.claude(
        ID,
        &[
            queued(0, "queued", &one),
            said(1, "said", json!(one)),
            queued(2, "other", &one),
            said(3, "last", json!(two)),
        ],
    );
    // The conversation repeats a prompt that waited, but not another one.
    let reply = home.same_as_first("claude", "long prompts");
    assert_eq!(ids(&reply), ["said", "other", "last"]);
    assert_eq!(step(&reply, "last")["cut"], true);

    // An old and a new record of the same Codex message count once.
    let old = |second, text: &str| {
        json!({"timestamp":stamp(second),"type":"response_item","payload":{
            "type":"message","role":"user","content":[{"type":"input_text","text":text}]}})
    };
    let new = |second, id: &str, text: &str| {
        let content = json!([{"type":"text","text":text}]);
        item(
            second,
            second,
            ID,
            json!({"type":"UserMessage","id":id,"content":content}),
        )
    };
    let records = [
        old(0, &one),
        new(1, "one", &one),
        old(2, &two),
        new(3, "again", &one),
    ];
    lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    let reply = home.same_as_first("codex", "long prompts");
    assert_eq!(ids(&reply).len(), 3);
    assert!(home.holds("word word") && !home.holds("tail-"));
}

#[test]
fn a_changed_transcript_gives_the_same_result_as_a_first_read() {
    for tool in ["claude", "codex"] {
        let home = Home::new();
        home.show(ID);
        let run = |second: i64, id: &str, script: &str| {
            if tool == "claude" {
                lines(&bash(second, id, script))
            } else {
                lines(&[shell(second, second + 1, ID, id, script, json!(0))])
            }
        };
        let header = if tool == "claude" {
            lines(&[said(0, "ask", json!("Fix it"))])
        } else {
            fs::read_to_string(home.codex(ID, json!({}), &[])).unwrap()
        };
        let path = if tool == "claude" {
            home.write(
                &format!("accounts/claude-default/.claude/projects/p/{ID}.jsonl"),
                &header,
            )
        } else {
            home.codex(ID, json!({}), &[])
        };
        lsof(&home.path, std::slice::from_ref(&path));
        let check = |about: &str, expected: &[&str]| {
            let reply = home.same_as_first(tool, about);
            let ids: Vec<_> = ids(&reply).into_iter().filter(|id| *id != "ask").collect();
            assert_eq!(ids, expected, "{tool}: {about}");
        };
        check("start", &[]);
        append(&path, &run(1, "one", "cargo test"));
        check("append", &["one"]);
        let next = run(3, "two", "ls");
        let (half, rest) = next.split_at(next.len() - 9);
        append(&path, half);
        // Claude has the call in an earlier line than the result.
        let started: &[&str] = if tool == "claude" {
            &["one", "two"]
        } else {
            &["one"]
        };
        check("half a line", started);
        append(&path, rest);
        check("the other half", &["one", "two"]);
        append(&path, &run(5, "one", "cargo test"));
        check("a copy", &["one", "two"]);

        let text = header.clone() + &run(1, "six", "cargo test") + &next;
        fs::write(&path, &text).unwrap();
        check("rewrite", &["six", "two"]);
        fs::write(&path, text.replace("six", "ten")).unwrap();
        check("a rewrite of the same size", &["ten", "two"]);
        let long = text + &lines(&[json!({"padding": "x".repeat(80_000)})]);
        fs::write(&path, &long).unwrap();
        check("long transcript", &["six", "two"]);
        fs::write(&path, long.replace("six", "ten") + &run(5, "end", "ls")).unwrap();
        check(
            "rewrite before the last 64 KiB and append",
            &["ten", "two", "end"],
        );
        fs::write(&path, header.clone() + &run(1, "ten", "cargo test")).unwrap();
        check("truncation", &["ten"]);
        fs::write(&path, &header).unwrap();
        append(&path, &(run(1, "new", "ls") + &next + &run(5, "end", "ls")));
        check("truncation and growth", &["new", "two", "end"]);
        let other = home.write(
            "other",
            &(fs::read_to_string(&path).unwrap() + &run(7, "x", "ls")),
        );
        fs::rename(other, &path).unwrap();
        check("another file", &["new", "two", "end", "x"]);
    }
}

#[test]
fn the_saved_state_is_private_and_goes_with_its_transcript() {
    let home = Home::new();
    claude_session(&home);
    let old = bash(60, "gone", "echo a-deleted-command");
    home.claude(OTHER, &old);
    let folder = home.path.join("cache/workbench-search");
    let holds = |text: &str| home.holds(text);
    home.show(OTHER);
    home.work("claude");
    assert!(holds("a-deleted-command") && holds(OTHER));
    fs::remove_file(home.path.join(format!(
        "accounts/claude-default/.claude/projects/p/{OTHER}.jsonl"
    )))
    .unwrap();
    home.show(ID);
    home.work("claude");
    assert!(!holds("a-deleted-command") && !holds(OTHER));
    // Its image and the output of its test are not there.
    assert!(holds("cargo test") && !holds("AAAA") && !holds("hidden-text"));
    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&folder), 0o700);
    for entry in folder.read_dir().unwrap() {
        assert_eq!(mode(&entry.unwrap().path()), 0o600);
    }

    // Without a private folder it reads from the start and saves nothing.
    let saved = home.work("claude");
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
    fs::remove_file(folder.join("work.sqlite3")).unwrap();
    assert_eq!(home.work("claude"), saved);
    assert_eq!(folder.read_dir().unwrap().count(), 0);
}

#[test]
fn the_saved_state_of_an_old_transcript_goes_when_it_is_not_shown() {
    let home = Home::new();
    let write = |id: &str, text: &str, days: u64| {
        // Large enough that a drop makes the file smaller.
        let runs = (0..500).flat_map(|i| bash(i, &format!("{text}-{i}"), &format!("echo {text}")));
        home.claude(id, &runs.collect::<Vec<_>>());
        let file = fs::File::options()
            .append(true)
            .open(home.path.join(format!(
                "accounts/claude-default/.claude/projects/p/{id}.jsonl"
            )))
            .unwrap();
        let age = Duration::from_secs(days * 24 * 60 * 60);
        file.set_modified(SystemTime::now() - age).unwrap();
    };
    let show = |id: &str| {
        home.show(id);
        home.work("claude")
    };
    let size = || {
        let path = home.path.join("cache/workbench-search/work.sqlite3");
        fs::metadata(path).unwrap().len()
    };
    write(ID, "recent-text", 13);
    write(OTHER, "old-text", 15);
    show(ID);
    let old = show(OTHER);
    assert!(home.holds("recent-text") && home.holds("old-text"));
    let full = size();
    // A read that saves nothing drops nothing.
    show(ID);
    assert!(home.holds("old-text"));

    home.claude(AGENT, &bash(0, "small", "ls"));
    show(AGENT);
    assert!(home.holds("recent-text") && !home.holds("old-text"));
    assert!(size() < full * 3 / 4);

    home.show(OTHER);
    assert_eq!(home.same_as_first("claude", "after a drop"), old);
    assert!(home.holds("old-text"));
}
