//! The result, the folder and the tests of a shell command.

use crate::fixture::lines;
use crate::lsof::lsof;
use crate::support::records::{bash, call, notice, refused, result, said, shell};
use crate::support::{Home, ID, append, ids, step, time};
use serde_json::{Value, json};
use std::fs;

#[test]
fn a_background_command_has_no_exit_code_until_the_record_gives_one() {
    let home = Home::new();
    home.show(ID);
    let background = |second, id: &str, task: &str| {
        [
            call(second, id, "Bash", json!({"command":"cargo test"})),
            result(second + 1, id, "", json!({"backgroundTaskId":task})),
        ]
    };
    let mut records = [
        background(0, "one", "b1"),
        background(2, "two", "b2"),
        background(4, "three", "b3"),
        [
            call(6, "stop", "TaskStop", json!({"task_id":"b3"})),
            result(7, "stop", "", json!({})),
        ],
    ]
    .concat();
    home.claude(ID, &records);
    let open = json!([null, null, "running"]);
    let state = |reply: &Value, id| {
        let step = step(reply, id);
        json!([step["exit"], step["end"], step["state"]])
    };
    let reply = home.work("claude");
    assert_eq!(state(&reply, "one"), open);
    assert_eq!(state(&reply, "two"), open);
    assert_eq!(state(&reply, "three"), json!([null, time(7), "stopped"]));

    records.push(notice(
        10,
        "one",
        "b1",
        "Background command \"t\" completed (exit code 0)",
    ));
    // The conversation repeats the notice of the queue later.
    records.push(said(
        12,
        "echo",
        notice(
            12,
            "one",
            "b1",
            "Background command \"t\" failed with exit code 9",
        )["content"]
            .clone(),
    ));
    records.push(notice(
        11,
        "two",
        "b2",
        "Background command \"t\" failed with exit code 3",
    ));
    home.claude(ID, &records);
    let reply = home.work("claude");
    assert_eq!(state(&reply, "one"), json!([0, time(10), "done"]));
    assert_eq!(state(&reply, "two"), json!([3, time(11), "done"]));
    assert!(!ids(&reply).contains(&"echo"));

    let running = shell(0, 1, ID, "one", "cargo test", Value::Null);
    let ended = shell(0, 9, ID, "one", "cargo test", json!(2));
    let path = home.codex(ID, json!({}), std::slice::from_ref(&running));
    lsof(&home.path, &[path]);
    assert_eq!(state(&home.work("codex"), "one"), open);
    home.codex(ID, json!({}), &[running, ended]);
    let reply = home.work("codex");
    assert_eq!(state(&reply, "one"), json!([2, time(9), "done"]));
}

#[test]
fn a_refused_call_has_no_result() {
    let home = Home::new();
    home.show(ID);
    home.claude(
        ID,
        &[
            call(0, "deny", "Bash", json!({"command":"cargo test"})),
            refused(1, "deny", "Permission was denied"),
            call(
                2,
                "edit",
                "Edit",
                json!({"file_path":home.file("repo/a.rs"),"new_string":"a"}),
            ),
            refused(3, "edit", "File has not been read yet"),
            call(4, "agent", "Agent", json!({"subagent_type":"reviewer"})),
            refused(5, "agent", "No such agent"),
            call(6, "none", "Bash", json!({"command":"rg nothing"})),
            result(
                7,
                "none",
                "",
                json!({"returnCodeInterpretation":"No matches found"}),
            ),
        ],
    );
    let reply = home.work("claude");
    assert_eq!(step(&reply, "deny")["state"], "stopped");
    assert_eq!(step(&reply, "deny")["exit"], Value::Null);
    assert_eq!(step(&reply, "edit")["files"], json!([]));
    assert_eq!(step(&reply, "none")["exit"], 1);
    assert_eq!(reply["files"], json!([]));
    assert_eq!(reply["agents"], json!([]));
}

