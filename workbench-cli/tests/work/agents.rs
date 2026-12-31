//! The agents of a session, their runs and the reports of the reviewers.

use crate::fixture::lines;
use crate::lsof::lsof;
use crate::support::records::{
    activity, bash, call, claude_session, codex_session, event, item, notice, result, said, shell,
    stamp, turn,
};
use crate::support::{AGENT, Home, ID, INNER, OTHER, agent, append, ids, step, time};
use serde_json::{Value, json};
use std::fs;

#[test]
fn only_the_finished_review_has_its_report_and_it_stays_out_of_the_cache() {
    let home = Home::new();
    let finding = "P1 form.rs:5 loses the input.";
    let verdict = "VERDICT: not ready | Input lost";
    let report = format!("{finding}\n{}\n{verdict}", "x".repeat(10_000));
    claude_session(&home);
    home.claude_agent(
        AGENT,
        &json!({"agentType":"reviewer"}),
        &[
            json!({"type":"assistant","timestamp":stamp(39),"isSidechain":true,"message":{
            "stop_reason":"end_turn","content":[{"type":"text","text":report}]}}),
        ],
    );
    home.claude_agent(
        OTHER,
        &json!({"agentType":"reviewer"}),
        &[
            said(32, "other", json!("Check the output.")),
            json!({"type":"assistant","timestamp":stamp(38),"message":{
                "stop_reason":"end_turn","content":"VERDICT: ready | Output kept"}}),
        ],
    );
    codex_session(&home);
    home.codex(
        AGENT,
        json!({"source":{"subagent":{"thread_spawn":{"parent_thread_id":ID,"agent_role":"reviewer"}}}}),
        &[
            turn(10, "review", "task_started"),
            turn(20, "review", "task_complete"),
            turn(30, "again", "task_started"),
            event(
                40,
                json!({"type":"task_complete","turn_id":"again","last_agent_message":report}),
            ),
        ],
    );
    for tool in ["claude", "codex"] {
        let reply = home.work(tool);
        if tool == "claude" {
            assert_eq!(
                agent(&reply, OTHER)["runs"][0]["report"],
                "VERDICT: ready | Output kept"
            );
        }
        let runs = &agent(&reply, AGENT)["runs"];
        assert_eq!(runs[0]["report"], Value::Null, "{tool}");
        let shown = runs[1]["report"].as_str().unwrap();
        assert!(
            shown.starts_with(finding) && shown.ends_with(verdict),
            "{tool}"
        );
        assert!(shown.len() < report.len());
        assert!(!home.holds("Input lost"));
        assert_eq!(home.same_as_first(tool, "review"), reply);
    }
}

#[test]
fn claude_subagents_and_workflow_agents_count() {
    let home = Home::new();
    claude_session(&home);
    let write = |id| {
        [
            call(
                14,
                id,
                "Write",
                json!({"file_path":home.file("notes/b.md"),"content":"1\n2\n"}),
            ),
            result(15, id, "", json!({"type":"create","structuredPatch":[]})),
        ]
    };
    home.claude_agent(
        "inner",
        &json!({"agentType":"clerk","toolUseId":"start","spawnDepth":2}),
        &write("write"),
    );
    home.claude_agent(
        AGENT,
        &json!({"agentType":"reviewer","spawnDepth":1}),
        &[call(13, "start", "Agent", json!({}))],
    );
    home.write(
        &format!(
            "accounts/claude-default/.claude/projects/p/{ID}/subagents/workflows/w/agent-flow.jsonl"
        ),
        &lines(&write("flow")),
    );
    home.write(
        &format!(
            "accounts/claude-default/.claude/projects/p/{ID}/subagents/workflows/w/journal.jsonl"
        ),
        "{}\n",
    );
    let reply = home.work("claude");
    assert_eq!(step(&reply, "write")["agent"], "inner");
    assert_eq!(step(&reply, "flow")["agent"], "flow");
    assert_eq!(agent(&reply, "inner")["type"], "clerk");
    assert_eq!(agent(&reply, "inner")["parent"], AGENT);
    // The folder is in no checkout, and it is gone.
    assert_eq!(
        reply["files"][0],
        json!({"path":home.file("notes/b.md"),"checkout":null,"added":4,"removed":0,
            "edits":2,"last":time(15)})
    );
}

