//! The saved sessions of Grok: the metadata of each session, the prompts in its project logs,
//! and the replies, which only `grok export` can give.

use super::{
    Messages, SavedSession, block_body, checked_messages, decode, folder, unlinked,
    without_line_ending,
};
use crate::accounts::{Account, Install};
use crate::history::{
    self, Report,
    files::{json_lines, private_file, same_file, stamp},
};
use crate::{field, uuid};
use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::Value;
use std::collections::{HashMap, HashSet, VecDeque};
use std::env;
use std::fs::{self, File};
use std::io::{Read, Seek};
use std::os::fd::OwnedFd;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::thread;
use std::time::{Duration, Instant};

fn folders(home: &Path, path: &Path) -> Result<Vec<PathBuf>> {
    ensure!(unlinked(home, path));
    if !path.try_exists()? {
        return Ok(Vec::new());
    }
    let mut dirs = Vec::new();
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            dirs.push(entry.path());
        }
    }
    Ok(dirs)
}

// The export cache is per session, but a project log can contain many
// sessions. Cache each input separately and drop files absent on refresh.
pub(super) enum InputMode {
    Snapshot,
    Refresh,
}

pub(super) struct Inputs<'a> {
    db: Option<&'a Connection>,
    stale: HashSet<String>,
    mode: InputMode,
}

impl<'a> Inputs<'a> {
    pub(super) fn new(db: Option<&'a Connection>, mode: InputMode) -> Result<Self> {
        let mut stale = HashSet::new();
        if let Some(db) = db
            && matches!(mode, InputMode::Refresh)
        {
            db.execute_batch(
                "CREATE TABLE IF NOT EXISTS grok_inputs (
                path TEXT PRIMARY KEY, mark TEXT NOT NULL, data BLOB NOT NULL)",
            )?;
            let mut paths = db.prepare("SELECT path FROM grok_inputs")?;
            for path in paths.query_map([], |row| row.get(0))? {
                stale.insert(path?);
            }
        }
        Ok(Self { db, stale, mode })
    }

    fn read<T: Serialize + DeserializeOwned>(
        &mut self,
        path: &Path,
        parse: impl FnOnce(File) -> Result<T>,
    ) -> Result<(T, bool)> {
        let file = private_file(path)?;
        let Some(db) = self.db else {
            // Validation always checks the files themselves.
            return Ok((parse(file)?, false));
        };
        let path = path.to_str().context("path")?;
        let mark = stamp(&file.metadata()?);
        if (matches!(self.mode, InputMode::Snapshot) || self.stale.contains(path))
            && let Some(bytes) = db
                .prepare_cached("SELECT data FROM grok_inputs WHERE path=? AND mark=?")?
                .query_row(params![path, mark], |row| row.get::<_, Vec<u8>>(0))
                .optional()?
            && let Ok(value) = serde_json::from_slice(&bytes)
        {
            self.stale.remove(path);
            return Ok((value, false));
        }
        let value = parse(file)?;
        if matches!(self.mode, InputMode::Snapshot) {
            return Ok((value, false));
        }
        // A project log can be replaced with identical prompts. Appending
        // to the same file must not invalidate every other session in it.
        let replaced = self.stale.contains(path)
            && db
                .prepare_cached("SELECT mark FROM grok_inputs WHERE path=?")?
                .query_row([path], |row| row.get::<_, String>(0))
                .optional()?
                .is_some_and(|old| !same_file(&old, &mark));
        db.prepare_cached("INSERT OR REPLACE INTO grok_inputs VALUES(?,?,?)")?
            .execute(params![path, mark, serde_json::to_vec(&value)?])?;
        self.stale.remove(path);
        Ok((value, replaced))
    }

    pub(super) fn prune(self) -> Result<()> {
        if let Some(db) = self.db
            && matches!(self.mode, InputMode::Refresh)
        {
            let mut remove = db.prepare("DELETE FROM grok_inputs WHERE path=?")?;
            for path in self.stale {
                remove.execute([path])?;
            }
        }
        Ok(())
    }
}

#[derive(Default, Serialize, Deserialize)]
struct PromptLog {
    time: i64,
    prompts: Vec<String>,
}

