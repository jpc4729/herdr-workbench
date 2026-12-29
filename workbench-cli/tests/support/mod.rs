//! What the Rust tests share: a private install with accounts, a request to
//! workbench-search in it, and a fake lsof.

use serde_json::Value;
use std::borrow::Borrow;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;

fn record(path: &Path, value: &str) {
    fs::write(path, value).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
}

// The root of an install with some accounts. HOME can be the same folder.
pub fn install() -> TempDir {
    install_with_prefix("workbench")
}

pub fn install_with_prefix(prefix: &str) -> TempDir {
    let temp = tempfile::Builder::new()
        .prefix(prefix)
        .tempdir_in(std::env::temp_dir().canonicalize().unwrap())
        .unwrap();
    let root = temp.path();
    let directory = |path: &Path| {
        fs::create_dir_all(path).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
    };
    directory(root);
    directory(&root.join("bin"));
    record(&root.join(".workbench-root"), "");
    // Use the real launcher checks and provider environment in these fixtures.
    let launcher = root.join("bin/workbench");
    let core = env!("CARGO_BIN_EXE_workbench").replace('\'', "'\\''");
    fs::write(&launcher, format!("#!/bin/sh\nexec '{core}' \"$@\"\n")).unwrap();
    fs::set_permissions(launcher, fs::Permissions::from_mode(0o700)).unwrap();
    for folder in [
        "state",
        "state/workbench",
        "state/workbench/recovery",
        "accounts",
    ] {
        directory(&root.join(folder));
    }
    for profile in [
        "claude-default",
        "claude-team1",
        "claude-regular",
        "codex-default",
        "codex-regular",
        "codex-team",
        "agy-default",
        "grok-default",
        "grok-1",
    ] {
        let home = root.join("accounts").join(profile);
        let tool = profile.split_once('-').unwrap().0;
        let name = if tool == "agy" { "gemini" } else { tool };
        let config = home.join(format!(".{name}"));
        directory(&home);
        directory(&config);
        record(
            &home.join(".ready"),
            if tool == "agy" {
                "test@example.org"
            } else {
                ""
            },
        );
        if matches!(tool, "grok" | "codex") {
            record(&config.join("auth.json"), "{}");
        }
        if tool == "codex" {
            record(
                &config.join("config.toml"),
                "cli_auth_credentials_store = \"file\"\n",
            );
        }
    }
    temp
}

pub fn command(home: &Path, request: impl Borrow<Value>) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_workbench-search"));
    cmd.env_clear()
        .env("WORKBENCH_ROOT", home)
        .env("HOME", home)
        .env("PATH", home)
        .arg(request.borrow().to_string());
    cmd
}

// The answer, which can be an error of the request.
pub fn run(home: &Path, request: impl Borrow<Value>) -> Value {
    let out = command(home, request).output().unwrap();
    assert!(out.status.success() && out.stderr.is_empty());
    assert!(
        out.stdout.len() < 8 * 1024 * 1024,
        "Herdr would truncate the reply"
    );
    serde_json::from_slice(&out.stdout).unwrap()
}

// `lsof` on the PATH of `run` says that process 72 has these files open.
pub fn lsof(home: &Path, paths: &[PathBuf]) {
    let stub = home.join("lsof");
    fs::write(
        &stub,
        r#"#!/bin/sh
[ "$1" = -t ] || [ "$2" = -t ] && exit 1
[ "$*" = "-nP -a -p 72 -Fn" ] || exit 2
/bin/cat "$WORKBENCH_ROOT/open"
"#,
    )
    .unwrap();
    fs::set_permissions(stub, fs::Permissions::from_mode(0o700)).unwrap();
    fs::write(
        home.join("open"),
        paths
            .iter()
            .map(|p| format!("n{}\n", p.display()))
            .collect::<String>(),
    )
    .unwrap();
}