// The folder of each step of a Claude session in `repo`.
fn folders(home: &Home, scripts: &[&str]) -> Vec<Value> {
    let cwd = home.file("repo");
    let runs = scripts.iter().zip(0..).flat_map(|(script, i)| {
        let mut run = bash(i, &format!("run-{i}"), script);
        run[0]["cwd"] = json!(cwd);
        run
    });
    home.claude(ID, &runs.collect::<Vec<_>>());
    let steps = home.work("claude")["steps"].take();
    let steps = steps.as_array().unwrap().iter();
    steps.map(|step| step["folder"].clone()).collect()
}

#[test]
fn a_step_has_the_real_folder_of_its_command() {
    let home = Home::new();
    home.show(ID);
    let copy = home.file("copy");
    for folder in ["repo/app", "repo/inner/.git", "copy/.git", "copy/tests"] {
        fs::create_dir_all(home.path.join(folder)).unwrap();
    }
    for (link, to) in [("repo/link", "copy/tests"), ("alias", "copy")] {
        std::os::unix::fs::symlink(home.path.join(to), home.path.join(link)).unwrap();
    }
    let gone = home.file("gone/x");
    let cases = [
        ("cargo test".to_owned(), json!(home.file("repo"))),
        (
            "cd app && cargo test".to_owned(),
            json!(home.file("repo/app")),
        ),
        (
            format!("cd {} && cargo test", home.file("alias")),
            json!(copy),
        ),
        (
            "cd link && cargo test".to_owned(),
            json!(home.file("copy/tests")),
        ),
        ("cd ../copy && cargo test".to_owned(), json!(copy)),
        ("make -C ../copy test".to_owned(), json!(copy)),
        // The shell and a program take `..` of a link in different ways.
        ("cd link && cd .. && cargo test".to_owned(), Value::Null),
        // It is gone, but it was in no checkout.
        (format!("cd {gone} && cargo test"), json!(gone)),
        // A folder that is gone can have been a checkout of its own.
        ("cd trees/x && cargo test".to_owned(), Value::Null),
        // The tests of another checkout.
        (format!("pytest {copy}/tests"), Value::Null),
        (format!("bash {copy}/test.sh"), Value::Null),
        ("pytest inner/tests/a.py".to_owned(), Value::Null),
        ("pytest app/a.py".to_owned(), json!(home.file("repo"))),
        (
            format!("cargo test --target-dir {copy}"),
            json!(home.file("repo")),
        ),
        (
            "npx vitest run -t /orders".to_owned(),
            json!(home.file("repo")),
        ),
    ];
    let scripts: Vec<_> = cases.iter().map(|(script, _)| script.as_str()).collect();
    for ((script, expected), found) in cases.iter().zip(folders(&home, &scripts)) {
        assert_eq!(found, *expected, "{script}");
    }
}

#[test]
fn a_codex_step_has_a_url_as_its_folder() {
    let home = Home::new();
    let folder = home.file("a b%é");
    fs::create_dir_all(&folder).unwrap();
    let mut run = shell(0, 1, ID, "run", "cargo test", json!(0));
    let url = folder
        .replace('%', "%25")
        .replace(' ', "%20")
        .replace('é', "%C3%A9");
    run["payload"]["item"]["cwd"] = json!(format!("file://{url}"));
    lsof(&home.path, &[home.codex(ID, json!({}), &[run])]);
    let reply = home.work("codex");
    let found = &reply["steps"][0];
    assert_eq!(
        [&found["cwd"], &found["folder"]],
        [&json!(folder), &json!(folder)]
    );
}

#[test]
fn set_e_counts_for_codex_but_not_for_claude() {
    let script = "set -e; cargo test; date";
    let home = Home::new();
    home.show(ID);
    home.claude(ID, &bash(0, "run", script));
    assert_eq!(home.work("claude")["steps"][0]["masked"], true);
    let path = home.codex(ID, json!({}), &[shell(0, 1, ID, "run", script, json!(0))]);
    lsof(&home.path, &[path]);
    assert_eq!(home.work("codex")["steps"][0]["masked"], false);
}

