use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use tempfile::TempDir;

fn record(path: &Path, value: &str) {
    fs::write(path, value).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o600)).unwrap();
}

pub fn new() -> TempDir {
    new_with_prefix("workbench")
}

pub fn new_with_prefix(prefix: &str) -> TempDir {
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
