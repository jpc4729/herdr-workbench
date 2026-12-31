//! Which saved session a terminal shows now, and whether a saved session is safe to resume.

use crate::accounts::Install;
use crate::history::{Report, files::private_file};
use crate::{adapters, field, query, uuid};
use anyhow::{Context, Result, ensure};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::env;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

pub(super) fn small(path: &Path) -> Option<Value> {
    let file = private_file(path).ok()?;
    if file.metadata().ok()?.len() > 16384 {
        return None;
    }
    serde_json::from_reader(file).ok()
}

fn claude_pid(install: &Install, live: &Value) -> Option<(String, String)> {
    let pid = live["pid"].as_u64().filter(|n| *n > 0)?;
    let mut matches = Vec::new();
    for account in install.accounts.iter().filter(|a| a.tool == "claude") {
        let dir = account.config.join("sessions");
        if dir.is_symlink() {
            continue;
        }
        let Some(record) = small(&dir.join(format!("{pid}.json"))) else {
            continue;
        };
        let id = field(&record, "sessionId");
        if record["pid"] == pid
            && uuid(id)
            && record["cwd"] == live["cwd"]
            && matches!(field(&record, "kind"), "" | "interactive")
            && matches!(field(&record, "entrypoint"), "" | "cli")
        {
            matches.push((account.profile.clone(), id.to_owned()));
        }
    }
    (matches.len() == 1).then(|| matches.remove(0))
}

fn snapshot(install: &Install, live: &Value) -> Option<(String, String)> {
    let terminal = field(live, "terminal").rsplit('/').next()?;
    if !terminal.starts_with('t')
        || !terminal.bytes().all(|b| b.is_ascii_alphanumeric())
        || live["terminalPid"].as_u64()? == 0
        || live["created"].as_u64()? == 0
    {
        return None;
    }
    let state = install.root.join("state");
    // install.sh puts this path in the config of the core.
    let own = install.root.join("run/hc.sock");
    let socket = env::var_os("HC_SOCKET").map_or_else(|| own.clone(), PathBuf::from);
    if (socket != own && !socket.starts_with(state.join("herdr-core")))
        || socket.components().any(|p| p == Component::ParentDir)
    {
        return None;
    }
    let directory = state.join("workbench/recovery");
    let snapshot = directory.join(format!("{terminal}.json"));
    if directory.canonicalize().ok()? != directory
        || snapshot.symlink_metadata().ok()?.mode() & 0o7777 != 0o600
    {
        return None;
    }
    let record = small(&snapshot)?;
    let id = field(&record, "id");
    let file = Path::new(field(&record, "file"));
    let tool = field(live, "tool");
    if record["terminal"] != terminal
        || record["created_ms"] != live["created"]
        || record["pid"] != live["terminalPid"]
        || record["tool"] != tool
        || record["cwd"] != live["cwd"]
        || !record["pending"].is_null()
        || Path::new(field(&record, "socket")) != socket
        || !uuid(id)
        || !field(live, "id").is_empty() && live["id"] != id
    {
        return None;
    }
    let (profile, current) = open_session(install, file, live)?;
    if current != id || (tool == "agy" && file.extension()? != "db") {
        return None;
    }
    Some((profile, current))
}

pub(super) fn identify(install: &Install, live: &mut Value) {
    let result = match field(live, "tool") {
        "claude" => claude_pid(install, live),
        "codex" | "agy" => snapshot(install, live),
        _ => None,
    };
    if let Some((profile, id)) = result {
        live["profile"] = json!(profile);
        live["id"] = json!(id);
    } else if live.is_object() {
        // A launch ID alone cannot join a terminal to a saved conversation.
        live["profile"] = json!("");
    }
}

fn open_session(install: &Install, path: &Path, live: &Value) -> Option<(String, String)> {
    let tool = field(live, "tool");
    let account = install
        .accounts
        .iter()
        .find(|a| a.tool == tool && path.starts_with(&a.config))?;
    let relative = path.strip_prefix(&account.config).ok()?;
    if relative
        .components()
        .any(|part| part == Component::ParentDir)
        || path.canonicalize().ok()? != path
    {
        return None;
    }
    let parent = relative.parent()?;
    let filename = relative.file_name()?.to_str()?;
    let id = match tool {
        "codex"
            if relative.starts_with("sessions")
                && filename.starts_with("rollout-")
                && filename.ends_with(".jsonl") =>
        {
            let id = log_id(path, tool, field(live, "cwd")).ok()?;
            if !filename.contains(&id) {
                return None;
            }
            id
        }
        "agy"
            if parent == Path::new("antigravity-cli/conversations")
                && filename.ends_with(".db")
                || parent == Path::new("antigravity-cli/presence")
                    && filename.ends_with(".lock") =>
        {
            private_file(path).ok()?;
            relative.file_stem()?.to_str()?.to_owned()
        }
        "grok"
            if filename == "session.sqlite"
                && parent.parent()? == Path::new("agent-host/sessions") =>
        {
            private_file(path).ok()?;
            parent.file_name()?.to_str()?.to_owned()
        }
        _ => return None,
    };
    uuid(&id).then(|| (account.profile.clone(), id))
}

fn foreground(install: &Install, live: &Value) -> Option<(String, String)> {
    let pid = live["pid"]
        .as_u64()
        .filter(|pid| (1..=2_147_483_647).contains(pid))?;
    let files = Command::new("lsof")
        .args(["-nP", "-a", "-p", &pid.to_string(), "-Fn"])
        .output()
        .ok()?;
    if !files.status.success() || !files.stderr.is_empty() {
        return None;
    }
    let mut sessions = std::str::from_utf8(&files.stdout)
        .ok()?
        .lines()
        .filter_map(|line| open_session(install, Path::new(line.strip_prefix('n')?), live));
    let first = sessions.next()?;
    sessions.all(|id| id == first).then_some(first)
}

