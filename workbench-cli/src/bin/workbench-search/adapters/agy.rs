//! The saved sessions of Antigravity (agy): its database of summaries, and a log for each one.

use super::{Messages, SavedSession, block_body, decode, regular, unlinked};
use crate::accounts::Account;
use crate::history::{
    self, Report,
    files::{json_lines, private_file},
};
use crate::{field, uuid};
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OpenFlags};
use std::path::Path;
use std::time::Duration;

fn workspace(uris: &str, setup: &Path) -> Option<String> {
    let folder = |uri: &String| {
        if !uri.starts_with("file:///") || uri.contains(['?', '#']) {
            return None;
        }
        decode(uri.strip_prefix("file://")?)
    };
    let mut uris = serde_json::from_str::<Vec<String>>(uris).ok()?;
    // Each Workbench session also has the folder of its rules and skills open.
    if uris.len() > 1 {
        uris.retain(|uri| folder(uri).is_none_or(|path| Path::new(&path) != setup));
    }
    let [uri] = uris.as_slice() else {
        return None;
    };
    folder(uri)
}

pub(super) fn sessions(
    account: &Account,
    setup: &Path,
    out: &mut Vec<SavedSession>,
    report: &mut Report,
) -> Result<()> {
    let home = &account.home;
    let profile = &account.profile;
    let state = account.config.join("antigravity-cli");
    let index = state.join("conversation_summaries.db");
    ensure!(unlinked(home, &index));
    if !index.try_exists()? {
        return Ok(());
    }
    ensure!(regular(home, &index));
    // Opening a WAL database read-only can still create side files. Only
    // attach to a live WAL if agy already owns both side files.
    let wal = state.join("conversation_summaries.db-wal");
    let shm = state.join("conversation_summaries.db-shm");
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW;
    let path = index.canonicalize()?;
    let db = if wal.try_exists()? {
        ensure!(regular(home, &wal) && regular(home, &shm));
        Connection::open_with_flags(path, flags)?
    } else {
        let file = path
            .to_str()
            .context("path")?
            .replace('%', "%25")
            .replace('?', "%3F")
            .replace('#', "%23");
        Connection::open_with_flags(
            format!("file:{file}?immutable=1"),
            flags | OpenFlags::SQLITE_OPEN_URI,
        )?
    };
    db.busy_timeout(Duration::from_millis(100))?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY")?;
    let mut statement = db.prepare(
        "SELECT conversation_id, workspace_uris, title, preview,
                CAST(round(unixepoch(last_modified_time,'subsec') * 1000) AS INTEGER),
                status = 'CASCADE_RUN_STATUS_IDLE' AND not_fully_idle = 0 AND killed = 0
         FROM conversation_summaries GROUP BY conversation_id
         HAVING count(*) = 1 AND nesting_depth = 0 AND parent_conversation_id = ''
            AND typeof(step_count) = 'integer' AND step_count > 0",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let Ok(id) = row.get::<_, String>(0) else {
            continue;
        };
        if !uuid(&id) {
            continue;
        }
        let cwd =
            workspace(&row.get::<_, String>(1).unwrap_or_default(), setup).unwrap_or_default();
        let name = [2, 3]
            .into_iter()
            .filter_map(|i| row.get::<_, String>(i).ok())
            .find(|v| !v.trim().is_empty() && !history::injected(v))
            .unwrap_or_default();
        let db = state.join(format!("conversations/{id}.db"));
        let log = state.join(format!(
            "brain/{id}/.system_generated/logs/transcript_full.jsonl"
        ));
        let saved = regular(home, &db);
        let readable = regular(home, &log);
        // A linked transcript is excluded. A file that we cannot open may
        // still hold the only copy of a previously indexed exchange.
        if !readable && unlinked(home, &log) && log.try_exists().unwrap_or(true)
            || !saved && unlinked(home, &db) && db.try_exists().unwrap_or(true)
        {
            report.unread(
                format!("{profile}:{id}"),
                "Some agy history is unavailable.".to_owned(),
            );
        }
        let path = if readable {
            log
        } else if saved {
            db
        } else {
            continue;
        };
        out.push(SavedSession {
            tool: "agy",
            profile: profile.clone(),
            id,
            name,
            path,
            time: row.get(4).unwrap_or(0),
            resumable: saved && !cwd.is_empty() && row.get(5).unwrap_or(false),
            cwd,
            prompts: Vec::new(),
        });
    }
    Ok(())
}

pub(super) fn messages(path: &Path) -> Result<Messages> {
    let mut messages = Vec::new();
    if path.ends_with("transcript_full.jsonl") {
        for record in json_lines(private_file(path)?) {
            let record = record?;
            if field(&record, "status") != "DONE" {
                continue;
            }
            let text = field(&record, "content");
            match (field(&record, "type"), field(&record, "source")) {
                ("USER_INPUT", "USER_EXPLICIT") => {
                    let prompt = match text.trim_start().strip_prefix("<USER_REQUEST>") {
                        Some(body) => body
                            .split_once("</USER_REQUEST>")
                            .map_or("", |(q, _)| block_body(q)),
                        None => text,
                    };
                    messages.push(("user".to_owned(), prompt.to_owned()));
                }
                ("PLANNER_RESPONSE", "MODEL") if !text.trim().is_empty() => {
                    messages.push(("assistant".to_owned(), text.to_owned()));
                }
                _ => {}
            }
        }
    }
    Ok(messages)
}