fn prompt_log(file: File) -> Result<HashMap<String, Option<PromptLog>>> {
    let mut logs = HashMap::new();
    let dates = Connection::open_in_memory()?;
    let mut stamp =
        dates.prepare("SELECT CAST(round(unixepoch(?1, 'subsec') * 1000) AS INTEGER)")?;
    for line in json_lines(file) {
        let record = line?;
        let id = field(&record, "session_id");
        let text = field(&record, "prompt");
        let body = text.trim();
        if !uuid(id) || record["is_bash"] != false || body.is_empty() || history::injected(body) {
            continue;
        }
        // Remember the identity of an automated session without its instructions.
        let log = logs
            .entry(id.to_owned())
            .or_insert_with(|| (!history::worker(body)).then(PromptLog::default));
        if let Some(log) = log {
            let time = stamp
                .query_row([field(&record, "timestamp")], |row| row.get(0))
                .unwrap_or(0);
            log.time = log.time.max(time);
            log.prompts.push(text.to_owned());
        }
    }
    Ok(logs)
}

fn prompts(
    account: &Account,
    inputs: &mut Inputs,
    unread: &mut HashSet<String>,
    report: &mut Report,
) -> Result<HashMap<String, Option<SavedSession>>> {
    let mut sources = HashMap::new();
    let profile = &account.profile;
    for project in folders(&account.home, &account.config.join("sessions"))? {
        let Some(cwd) = project
            .file_name()
            .and_then(|v| v.to_str())
            .and_then(decode)
        else {
            continue;
        };
        let path = project.join("prompt_history.jsonl");
        let Ok((logs, replaced)) = inputs.read(&path, prompt_log) else {
            if path.try_exists().unwrap_or(true) {
                unread.insert(cwd);
            }
            continue;
        };
        for (id, log) in logs {
            if replaced {
                report.replaced.insert(format!("{profile}:{id}"));
            }
            let source = log.map(|log| SavedSession {
                tool: "grok",
                profile: profile.clone(),
                id: id.clone(),
                cwd: cwd.clone(),
                name: String::new(),
                time: log.time,
                path: path.clone(),
                resumable: false,
                prompts: log.prompts,
            });
            sources.insert(id, source);
        }
    }
    Ok(sources)
}