#[test]
fn codex_subagents_count_with_their_own_rollouts() {
    let home = Home::new();
    let main = home.codex(ID, json!({}), &[activity(1, ID, AGENT, "started")]);
    home.codex(
        AGENT,
        json!({"parent_thread_id":ID}),
        &[
            activity(2, AGENT, INNER, "started"),
            // This writes to the main session, which is not an agent.
            activity(3, AGENT, ID, "interacted"),
            // This one writes to another session, whose work is not its own.
            activity(3, AGENT, OTHER, "interacted"),
        ],
    );
    let moved = json!({"type":"FileChange","id":"move","status":"completed","changes":{
        home.file("repo/old.rs"):{"type":"update","unified_diff":"@@ -1 +1 @@\n-a\n+b\n",
            "move_path":home.file("repo/new.rs")}}});
    home.codex(
        INNER,
        json!({"parent_thread_id":AGENT,"agent_role":"clerk"}),
        &[
            item(4, 5, INNER, moved),
            shell(6, 7, INNER, "inner", "ls", json!(0)),
        ],
    );
    // Another session of the same profile.
    home.codex(
        OTHER,
        json!({}),
        &[shell(6, 7, OTHER, "other", "ls", json!(0))],
    );
    lsof(&home.path, &[main]);
    let reply = home.work("codex");
    assert_eq!(ids(&reply), ["move", "inner"]);
    assert_eq!(step(&reply, "inner")["agent"], INNER);
    assert_eq!(agent(&reply, INNER)["parent"], AGENT);
    assert!(
        reply["agents"]
            .as_array()
            .unwrap()
            .iter()
            .all(|a| a["id"] != ID)
    );
    let files: Vec<_> = reply["files"].as_array().unwrap().iter().collect();
    assert_eq!(files.len(), 2);
    assert_eq!(files[0]["path"], json!(home.path.join("repo/new.rs")));
    assert_eq!(files[0]["added"], 1);
}

#[test]
fn a_codex_fork_counts_copied_records_once() {
    let home = Home::new();
    let shared = [
        turn(0, "first", "task_started"),
        shell(1, 2, ID, "shared", "cargo test", json!(0)),
        turn(3, "first", "task_complete"),
    ];
    let start = activity(4, ID, AGENT, "started");
    let main = home.codex(ID, json!({}), &[&shared[..], &[start]].concat());
    home.codex(
        AGENT,
        json!({"parent_thread_id":ID}),
        &[
            &shared[..],
            &[
                turn(5, "own", "task_started"),
                shell(6, 7, AGENT, "own-step", "ls", json!(0)),
            ],
        ]
        .concat(),
    );
    lsof(&home.path, &[main]);
    let reply = home.work("codex");
    assert_eq!(ids(&reply), ["shared", "own-step"]);
    assert_eq!(step(&reply, "shared")["agent"], "");
    assert_eq!(
        agent(&reply, AGENT)["runs"],
        json!([{"id":"own","start":time(5),"end":null,"state":"running"}])
    );
}

#[test]
fn the_main_log_can_end_the_background_command_of_an_agent() {
    let home = Home::new();
    claude_session(&home);
    home.claude_agent(
        AGENT,
        &json!({}),
        &[
            call(12, "slow", "Bash", json!({"command":"cargo test"})),
            result(13, "slow", "", json!({"backgroundTaskId":"b1"})),
        ],
    );
    let path = home.path.join(format!(
        "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
    ));
    let end = notice(
        50,
        "slow",
        "b1",
        "Background command \"t\" completed (exit code 0)",
    );
    let text = fs::read_to_string(&path).unwrap() + &lines(&[end]);
    fs::write(&path, text).unwrap();
    let reply = home.work("claude");
    assert_eq!(step(&reply, "slow")["exit"], 0);
    assert_eq!(step(&reply, "slow")["end"], time(50));
}

