//! What fits in one reply, and the requests for the rest.

use crate::support::lsof;
use crate::{
    AGENT, Home, ID, activity, agent, bash, call, claude_session, codex_session, ids, item,
    refused, result, shell, step, time,
};
use serde_json::{Value, json};

const MANY: i64 = 300;

// A session with more work than a reply can hold. The reviewer, the failed test
// of `/first` and the file `f-0` are the oldest facts.
fn large_session(home: &Home, tool: &str) {
    let long = "x".repeat(900);
    let script = format!("cargo test {long}");
    let mut records = vec![shell(0, 1, ID, "first", &script, json!(101))];
    records[0]["payload"]["item"]["cwd"] = json!("/first");
    let mut calls = vec![
        call(0, "first", "Bash", json!({"command":script})),
        refused(1, "first", "Exit code 101"),
        call(
            1,
            "agent-0",
            "Agent",
            json!({"subagent_type":"reviewer","description":long}),
        ),
        result(2, "agent-0", "", json!({"agentId":"reviewer-0"})),
    ];
    calls[0]["cwd"] = json!("/first");
    for i in 1..=MANY {
        // Short and long names, so that a later one can fit where another did not.
        let folder = if i % 7 == 0 { "short" } else { &long };
        let (test, file) = (
            format!("test-{i}"),
            home.file(&format!("repo/{folder}/f-{i}")),
        );
        let text = format!("cargo test {i} {long}");
        records.push(shell(i, i, ID, &test, &text, json!(0)));
        let change = json!({"type":"FileChange","id":format!("edit-{i}"),"status":"completed",
            "changes":{file.clone():{"type":"add","content":"1\n"}}});
        records.push(item(i, i, ID, change));
        calls.extend(bash(i, &test, &text));
        let edit = json!({"file_path":file,"content":"1\n"});
        calls.push(call(i, &format!("edit-{i}"), "Write", edit));
        calls.push(result(i, &format!("edit-{i}"), "", json!({})));
        let (agent, clerk) = (
            format!("agent-{i}"),
            json!({"subagent_type":"clerk","description":long}),
        );
        calls.push(call(i, &agent, "Agent", clerk));
        calls.push(result(
            i,
            &agent,
            "",
            json!({"agentId":format!("clerk-{i}")}),
        ));
    }
    if tool == "claude" {
        home.show(ID);
        home.claude(ID, &calls);
    } else {
        lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    }
}

#[test]
fn a_cut_reply_keeps_the_facts_and_a_request_gives_the_rest() {
    for tool in ["claude", "codex"] {
        let home = Home::new();
        large_session(&home, tool);
        // `run` checks the size of each reply.
        let reply = home.work(tool);
        let count =
            |reply: &Value, key: &str| i64::try_from(reply[key].as_array().unwrap().len()).unwrap();
        for (key, total) in [
            ("steps", 2 * MANY + 1),
            ("files", MANY),
            ("tests", MANY + 1),
        ] {
            let cut = reply["cut"][key].as_i64().unwrap();
            assert!(cut > 0, "{key}");
            assert_eq!(count(&reply, key) + cut, total, "{key}");
        }
        let checkouts = reply["checkouts"].as_array().unwrap();
        let sums = checkouts
            .iter()
            .map(|c| [&c["files"], &c["added"], &c["last"]]);
        assert_eq!(
            json!(sums.collect::<Vec<_>>()),
            json!([[MANY, MANY, time(MANY)]])
        );
        let tests = reply["tests"].as_array().unwrap();
        assert_eq!(
            (&tests[0]["id"], &tests[0]["exit"]),
            (&json!("first"), &json!(101))
        );
        assert_eq!(tests.last().unwrap()["id"], format!("test-{MANY}"));
        if tool == "claude" {
            assert!(reply["cut"]["agents"].as_u64().unwrap() > 0);
            assert_eq!(agent(&reply, "reviewer-0")["runs"][0]["end"], time(2));
            assert_eq!(
                reply["agents"].as_array().unwrap().last().unwrap()["id"],
                format!("clerk-{MANY}")
            );
        }

        let mut seen: Vec<String> = Vec::new();
        let mut page = reply.clone();
        loop {
            seen.splice(0..0, ids(&page).into_iter().map(str::to_owned));
            if page["cut"]["steps"] == 0 {
                break;
            }
            page = home.ask(tool, &json!({"before":ids(&page)[0]}));
        }
        let mut expected = vec!["first".to_owned()];
        expected.extend((1..=MANY).flat_map(|i| [format!("test-{i}"), format!("edit-{i}")]));
        assert_eq!(seen, expected);

        let mut files = 0;
        let mut page = reply;
        loop {
            files += count(&page, "files");
            if page["cut"]["files"] == 0 {
                break;
            }
            let last = page["files"].as_array().unwrap().last().unwrap()["path"].clone();
            page = home.ask(tool, &json!({"files":last}));
        }
        assert_eq!(files, MANY);
        for extra in [
            json!({"before":"no"}),
            json!({"output":"no"}),
            json!({"files":"no"}),
        ] {
            let missing = json!({"status":"unknown","reason":"missing"});
            assert_eq!(home.ask(tool, &extra), missing);
        }
    }
}