#[test]
fn an_exit_code_that_the_script_prints_counts() {
    let script = json!({"command":"npm test | tail; echo \"exit=${pipestatus[1]}\"; date"});
    let output = |code: &str| format!("private-output\nexit={code}\nFri");
    let done = json!({"interrupted":false});
    let hidden = json!([true, 0]);
    let cases = [
        ("passed", output("0"), done.clone(), json!([false, 0])),
        ("failed", output("101"), done.clone(), json!([false, 101])),
        (
            "none",
            "private-output".to_owned(),
            done.clone(),
            hidden.clone(),
        ),
        (
            "two",
            output("0") + "\nexit=1",
            done.clone(),
            hidden.clone(),
        ),
        // A part of the output can be missing.
        (
            "long",
            output("0") + &"\nprivate-output".repeat(2000),
            done.clone(),
            hidden.clone(),
        ),
        (
            "cut",
            output("0") + "\n\n... [12 lines truncated] ...\n",
            done.clone(),
            hidden.clone(),
        ),
        (
            "saved",
            format!("<persisted-output>\n{}", output("0")),
            done,
            hidden.clone(),
        ),
        (
            "file",
            output("0"),
            json!({"interrupted":false,"persistedOutputPath":"/tmp/x"}),
            hidden.clone(),
        ),
        // It did not end.
        (
            "stopped",
            output("0"),
            json!({"interrupted":true}),
            json!([true, null]),
        ),
        (
            "later",
            output("0"),
            json!({"backgroundTaskId":"b1"}),
            hidden,
        ),
    ];
    let mut records: Vec<_> = cases
        .iter()
        .flat_map(|(id, text, extra, _)| {
            [
                call(0, id, "Bash", script.clone()),
                result(1, id, text, extra.clone()),
            ]
        })
        .collect();
    records.extend([
        notice(
            2,
            "later",
            "b1",
            "Background command completed (exit code 0)",
        ),
        // It failed in another way.
        call(3, "refused", "Bash", script),
        refused(4, "refused", &format!("Exit code 1\n{}", output("0"))),
    ]);
    let home = Home::new();
    home.show(ID);
    home.claude(ID, &records);
    let reply = home.same_as_first("claude", "printed exit codes");
    assert!(!home.holds("private-output"));
    let found = |id: &str| json!([step(&reply, id)["masked"], step(&reply, id)["exit"]]);
    for (id, _, _, expected) in &cases {
        assert_eq!(found(id), *expected, "{id}");
    }
    assert_eq!(found("refused"), json!([true, 1]));
}

#[test]
fn an_exit_code_that_a_codex_script_prints_counts() {
    let run = |id: &str, output: &str| {
        let script = "npm run lint; echo \"exit=$?\"; date";
        let mut run = shell(0, 1, ID, id, script, json!(0));
        run["payload"]["item"]["aggregated_output"] = json!(output);
        run
    };
    let long = format!("exit=0\n{}", "private-output\n".repeat(5000));
    let records = [
        run("bad", "private-output\nexit=2\nFri"),
        run("good", "exit=0"),
        run("none", "private-output"),
        run("long", &long),
    ];
    let home = Home::new();
    lsof(&home.path, &[home.codex(ID, json!({}), &records)]);
    let reply = home.same_as_first("codex", "printed exit codes");
    let found = |id| json!([step(&reply, id)["masked"], step(&reply, id)["exit"]]);
    assert_eq!(found("bad"), json!([false, 2]));
    assert_eq!(found("good"), json!([false, 0]));
    assert_eq!(found("none"), json!([true, 0]));
    assert_eq!(found("long"), json!([true, 0]));
    assert!(!home.holds("private-output"));
}