#[test]
fn workbench_reads_the_review_of_the_exact_run_from_ack_or_stop() {
    let home = Home::new();
    let ready = "VERDICT: ready | Input kept";
    let failed = "P1 Input lost.\nVERDICT: not ready | Input lost";
    let calls = [
        (
            "first",
            "start --run $folder --name look --template claude-reviewer --cwd .",
            "",
        ),
        (
            "second",
            "start --run s --name look --template codex-reviewer --cwd . && herd.py start --run s --name api --template claude-reviewer --cwd .",
            "",
        ),
        ("ack", "ack --run r look", ready),
        ("stop", "stop --run s && herd.py clean --run s", failed),
        ("send", "send --run r look again", ""),
        ("retry", "ack --run r look", ""),
    ];
    let mut claude = Vec::new();
    let mut codex = Vec::new();
    for (at, (id, args, review)) in (0..).step_by(2).zip(calls) {
        let script = format!("herd.py {args}");
        let text = match id {
            "first" => json!({"run":"r","name":"look"}).to_string(),
            "stop" => format!(
                "{}\n{}",
                json!({"run":"s","reviews":{"api":review,"look":ready}}),
                json!({"run":"s","removed":true})
            ),
            "ack" => json!({"reviews":{"look":review}}).to_string(),
            _ => String::new(),
        };
        claude.push(call(at, id, "Bash", json!({"command":script})));
        claude.push(result(at + 1, id, &text, json!({"stdout":text})));
        let mut event = shell(at, at + 1, ID, id, &script, json!(0));
        event["payload"]["item"]["aggregated_output"] = json!(text);
        codex.push(event);
    }
    home.show(ID);
    home.claude(ID, &claude[..8]);
    let path = home.codex(ID, json!({}), &codex[..4]);
    lsof(&home.path, std::slice::from_ref(&path));
    for tool in ["claude", "codex"] {
        let reply = home.work(tool);
        assert_eq!(
            agent(&reply, "workbench:r:look")["runs"][0]["report"],
            ready
        );
        assert_eq!(
            agent(&reply, "workbench:s:look")["runs"][0]["report"],
            ready
        );
        let stopped = &agent(&reply, "workbench:s:api")["runs"][0];
        assert_eq!(stopped["state"], "done");
        assert_eq!(stopped["report"], failed);
        if tool == "claude" {
            append(
                &home.path.join(format!(
                    "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
                )),
                &lines(&claude[8..]),
            );
        } else {
            append(&path, &lines(&codex[4..]));
        }
        let reply = home.same_as_first(tool, "retry");
        let retry = &agent(&reply, "workbench:r:look")["runs"][1];
        assert_eq!(retry["state"], "done");
        assert!(retry["report"].is_null());
        assert!(!home.holds("Input kept"));
        assert!(!home.holds("Input lost"));
    }
}

#[test]
fn a_workbench_reviewer_is_an_agent_from_its_start_command() {
    let start = "~/x/herd.py start --run r --name look --template codex-reviewer --cwd .";
    let scripts = [
        (0, "start", start),
        (
            2,
            "handoff",
            "~/x/herd.py start --run r --name extra --template codex-reviewer --handoff",
        ),
        (4, "ack", "H=~/x/herd.py; \"$H\" ack --run r look"),
        (6, "send", "~/x/herd.py send --run r look 'fixed it'"),
        (8, "more", "~/x/herd.py send --run r look 'and this'"),
        (10, "stop", "~/x/herd.py stop --run r other look"),
    ];
    let run =
        |id, from, to, state| json!({"id":id,"start":time(from),"end":time(to),"state":state});
    let home = Home::new();
    home.show(ID);
    let claude: Vec<_> = scripts
        .iter()
        .flat_map(|(at, id, script)| bash(*at, id, script))
        .collect();
    home.claude(ID, &claude);
    let mut codex: Vec<_> = scripts
        .iter()
        .map(|(at, id, script)| shell(*at, at + 1, ID, id, script, json!(0)))
        .collect();
    let failed = start.replace("look", "refused");
    codex.push(shell(12, 13, ID, "bad", &failed, json!(1)));
    let path = home.codex(ID, json!({}), &codex);
    lsof(&home.path, &[path]);
    for tool in ["claude", "codex"] {
        assert_eq!(
            home.work(tool)["agents"],
            json!([{"id":"workbench:r:look","type":"codex-reviewer","name":"look","model":"",
                "parent":"","via":"workbench","recorded":false,
                "runs":[run("start:workbench:r:look", 0, 5, "done"), run("send:workbench:r:look", 6, 8, "stopped"), run("more:workbench:r:look",8,11,"done")]}]),
            "{tool}"
        );
    }
}
