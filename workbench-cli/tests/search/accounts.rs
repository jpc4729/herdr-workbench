//! Whose sessions the index has: only those of the accounts of this install.

use crate::fixture;
use crate::support::{Home, ID, SECOND};
use serde_json::json;
use std::fs;
use std::os::unix::fs::symlink;
use std::process::Command;

#[test]
fn ignore_linked_accounts_and_reject_linked_cache_roots() {
    let home = Home::new(&["claude-default"]);
    home.claude("claude-default", ID, "Main");
    symlink(
        home.root().join("accounts/claude-default"),
        home.root().join("accounts/claude-work"),
    )
    .unwrap();
    home.run(json!({"op":"refresh"}));
    assert_eq!(home.query("main").len(), 1);
    fs::rename(home.root().join("cache"), home.root().join("disk")).unwrap();
    symlink(home.root().join("disk"), home.root().join("cache")).unwrap();
    assert!(home.run(json!({"op":"refresh"}))["error"].is_string());
    assert!(home.run(json!({"op":"query"}))["error"].is_string());
}

#[test]
fn ignore_unregistered_claude_profiles_and_personal_history() {
    let home = Home::new(&["claude-default"]);
    home.claude("claude-équipe", ID, "Design");
    home.write(
        &format!(".claude/projects/demo/{ID}.jsonl"),
        &[json!({"type":"user","cwd":home.root(),"message":{"content":"personal"}})],
    );
    home.claude("claude-default", SECOND, "Visible");
    let output = fixture::command(home.root())
        .arg(json!({"op":"refresh"}).to_string())
        .env("XDG_CACHE_HOME", home.root().join("other"))
        .env("CLAUDE_CONFIG_DIR", home.root().join(".claude"))
        .output()
        .unwrap();
    assert!(output.status.success());
    assert!(!home.root().join("other").exists());
    assert!(home.query("design").is_empty());
    assert!(home.query("personal").is_empty());
    assert_eq!(home.query("visible")[0]["profile"], "claude-default");
    fs::remove_file(home.root().join("accounts/claude-default/.ready")).unwrap();
    assert!(home.run(json!({"op":"query"}))["error"].is_string());
    home.run(json!({"op":"refresh"}));
    assert!(home.query("visible").is_empty());
}

#[test]
fn an_installed_binary_uses_its_own_accounts_and_cache() {
    let home = Home::new(&["claude-default"]);
    let other = Home::new(&["claude-default"]);
    home.claude("claude-default", ID, "Managed");
    other.claude("claude-default", ID, "Foreign");
    let search = home.root().join("bin/workbench-search");
    fs::copy(env!("CARGO_BIN_EXE_workbench-search"), &search).unwrap();
    let result = Command::new(search)
        .env_clear()
        .env("HOME", other.root())
        .env("WORKBENCH_ROOT", other.root())
        .env("PATH", other.root())
        .arg(json!({"op":"refresh"}).to_string())
        .output()
        .unwrap();
    assert!(result.status.success());
    assert_eq!(home.query("managed").len(), 1);
    assert!(home.query("foreign").is_empty());
    assert!(!other.root().join("cache").exists());
}