#[test]
fn a_command_gives_its_newest_finished_run() {
    let long = "x".repeat(2000);
    let (one, two) = (format!("echo {long}1"), format!("echo {long}2"));
    let home = Home::new();
    home.show(ID);
    home.claude(
        ID,
        &[
            bash(0, "old", "cargo test"),
            [
                call(2, "new", "Bash", json!({"command":"cargo test"})),
                refused(3, "new", "Exit code 101\nhidden-text"),
            ],
            [
                call(4, "denied", "Bash", json!({"command":"cargo test"})),
                refused(5, "denied", "Permission was denied"),
            ],
            bash(6, "masked", "cargo test | tail"),
            bash(8, "one", &one),
            bash(10, "two", &two),
        ]
        .concat(),
    );
    append(
        &home.path.join(format!(
            "accounts/claude-default/.claude/projects/p/{ID}.jsonl"
        )),
        &lines(&[call(12, "running", "Bash", json!({"command":"cargo test"}))]),
    );
    let whole = home.work("claude");
    let find = |text: &str| home.ask("claude", &json!({"command":text}));
    let reply = find("cargo test\n");
    assert_eq!(
        reply,
        json!({"status":"ok","session":whole["session"],"here":false,"mixed":false,"later":"running","step":{"agent":"","id":"new",
            "kind":"command","at":time(2),"end":time(3),"state":"done","text":"cargo test",
            "cwd":"/repo","folder":"/repo","exit":101,"test":true,"masked":false}})
    );
    assert_eq!(find("cargo test | tail")["step"]["masked"], true);
    // Both start with the same text, and a step has only that part.
    assert_eq!(find(&one)["step"]["id"], "one");
    assert_eq!(find(&two)["step"]["id"], "two");
    assert_eq!(find("cargo")["step"], Value::Null);
    assert_eq!(find("cargo")["status"], "ok");
}

#[test]
fn a_command_gives_its_newest_run_in_one_checkout() {
    let home = Home::new();
    home.show(ID);
    for folder in ["repo/app", "repo/inner/.git", "copy/.git"] {
        fs::create_dir_all(home.path.join(folder)).unwrap();
    }
    let runs = [
        ("app", "repo/app", "cargo test"),
        ("copy", "copy", "cargo test"),
        ("inner", "repo/inner", "cargo test"),
        ("only", "copy", "npm test"),
        ("lost", "repo", "cd \"$X\" && npm run lint"),
    ];
    let records = runs.iter().zip(0..).flat_map(|((id, folder, script), i)| {
        let mut run = bash(i, id, script);
        run[0]["cwd"] = json!(home.file(folder));
        run
    });
    home.claude(ID, &records.collect::<Vec<_>>());
    let find = |script: &str, folder: &str| {
        let request = json!({"command":script,"folder":home.file(folder)});
        let reply = home.ask("claude", &request);
        json!([reply["step"]["id"], reply["here"], reply["step"]["folder"]])
    };
    let app = json!(home.file("repo/app"));
    assert_eq!(find("cargo test", "repo"), json!(["app", true, app]));
    assert_eq!(find("cargo test", "repo/app"), json!(["app", true, app]));
    let copy = json!(home.file("copy"));
    assert_eq!(find("cargo test", "copy"), json!(["copy", true, copy]));
    assert_eq!(find("npm test", "repo"), json!(["only", false, copy]));
    let lost = "cd \"$X\" && npm run lint";
    assert_eq!(find(lost, "repo"), json!(["lost", false, null]));
    assert_eq!(find("ls", "repo"), json!([null, false, null]));
    // Outside Git only the folder itself counts.
    assert_eq!(find("npm test", ""), json!(["only", false, copy]));
}