fn grok_binary() -> Option<PathBuf> {
    env::split_paths(&env::var_os("PATH")?)
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("grok"))
        .find(|path| {
            path.metadata()
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

#[derive(Serialize, Deserialize)]
struct GrokMeta {
    cwd: String,
    name: String,
    time: i64,
    resumable: bool,
}

fn metadata(file: File, id: &str) -> Result<Option<GrokMeta>> {
    let meta: Value = serde_json::from_reader(file)?;
    if field(&meta, "sessionId") != id
        || !meta["parentSessionId"].is_null()
        || !matches!(field(&meta, "origin"), "" | "host-native")
    {
        return Ok(None);
    }
    let cwd = meta["workspacePaths"]
        .as_array()
        .filter(|paths| paths.len() == 1)
        .and_then(|paths| paths[0].as_str())
        .filter(|path| folder(path))
        .unwrap_or_default();
    Ok(Some(GrokMeta {
        cwd: cwd.to_owned(),
        name: field(&meta, "title").to_owned(),
        time: meta["updatedAtMs"].as_i64().unwrap_or(0),
        resumable: !cwd.is_empty() && meta["isArchived"] == false,
    }))
}

const PROMPTS_UNAVAILABLE: &str = "Some Grok prompts are unavailable.";

fn report_unread_projects(
    profile: &str,
    db: Option<&Connection>,
    unread: &HashSet<String>,
    report: &mut Report,
) -> Result<()> {
    if unread.is_empty() {
        return Ok(());
    }
    report.warnings.push(PROMPTS_UNAVAILABLE.to_owned());
    // The unreadable logs cannot tell us which cached sessions to retain.
    if let Some(db) = db {
        let mut stored = db.prepare("SELECT key,cwd FROM sessions WHERE profile=?")?;
        let mut rows = stored.query([profile])?;
        while let Some(row) = rows.next()? {
            if unread.contains(&row.get::<_, String>(1)?) {
                report.unread(row.get(0)?, PROMPTS_UNAVAILABLE.to_owned());
            }
        }
    }
    Ok(())
}

pub(super) fn sessions(
    account: &Account,
    inputs: &mut Inputs,
    out: &mut Vec<SavedSession>,
    report: &mut Report,
) -> Result<()> {
    let profile = &account.profile;
    let state = &account.config;
    let mut unread = HashSet::new();
    let mut by_id = prompts(account, inputs, &mut unread, report).unwrap_or_else(|_| {
        report.unread(format!("{profile}:"), PROMPTS_UNAVAILABLE.to_owned());
        HashMap::new()
    });
    report_unread_projects(profile, inputs.db, &unread, report)?;
    let installed = grok_binary().is_some();
    let sessions =
        folders(&account.home, &state.join("agent-host/sessions")).unwrap_or_else(|_| {
            report.unread(
                format!("{profile}:"),
                "Some Grok sessions are unavailable.".to_owned(),
            );
            Vec::new()
        });
    if !installed && !sessions.is_empty() {
        report.grok_offline = true;
        report.warnings.push(
            "Grok export is unavailable. Showing cached history, prompts and names.".to_owned(),
        );
    }
    for dir in sessions {
        let Some(id) = dir
            .file_name()
            .and_then(|v| v.to_str())
            .filter(|id| uuid(id))
        else {
            continue;
        };
        if matches!(by_id.get(id), Some(None)) {
            continue;
        }
        let path = dir.join("meta.json");
        let Ok((meta, _)) = inputs.read(&path, |file| metadata(file, id)) else {
            if path.try_exists().unwrap_or(true) {
                report.unread(
                    format!("{profile}:{id}"),
                    "Some Grok sessions are unavailable.".to_owned(),
                );
            }
            continue;
        };
        let fallback = by_id.remove(id).flatten();
        let Some(meta) = meta else { continue };
        if unread.contains(&meta.cwd) {
            report.unread(format!("{profile}:{id}"), PROMPTS_UNAVAILABLE.to_owned());
        }
        if ["", "-wal", "-shm", "-journal"].iter().any(|suffix| {
            let file = dir.join(format!("session.sqlite{suffix}"));
            file.is_symlink() || file.exists() && private_file(&file).is_err()
        }) {
            report.unread(
                format!("{profile}:{id}"),
                "Some Grok sessions are unavailable.".to_owned(),
            );
            continue;
        }
        let mut source = SavedSession {
            tool: "grok",
            profile: profile.clone(),
            id: id.to_owned(),
            cwd: meta.cwd,
            name: meta.name,
            time: meta.time,
            path,
            prompts: Vec::new(),
            resumable: installed && meta.resumable && dir.join("session.sqlite").is_file(),
        };
        if let Some(history) = fallback.filter(|s| s.cwd == source.cwd) {
            source.prompts = history.prompts;
        }
        by_id.insert(id.to_owned(), Some(source));
    }
    out.extend(by_id.into_values().flatten());
    Ok(())
}

pub(crate) fn export_candidates(
    install: &Install,
    db: Option<&Connection>,
    report: &mut Report,
) -> Result<Vec<SavedSession>> {
    let mut out = Vec::new();
    if grok_binary().is_some() {
        let mut inputs = Inputs::new(db, InputMode::Snapshot)?;
        for account in install.accounts.iter().filter(|a| a.tool == "grok") {
            let start = out.len();
            if sessions(account, &mut inputs, &mut out, report).is_err() {
                // The final scan reports unavailable sources and preserves stale results.
                out.truncate(start);
            }
        }
    }
    Ok(out)
}

fn markdown(text: &str) -> Messages {
    let mut messages = Messages::new();
    let mut active = false;
    let mut fence: Option<&str> = None;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim();
        if let Some(open) = fence {
            if trimmed.starts_with(open) && trimmed.trim_start_matches(&open[..1]).is_empty() {
                fence = None;
            }
        } else if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            let width = trimmed.len() - trimmed.trim_start_matches(&trimmed[..1]).len();
            fence = Some(&trimmed[..width]);
        } else {
            match line.trim_end() {
                heading @ ("## User" | "## Assistant") => {
                    let role = if heading == "## User" {
                        "user"
                    } else {
                        "assistant"
                    };
                    messages.push((role.to_owned(), String::new()));
                    active = true;
                    continue;
                }
                "## Tools" | "## Tool" | "## System" | "## Developer" | "## Reasoning"
                | "## Thinking" => {
                    active = false;
                    continue;
                }
                _ => {}
            }
        }
        if active && let Some((_, body)) = messages.last_mut() {
            body.push_str(line);
        }
    }
    messages.retain_mut(|(_, body)| {
        *body = block_body(without_line_ending(body)).to_owned();
        !body.trim().is_empty()
    });
    messages
}

