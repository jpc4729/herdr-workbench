//! What the Antigravity and Grok readers share: the checks of a file, and the list of
//! the saved sessions of both. Claude Code and Codex keep plain logs, see history.rs.

mod agy;
pub(super) mod grok;

use crate::accounts::Install;
use crate::history::{self, Report, files::private_file};
use anyhow::{Result, ensure};
use rusqlite::Connection;
use std::path::{Component, Path, PathBuf};

// A session outside the ordinary Claude and Codex logs.
pub(super) struct SavedSession {
    pub(super) tool: &'static str,
    pub(super) profile: String,
    pub(super) id: String,
    pub(super) cwd: String,
    pub(super) name: String,
    pub(super) time: i64,
    pub(super) path: PathBuf,
    pub(super) resumable: bool,
    pub(super) prompts: Vec<String>,
}

impl SavedSession {
    pub(super) fn key(&self) -> String {
        format!("{}:{}", self.profile, self.id)
    }

    pub(super) fn needs_export(&self) -> bool {
        self.tool == "grok" && self.path.ends_with("meta.json")
    }
}

pub(super) type Messages = Vec<(String, String)>;

fn unlinked(home: &Path, path: &Path) -> bool {
    path.ancestors()
        .take_while(|p| *p != home)
        .all(|p| !p.is_symlink())
}

fn regular(home: &Path, path: &Path) -> bool {
    unlinked(home, path) && private_file(path).is_ok()
}

fn folder(text: &str) -> bool {
    let path = Path::new(text);
    path.is_absolute()
        && !text.chars().any(char::is_control)
        && !path.components().any(|part| part == Component::ParentDir)
}

// Both the file URI in agy and the Grok project folder encode path bytes.
fn decode(encoded: &str) -> Option<String> {
    let mut raw = encoded.bytes();
    let mut out = Vec::new();
    while let Some(byte) = raw.next() {
        out.push(if byte == b'%' {
            let mut digit = || u8::try_from(char::from(raw.next()?).to_digit(16)?).ok();
            digit()? * 16 + digit()?
        } else {
            byte
        });
    }
    String::from_utf8(out).ok().filter(|path| folder(path))
}

fn without_line_ending(text: &str) -> &str {
    text.strip_suffix("\r\n")
        .or_else(|| text.strip_suffix('\n'))
        .unwrap_or(text)
}

// Block wrappers contribute one newline on each side of the original text.
fn block_body(text: &str) -> &str {
    text.strip_prefix("\r\n")
        .or_else(|| text.strip_prefix('\n'))
        .map_or(text, without_line_ending)
}

pub(super) fn sources(
    install: &Install,
    tool: Option<&str>,
    db: Option<&Connection>,
    report: &mut Report,
) -> Result<Vec<SavedSession>> {
    let mut out = Vec::new();
    // The input cache covers all Grok accounts. Prune only after all of
    // them have contributed, including when the last account was removed.
    let mut inputs = grok::Inputs::new(db, grok::InputMode::Refresh)?;
    for account in &install.accounts {
        if tool.is_some_and(|tool| tool != account.tool) {
            continue;
        }
        let (result, name) = match account.tool {
            "agy" => (
                agy::sessions(account, &install.root.join("setup/agy"), &mut out, report),
                "agy",
            ),
            "grok" => (
                grok::sessions(account, &mut inputs, &mut out, report),
                "Grok",
            ),
            _ => continue,
        };
        if result.is_err() {
            report.unread(
                format!("{}:", account.profile),
                format!("Some {name} history is unavailable."),
            );
        }
    }
    inputs.prune()?;
    Ok(out)
}

fn prompt_messages(source: &SavedSession) -> Messages {
    source
        .prompts
        .iter()
        .map(|text| ("user".to_owned(), text.clone()))
        .collect()
}

pub(super) fn local_messages(source: &SavedSession) -> Result<Option<Messages>> {
    let messages = if source.tool == "agy" {
        agy::messages(&source.path)?
    } else {
        prompt_messages(source)
    };
    checked_messages(source, messages)
}

fn checked_messages(source: &SavedSession, messages: Messages) -> Result<Option<Messages>> {
    let first = messages.iter().find(|(role, _)| role == "user");
    ensure!(source.prompts.is_empty() || first.is_some());
    if first.is_some_and(|(_, text)| history::worker(text.trim())) {
        return Ok(None);
    }
    Ok(Some(messages))
}
