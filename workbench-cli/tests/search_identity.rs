mod support;
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};
use std::process::Command;
use support::lsof;

const OLD: &str = "01942906-c44c-7501-90cb-a471bc665c89";
const CURRENT: &str = "01942906-c44c-7501-90cb-a471bc665c90";

fn run(home: &Path, request: Value) -> Value {
    let output = Command::new(env!("CARGO_BIN_EXE_workbench-search"))
        .env_clear()
        .env("WORKBENCH_ROOT", home)
        .env("HOME", home)
        .env("PATH", home)
        .arg(request.to_string())
        .output()
        .unwrap();
    assert!(output.status.success() && output.stderr.is_empty());
    serde_json::from_slice(&output.stdout).unwrap()
}

fn write(path: PathBuf, body: impl AsRef<[u8]>) -> PathBuf {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(&path, body).unwrap();
    path
}

fn rollout(home: &Path, profile: &str, id: &str, events: &[Value]) -> PathBuf {
    let meta = json!({"type":"session_meta","payload":{"cwd":home,"id":id,"source":"cli"}});
    let lines = std::iter::once(&meta)
        .chain(events)
        .map(|v| format!("{v}\n"))
        .collect::<String>();
    write(
        home.join(format!(
            "accounts/{profile}/.codex/sessions/2026/01/01/rollout-a-{id}.jsonl"
        )),
        lines,
    )
}

#[test]
fn retain_legacy_messages_alongside_new_events_without_mirrors_or_injections() {
    let temp = support::new();
    let home = temp.path();
    let user = |text: &str| json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":text}]}});
    let reply = |text: &str| json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":text}]}});
    rollout(
        home,
        "codex-default",
        OLD,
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

#[test]
fn named_codex_home_requires_setup_and_separate_files() {
    let temp = support::new();
    let home = temp.path();
    lsof(home, &[]);
    rollout(
        home,
        "codex-team",
        OLD,
        &[json!({"type":"event_msg","payload":{"type":"user_message","message":"owner"}})],
    );
    run(home, json!({"op":"refresh"}));
    let key = run(home, json!({"op":"query"}))["rows"][0]["key"].clone();
    let check = || run(home, json!({"op":"validate","key":key}));
    let home = home.join("accounts/codex-team");
    let auth = home.join(".codex/auth.json");
    let old = home.join("old");
    fs::rename(&auth, &old).unwrap();
    assert!(check()["error"].is_string());
    fs::rename(&old, &auth).unwrap();
    assert_eq!(check()["row"]["profile"], "codex-team");
    fs::rename(&auth, &old).unwrap();
    symlink(&old, &auth).unwrap();
    assert!(check()["error"].is_string());
}

#[test]
fn focus_rechecks_the_open_rollout_even_when_the_terminal_pid_is_unchanged() {
    let temp = support::new();
    let home = temp.path().canonicalize().unwrap();
    let old = rollout(&home, "codex-default", OLD, &[]);
    let current = rollout(&home, "codex-regular", CURRENT, &[]);
    write(
        home.join("state/workbench/recovery/t3.json"),
        json!({
            "id":OLD,"cwd":home,"terminal":"t3","pid":22,"created_ms":42,"tool":"codex",
            "socket":home.join("run/hc.sock"),"file":old
        })
        .to_string(),
    );
    let identify = || {
        run(
            &home,
            json!({"op":"identify","live":[{"tool":"codex","pid":72,"terminal":"remote/t3",
        "terminalPid":22,"created":42,"cwd":home,"id":OLD}]}),
        )["live"][0]
            .clone()
    };
    lsof(&home, std::slice::from_ref(&current));
    let result = identify();
    assert_eq!(result["profile"], "codex-regular");
    assert_eq!(result["id"], CURRENT);
    let moved = rollout(&home, "codex-team", CURRENT, &[]);
    lsof(&home, std::slice::from_ref(&moved));
    assert_eq!(identify()["profile"], "codex-team");
    lsof(&home, &[old, current]);
    assert_eq!(identify()["id"], "");
}

#[test]
fn launch_ids_do_not_override_open_conversations() {
    let temp = support::new();
    let home = temp.path().canonicalize().unwrap();
    for (tool, path) in [
        (
            "agy",
            format!("accounts/agy-default/.gemini/antigravity-cli/presence/{CURRENT}.lock"),
        ),
        (
            "grok",
            format!("accounts/grok-default/.grok/agent-host/sessions/{CURRENT}/session.sqlite"),
        ),
    ] {
        let active = write(home.join(path), "");
        let identify = || {
            run(&home,json!({"op":"identify","live":[{"tool":tool,"pid":72,"profile":format!("{tool}-default"),"id":OLD,"cwd":home}]}))["live"][0].clone()
        };
        lsof(&home, &[active]);
        assert_eq!(identify()["id"], CURRENT);
        assert_eq!(identify()["profile"], format!("{tool}-default"));
        let query = run(
            &home,
            json!({"op":"query","live":[{"tool":tool,"pid":72,
            "profile":format!("{tool}-default"),"id":OLD,"cwd":home,"terminal":"t1","state":"running"}]}),
        );
        let row = &query["rows"][0];
        assert_eq!(row["terminal"], "t1");
        assert_eq!(row["profile"], "");
        lsof(&home, &[]);
        assert_eq!(identify()["id"], "");
    }
}