#[test]
fn an_older_page_names_the_agents_of_its_steps() {
    let home = Home::new();
    claude_session(&home);
    let page = home.ask("claude", &json!({"before":"again"}));
    assert_eq!(ids(&page), ["ask", "edit", "test", "view", "read"]);
    assert_eq!(agent(&page, AGENT)["type"], "reviewer");
    let page = home.ask("claude", &json!({"before":"read"}));
    assert_eq!(page["agents"], json!([]));
}

#[test]
fn one_step_with_very_many_files_or_runs_fits() {
    let home = Home::new();
    let changes: serde_json::Map<_, _> = (0..5000)
        .map(|i| {
            (
                home.file(&format!("repo/{i}")),
                json!({"type":"add","content":"1\n"}),
            )
        })
        .collect();
    let edit = json!({"type":"FileChange","id":"edit","status":"completed","changes":changes});
    let mut records = vec![item(0, 0, ID, edit)];
    for i in 1..1000 {
        records.push(activity(i, ID, AGENT, "started"));
        records.push(activity(i, ID, AGENT, "completed"));
    }
    lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    let reply = home.work("codex");
    let edit = step(&reply, "edit");
    let shown = edit["files"].as_array().unwrap().len();
    assert_eq!(json!(5000 - shown), edit["more"]);
    let agent = agent(&reply, AGENT);
    let runs = agent["runs"].as_array().unwrap();
    assert_eq!(json!(999 - runs.len()), agent["more"]);
    assert_eq!(runs.last().unwrap()["end"], time(999));
    assert_eq!(reply["checkouts"][0]["files"], 5000);
}

#[test]
fn the_output_of_a_step_comes_only_for_its_id() {
    for (tool, session) in [
        ("claude", claude_session as fn(&Home)),
        ("codex", codex_session),
    ] {
        let home = Home::new();
        session(&home);
        assert!(!home.work(tool).to_string().contains("hidden-text"));
        let output = |id: &str| {
            let reply = home.ask(tool, &json!({"output":id}));
            assert_eq!(reply["status"], "ok");
            assert_eq!(reply["step"], *step(&home.work(tool), id));
            assert!(!reply.to_string().contains("AAAA"));
            reply["output"].clone()
        };
        let test = if tool == "claude" {
            "Exit code 101\nhidden-text"
        } else {
            "hidden-text"
        };
        assert_eq!(output("test"), json!({"text":test}));
        assert!(
            output("edit")["text"]
                .as_str()
                .unwrap()
                .ends_with(" same\n-old\n+new\n+more\n")
        );
        assert_eq!(output("ask"), Value::Null);
        // The image itself stays in the transcript.
        assert!(matches!(output("view")["text"].as_str(), None | Some("")));
    }
}

#[test]
fn a_long_output_gives_its_end() {
    let home = Home::new();
    let mut run = shell(0, 1, ID, "long", "ls", json!(0));
    run["payload"]["item"]["aggregated_output"] = json!("\"\u{1b}\u{e9}\n".repeat(200_000) + "end");
    lsof(&home.path, &[home.codex(ID, json!({}), &[run])]);
    let output = &home.ask("codex", &json!({"output":"long"}))["output"];
    assert_eq!(output["cut"], true);
    let text = output["text"].as_str().unwrap();
    assert!(text.ends_with("\u{e9}\nend") && text.len() > 100_000);
}

#[test]
fn a_request_can_come_on_stdin() {
    let home = Home::new();
    claude_session(&home);
    let extra = json!({"command":"cargo test"});
    let request = home.query("claude", &extra).to_string();
    let reply: Value = serde_json::from_slice(&home.run(&[], request.as_bytes())).unwrap();
    assert_eq!(reply, home.ask("claude", &extra));
    assert_eq!(reply["step"]["exit"], 101);
    let large = format!(
        "{{\"op\":\"work\",\"secret\":\"{}\"}}",
        "s".repeat(1024 * 1024)
    );
    for input in ["", "{\"secret\":", "[\"secret\"]", &large] {
        let reply: Value = serde_json::from_slice(&home.run(&[], input.as_bytes())).unwrap();
        assert_eq!(reply.as_object().unwrap().len(), 1);
        let error = reply["error"].as_str().unwrap();
        assert!(!error.contains("secret") && !error.contains("sss"));
    }
}
