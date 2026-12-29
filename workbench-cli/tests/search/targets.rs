//! Which session a terminal shows, and whether a saved session is safe to resume.

use crate::support::{self, lsof, run};
use crate::{Home, ID, SECOND, write};
use serde_json::{Value, json};
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

pub const OLD: &str = "01942906-c44c-7501-90cb-a471bc665c89";

const CURRENT: &str = "01942906-c44c-7501-90cb-a471bc665c90";

pub fn rollout(home: &Path, profile: &str, id: &str, events: &[Value]) -> PathBuf {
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
fn only_trust_a_recovery_record_for_the_current_rollout() {
    let home = Home::new();
    lsof(home.root(), &[]);
    let root = home.root().canonicalize().unwrap();
    let path = home.write(
        &format!("accounts/codex-regular/.codex/sessions/2026/01/03/rollout-a-{ID}.jsonl"),
        &[
            json!({"type":"session_meta","payload":{"id":ID,"cwd":root,"source":"cli"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"inspect"}}),
        ],
    );
    home.write(
        "state/workbench/recovery/t3.json",
        &[json!({
            "id":ID,"cwd":root,"terminal":"t3","pid":22,"created_ms":42,"tool":"codex",
            "socket":home.root().join("run/hc.sock"),
            "file":path.canonicalize().unwrap()
        })],
    );
    fs::set_permissions(
        home.root().join("state/workbench/recovery/t3.json"),
        fs::Permissions::from_mode(0o600),
    )
    .unwrap();
    let mut live =
        json!([{"tool":"codex","terminal":"remote/t3","terminalPid":22,"created":42,"cwd":root}]);
    home.run(json!({"op":"refresh"}));
    let row = home.query("inspect").remove(0);
    let validated = home.run(json!({"op":"validate","key":row["key"]}));
    assert_eq!(
        validated["argv"],
        json!([
            home.root().join("bin/workbench"),
            "--account-helper",
            "codex-regular",
            "recover",
            ID
        ])
    );
    let config = home
        .root()
        .join("accounts/codex-regular/.codex/config.toml");
    let alias = home
        .root()
        .join("accounts/codex-default/.codex/config.toml");
    fs::remove_file(&alias).unwrap();
    fs::hard_link(config, &alias).unwrap();
    assert!(home.run(json!({"op":"validate","key":row["key"]}))["error"].is_string());
    fs::remove_file(alias).unwrap();
    live[0]["state"] = json!("running");
    let identify = |live: &Value| {
        home.run(json!({"op":"query","live":live,"state":"running"}))["rows"][0].clone()
    };
    assert_eq!(identify(&live)["profile"], "codex-regular");
    live[0]["created"] = json!(99);
    assert_ne!(identify(&live)["id"], ID);
    live[0]["created"] = json!(42);
    fs::write(
        path,
        json!({"type":"session_meta","payload":{"id":SECOND,"cwd":root,"source":"cli"}})
            .to_string(),
    )
    .unwrap();
    assert_ne!(identify(&live)["id"], ID);
    assert!(home.run(json!({"op":"validate","key":row["key"]}))["error"].is_string());
}

#[test]
fn a_large_first_record_can_still_resume() {
    let home = Home::new();
    lsof(home.root(), &[]);
    home.write(&format!("accounts/claude-default/.claude/projects/test/{ID}.jsonl"), &[
        json!({"type":"user","cwd":home.root(),"sessionId":ID,"message":{"content":[
            {"type":"image","source":{"data":"x".repeat(5 * 1024 * 1024)}},{"type":"text","text":"describe it"}]}}),
    ]);
    home.run(json!({"op":"refresh"}));
    let key = home.query("describe")[0]["key"].clone();
    assert_eq!(
        home.run(json!({"op":"validate","key":key}))["row"]["id"],
        ID
    );
}

#[test]
fn validates_current_owner_cwd_and_id_without_starting_a_process() {
    let home = Home::new();
    lsof(home.root(), &[]);
    let file = home.claude("claude-team1", ID, "Saved");
    home.claude("claude-default", SECOND, "Default");
    home.run(json!({"op":"refresh"}));
    let primary = home.query("default")[0]["key"].clone();
    assert_eq!(
        home.run(json!({"op":"validate","key":primary}))["argv"],
        json!([
            home.root().join("bin/workbench"),
            "--account-helper",
            "claude-default",
            "recover",
            SECOND
        ])
    );
    let key = home.query("saved")[0]["key"].clone();
    let request = json!({"op":"validate","key":key});
    let result = home.run(request.clone());
    assert_eq!(result["row"]["id"], ID);
    assert_eq!(
        result["argv"],
        json!([
            home.root().join("bin/workbench"),
            "--account-helper",
            "claude-team1",
            "recover",
            ID
        ])
    );
    fs::write(
        file,
        format!(
            "{}\n",
            json!({"type":"user","sessionId":SECOND,"cwd":home.root()})
        ),
    )
    .unwrap();
    assert!(home.run(request)["error"].is_string());
}

#[test]
fn a_removed_account_is_hidden_and_its_session_says_why_it_cannot_start() {
    let home = Home::new();
    lsof(home.root(), &[]);
    let kept = home.claude("claude-team1", ID, "Walrus old");
    home.claude("claude-default", SECOND, "Walrus new");
    let profiles = || {
        assert_eq!(home.run(json!({"op":"refresh"}))["warnings"], json!([]));
        let mut found: Vec<_> = home
            .query("walrus")
            .iter()
            .map(|row| row["profile"].as_str().unwrap().to_owned())
            .collect();
        found.sort();
        found
    };
    let check = || home.run(json!({"op":"validate","key":format!("claude-team1:{ID}")}));
    let account = home.root().join("accounts/claude-team1");
    for (marker, text) in [(".removing", "keep\n"), (".removed", "removed\n")] {
        assert_eq!(profiles(), ["claude-default", "claude-team1"]);
        assert_eq!(check()["row"]["id"], ID);
        let marker = account.join(marker);
        fs::write(&marker, text).unwrap();
        fs::set_permissions(&marker, fs::Permissions::from_mode(0o600)).unwrap();
        // The index still has the session until the next refresh.
        let error = check()["error"].clone();
        assert!(
            error
                .as_str()
                .unwrap()
                .starts_with("claude-team1 was removed"),
            "{error}"
        );
        assert_eq!(profiles(), ["claude-default"]);
        fs::remove_file(marker).unwrap();
    }
    assert_eq!(profiles(), ["claude-default", "claude-team1"]);
    assert!(kept.is_file());
}

#[test]
fn focus_rechecks_the_open_rollout_even_when_the_terminal_pid_is_unchanged() {
    let temp = support::install();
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
    let temp = support::install();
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