// A process can switch conversations without changing PID or launch arguments.
// Recheck its open files on an explicit action, never on each search keystroke.
pub(super) fn verify_active(install: &Install, live: &mut Value) {
    if !live.is_object() {
        return;
    }
    let current = match field(live, "tool") {
        "claude" => claude_pid(install, live),
        "codex" | "agy" | "grok" => foreground(install, live),
        _ => None,
    };
    let (profile, id) = current.unwrap_or_default();
    live["profile"] = json!(profile);
    live["id"] = json!(id);
}

fn log_id(path: &Path, tool: &str, cwd: &str) -> Result<String> {
    let file = private_file(path)?;
    for line in BufReader::new(file).lines() {
        let Ok(v) = serde_json::from_str::<Value>(&line?) else {
            continue;
        };
        if tool == "codex" {
            let p = &v["payload"];
            ensure!(
                v["type"] == "session_meta"
                    && p["cwd"] == cwd
                    && matches!(field(p, "source"), "cli" | "vscode")
                    && p["thread_source"] != "subagent"
            );
            return Ok(field(p, "id").to_owned());
        }
        if !field(&v, "cwd").is_empty() && !field(&v, "sessionId").is_empty() {
            ensure!(
                v["cwd"] == cwd
                    && !field(&v, "entrypoint").starts_with("sdk")
                    && v["isSidechain"] != true
            );
            return Ok(field(&v, "sessionId").to_owned());
        }
    }
    anyhow::bail!("missing session metadata")
}

fn owner(root: &Path, row: &query::Session, path: &Path) -> Result<()> {
    let relative = path.strip_prefix(root)?;
    ensure!(
        !relative
            .components()
            .any(|part| part == Component::ParentDir)
            && path.canonicalize()? == path
    );
    let filename = path
        .file_name()
        .and_then(|s| s.to_str())
        .context("source")?;
    if row.tool == "claude" {
        ensure!(
            relative.starts_with("projects")
                && relative.components().count() == 3
                && filename == format!("{}.jsonl", row.id)
        );
        let sessions = root.join("sessions");
        if sessions.try_exists()? {
            ensure!(!sessions.is_symlink());
            for item in sessions.read_dir()? {
                let path = item?.path();
                if let Some(pid) = path
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .and_then(|n| n.parse::<i32>().ok())
                    .and_then(rustix::process::Pid::from_raw)
                    && rustix::process::test_kill_process(pid).is_ok()
                {
                    ensure!(small(&path).is_some_and(|v| v["sessionId"] != row.id));
                }
            }
        }
    } else {
        ensure!(
            relative.starts_with("sessions")
                && filename.starts_with("rollout-")
                && filename.contains(&row.id)
        );
    }
    ensure!(log_id(path, &row.tool, &row.cwd)? == row.id);
    Ok(())
}

pub(super) fn validate(install: &Install, db: &Connection, key: &str) -> Result<Value> {
    let sql = format!("{} WHERE key=?", query::SELECT_SESSIONS);
    let (row, path) = db.query_row(&sql, [key], |r| {
        Ok((query::session(r)?, r.get::<_, String>("path")?))
    })?;
    // The index can be older than a removal. This error says what to do.
    if install.removed.contains(&row.profile) {
        return Ok(json!({"error":format!(
            "{} was removed, or its removal is not finished. Open Accounts to connect it again.",
            row.profile
        )}));
    }
    let cwd = Path::new(&row.cwd);
    ensure!(
        uuid(&row.id)
            && cwd.is_absolute()
            && cwd.is_dir()
            && !row.cwd.chars().any(char::is_control)
    );
    ensure!(cwd.canonicalize()? == cwd);
    let account = install.account(&row.profile)?;
    let tool = account.tool;
    ensure!(row.tool == tool && key == format!("{}:{}", row.profile, row.id));
    let root = &account.config;
    let mut files = Vec::new();
    if matches!(tool, "claude" | "codex") {
        let path = PathBuf::from(path);
        owner(root, &row, &path)?;
        files.push(path);
        if tool == "codex" {
            let lock = root.join(format!("thread-writer-locks/{}.lock", row.id));
            if lock.try_exists()? {
                files.push(lock);
            }
        }
    } else {
        let source = adapters::sources(install, Some(tool), None, &mut Report::default())?
            .into_iter()
            .find(|s| s.profile == row.profile && s.id == row.id && s.cwd == row.cwd && s.resumable)
            .context("source")?;
        files.push(source.path);
        if tool == "grok" {
            files.push(root.join(format!("agent-host/sessions/{}/session.sqlite", row.id)));
        } else {
            let state = root.join("antigravity-cli");
            files.push(state.join(format!("conversations/{}.db", row.id)));
            let lock = state.join(format!("presence/{}.lock", row.id));
            if lock.try_exists()? {
                files.push(lock);
            }
        }
    }
    for file in &files {
        ensure!(file.canonicalize()? == *file);
        private_file(file)?;
    }
    // Match recovery's fail-closed busy check. A process can own the
    // conversation outside the Herdr machine currently in view.
    let status = Command::new("lsof")
        .args(["-nP", "-t", "--"])
        .args(files)
        .output()?;
    ensure!(
        status.status.code() == Some(1) && status.stdout.is_empty() && status.stderr.is_empty()
    );
    let argv = json!([
        install.root.join("bin/workbench"),
        "--account-helper",
        row.profile,
        "recover",
        row.id
    ]);
    Ok(json!({"row":row,"argv":argv}))
}