fn export(install: &Install, source: &SavedSession, deadline: Instant) -> Result<Option<Messages>> {
    let id = &source.id;
    let deadline = deadline.min(Instant::now() + Duration::from_secs(12));
    ensure!(Instant::now() < deadline);
    // An anonymous file avoids both a pipe deadlock on a large export and
    // a named copy of a private transcript. Never read a failed export.
    let mut output = install.temporary_file()?;
    // Keep diagnostics in a bounded buffer. A noisy CLI or inherited
    // descriptor must not block the export or the reader after exit.
    let (errors, stderr) = UnixStream::pair()?;
    errors.set_nonblocking(true)?;
    stderr.set_nonblocking(true)?;
    let mut child = install
        .export(&source.profile, id)
        .stdin(Stdio::null())
        .stderr(OwnedFd::from(stderr))
        .stdout(output.try_clone()?)
        .spawn()?;
    loop {
        if let Some(status) = child.try_wait()? {
            if !status.success() {
                ensure!(status.code() == Some(1) && output.metadata()?.len() == 0);
                let mut error = String::new();
                errors.take(128).read_to_string(&mut error)?;
                let expected =
                    format!("Error: Session '{id}' has no conversation content to export");
                ensure!(error.strip_suffix('\n').unwrap_or(&error) == expected);
                return Ok(None);
            }
            break;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            child.wait()?;
            bail!("Grok export timed out");
        }
        thread::sleep(Duration::from_millis(20));
    }
    output.rewind()?;
    let mut text = String::new();
    output.read_to_string(&mut text)?;
    Ok(Some(markdown(&text)))
}

// A project log can be ahead of an export. Match each occurrence separately,
// using the original logged bytes when Markdown loses outer whitespace.
pub(crate) fn merge_prompts(part: &mut history::Part, prompts: &[String]) {
    part.exported_turns = Some(part.turns.len());
    let mut logged = HashMap::<_, VecDeque<_>>::new();
    for (index, text) in prompts.iter().enumerate() {
        logged.entry(text.trim()).or_default().push_back(index);
    }
    let mut matched = vec![false; prompts.len()];
    let mut expected = prompts.iter().map(|s| s.trim()).peekable();
    for turn in &mut part.turns {
        if turn.role != "user" {
            continue;
        }
        let text = &mut turn.text;
        expected.next_if_eq(&text.trim());
        if let Some(index) = logged.get_mut(text.trim()).and_then(VecDeque::pop_front) {
            matched[index] = true;
            text.clone_from(&prompts[index]);
        }
    }
    for (text, found) in prompts.iter().zip(matched) {
        if !found {
            part.push("user", text.clone(), "");
        }
    }
    // Appended prompts have no reliable position relative to replies.
    // The sources can also disagree without any prompt being absent.
    if part.exported_turns != Some(0) && expected.next().is_some() {
        part.ordered = Some(false);
    }
}

fn read_export(
    install: &Install,
    source: &SavedSession,
    deadline: Instant,
) -> Result<Option<Messages>> {
    // A confirmed empty export has no turns of its own. The project
    // log will be merged separately and may later be deleted.
    let Some(messages) = export(install, source, deadline)? else {
        return Ok(Some(Vec::new()));
    };
    ensure!(!messages.is_empty());
    checked_messages(source, messages)
}

pub(crate) fn export_batch(
    install: &Install,
    sources: &[SavedSession],
    deadline: Instant,
) -> Vec<Result<Option<Messages>>> {
    thread::scope(|scope| {
        let jobs: Vec<_> = sources
            .iter()
            .map(|source| scope.spawn(|| read_export(install, source, deadline)))
            .collect();
        jobs.into_iter()
            .map(|job| {
                job.join()
                    .unwrap_or_else(|_| Err(anyhow::anyhow!("Grok export failed")))
            })
            .collect()
    })
}