#[test]
fn a_command_tells_of_newer_runs_with_no_result() {
    let home = Home::new();
    home.show(ID);
    for folder in ["repo/api", "repo/web", "copy/.git"] {
        fs::create_dir_all(home.path.join(folder)).unwrap();
    }
    let runs = [
        ("api", "repo/api", "npm test", true),
        ("web", "repo/web", "npm test", true),
        ("again", "repo/web", "npm test", true),
        ("lint", "repo", "npm run lint", true),
        ("hung", "repo", "npm run lint", false),
        ("build", "repo", "npm run build", false),
        ("built", "repo", "npm run build", true),
        ("types", "repo", "npx tsc", true),
        ("copied", "copy", "npx tsc", false),
        ("fmt", "repo", "npm run fmt", true),
        ("lost", "repo", "npm run fmt", false),
        ("cd", "repo", "cd \"$X\" && npm run fmt", true),
    ];
    let records = runs
        .iter()
        .zip(0..)
        .flat_map(|((id, folder, script, done), i)| {
            let mut run = call(i, id, "Bash", json!({"command":script}));
            run["cwd"] = json!(home.file(folder));
            let end = json!({"interrupted":!done});
            [run, result(i, id, "", end)]
        });
    home.claude(ID, &records.collect::<Vec<_>>());
    let find = |script: &str, folder: &str| {
        let request = json!({"command":script,"folder":home.file(folder)});
        let reply = home.ask("claude", &request);
        json!([reply["step"]["id"], reply["mixed"], reply["later"]])
    };
    assert_eq!(find("npm test", "repo"), json!(["again", false, null]));
    assert_eq!(
        find("npm run lint", "repo"),
        json!(["lint", false, "stopped"])
    );
    assert_eq!(find("npm run build", "repo"), json!(["built", false, null]));
    // A run in another checkout says nothing of this one.
    assert_eq!(find("npx tsc", "repo"), json!(["types", false, null]));
    assert_eq!(find("npx tsc", ""), json!(["types", false, "stopped"]));
}

#[test]
fn a_command_tells_if_its_last_results_differ_between_folders() {
    let home = Home::new();
    home.show(ID);
    for folder in ["repo/api", "repo/web", "copy/.git"] {
        fs::create_dir_all(home.path.join(folder)).unwrap();
    }
    let runs = [
        ("repo/api", "npm test", 1),
        ("repo/web", "npm test", 0),
        ("repo/api", "npm run lint", 1),
        ("repo/api", "npm run lint", 0),
        ("repo/web", "npm run lint", 0),
        ("repo/api", "npx tsc", 127),
        ("copy", "npx tsc", 1),
        ("repo/web", "npx tsc", 0),
    ];
    let records = runs
        .iter()
        .zip(0..)
        .flat_map(|((folder, script, exit), i)| {
            let id = format!("run-{i}");
            let mut run = call(i, &id, "Bash", json!({"command":script}));
            run["cwd"] = json!(home.file(folder));
            let end = if *exit == 0 {
                result(i, &id, "", json!({"interrupted":false}))
            } else {
                refused(i, &id, &format!("Exit code {exit}"))
            };
            [run, end]
        });
    home.claude(ID, &records.collect::<Vec<_>>());
    for (script, mixed) in [
        ("npm test", true),
        ("npm run lint", false),
        ("npx tsc", false),
    ] {
        let request = json!({"command":script,"folder":home.file("repo")});
        assert_eq!(home.ask("claude", &request)["mixed"], mixed, "{script}");
    }
}

#[test]
fn a_background_command_has_the_exit_code_of_its_notice_and_no_output() {
    let home = Home::new();
    home.show(ID);
    let summary = "Background command \"Expect exit code 0\" failed with exit code 2";
    let started = "Command running in background with ID: b1";
    home.claude(
        ID,
        &[
            call(0, "later", "Bash", json!({"command":"npm test"})),
            result(1, "later", started, json!({"backgroundTaskId":"b1"})),
            notice(2, "later", "b1", summary),
            call(3, "ended", "Bash", json!({"command":"npm run lint"})),
            result(4, "ended", started, json!({"backgroundTaskId":"b2"})),
            notice(
                5,
                "ended",
                "b2",
                "Background command \"Expect exit code 0\" was stopped",
            ),
        ],
    );
    let ended = home.ask("claude", &json!({"output":"ended"}));
    assert_eq!(ended["step"]["exit"], Value::Null);
    let reply = home.ask("claude", &json!({"output":"later"}));
    assert_eq!(reply["step"]["exit"], 2);
    assert_eq!(reply["output"], Value::Null);
}
