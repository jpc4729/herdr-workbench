//! Refresh Claude and Codex logs. Preserve older results when a log cannot be read.

use super::Update;
use crate::accounts::Install;
use crate::history::files::{
    json_lines, log_folders, prefix, private_file, readable_by_owner, stamp, walk,
};
use crate::history::{Lineage, Part};
use crate::{field, uuid};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;
use std::collections::HashSet;
use std::hash::{DefaultHasher, Hasher};
use std::io::{BufRead, BufReader, ErrorKind, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::Path;

impl Update<'_> {
    pub(super) fn logs(&mut self, install: &Install) -> Result<()> {
        // An edit while a log was unavailable can keep its size and modification time.
        // Recheck stale sessions and their shared title file before recovery.
        let recheck = self
            .db
            .prepare(
                "SELECT key FROM insight_sessions WHERE stale=1
                 UNION SELECT profile FROM insight_sessions JOIN sessions USING(key) WHERE stale=1",
            )?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<HashSet<_>>>()?;
        for account in &install.accounts {
            let tool = account.tool;
            if !matches!(tool, "claude" | "codex") {
                continue;
            }
            let profile = account.profile.as_str();
            let root = &account.config;
            let mut files = Vec::new();
            for (subdir, depth) in log_folders(tool) {
                let dir = root.join(subdir);
                if walk(&dir, *depth, &mut files).is_err() {
                    self.report.unread(
                        format!("{}/", dir.display()),
                        format!("Could not read all {profile} sessions."),
                    );
                }
            }
            if tool == "codex" {
                files.push(root.join("session_index.jsonl"));
            }
            for path in files {
                self.log(&path, tool, profile, &recheck)?;
            }
        }
        Ok(())
    }

    fn log(
        &mut self,
        path: &Path,
        tool: &str,
        profile: &str,
        recheck: &HashSet<String>,
    ) -> Result<()> {
        let Some(source) = path.to_str() else {
            return Ok(());
        };
        let meta = match path.symlink_metadata() {
            Ok(m) if !m.is_file() || m.nlink() != 1 => return Ok(()),
            Ok(m) if readable_by_owner(&m) => m,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
            _ => {
                self.report.unread(
                    source.to_owned(),
                    format!("A {profile} file is unavailable."),
                );
                return Ok(());
            }
        };
        let mark = stamp(&meta);
        // An account can get a new ID and keep its folder. Its files then need new keys.
        let matching = self.old.get(source).filter(|old| {
            let owner = old.key.split(':').next().unwrap_or_default();
            old.mark == mark && (owner.is_empty() || owner == profile)
        });
        // Another session's split may now belong to a stale session.
        if matching.is_some_and(|old| !recheck.contains(&old.key))
            && (tool != "codex"
                || !recheck.contains(profile)
                || codex_id(path).is_ok_and(|id| !recheck.contains(&format!("{profile}:{id}"))))
        {
            self.old.remove(source);
            return Ok(());
        }
        let Ok(parsed) = records(self.db, path, source, tool) else {
            self.report.unread(
                source.to_owned(),
                format!("A {profile} transcript could not be read."),
            );
            return Ok(());
        };
        if matching.is_some() && matches_index(self.db, source, &mark, &parsed)? {
            self.old.remove(source);
            return Ok(());
        }
        let key = if path.ends_with("session_index.jsonl") {
            profile.to_owned()
        } else if uuid(&parsed.0.id) {
            format!("{profile}:{}", parsed.0.id)
        } else {
            String::new()
        };
        let time = meta.mtime() * 1000 + meta.mtime_nsec() / 1_000_000;
        let (part, pos, edge) = parsed;
        self.store(
            source,
            &key,
            &mark,
            time,
            (serde_json::to_vec(&part)?, pos, edge),
        )
    }
}

fn records(db: &Connection, path: &Path, source: &str, tool: &str) -> Result<(Part, u64, String)> {
    let mut file = private_file(path)?;
    let old = db
        .query_row("SELECT pos,edge FROM parts WHERE source=?", [source], |r| {
            Ok((r.get::<_, u64>(0)?, r.get::<_, String>(1)?))
        })
        .optional()?;
    let size = file.metadata()?.len();
    let mut part = Part::fresh();
    let mut pos = 0;
    let mut hash = DefaultHasher::new();
    if let Some((end, edge)) = old
        && end > 0
        && end < size
        && let previous = prefix(&mut file, end)?
        && format!("{:x}", previous.finish()) == edge
    {
        hash = previous;
        let data: Vec<u8> =
            db.query_row("SELECT data FROM parts WHERE source=?", [source], |r| {
                r.get(0)
            })?;
        part = serde_json::from_slice(&data)?;
        pos = end;
    }
    let names = path.file_name().is_some_and(|n| n == "session_index.jsonl");
    if tool == "claude" {
        part.id = path
            .file_stem()
            .and_then(|s| s.to_str())
            .context("id")?
            .to_owned();
    }
    file.seek(SeekFrom::Start(pos))?;
    let mut reader = BufReader::new((&mut file).take(size - pos));
    let mut bytes = Vec::new();
    while !part.skip {
        bytes.clear();
        let count = reader.read_until(b'\n', &mut bytes)?;
        if count == 0 {
            break;
        }
        if bytes.ends_with(b"\n") {
            pos += u64::try_from(count)?;
            hash.write(&bytes);
        } else {
            pos = 0;
        } // A partial last line can become a different record on the next write.
        let Ok(v) = serde_json::from_slice::<Value>(&bytes) else {
            continue;
        };
        if names {
            if uuid(field(&v, "id")) {
                part.names.insert(
                    field(&v, "id").to_owned(),
                    field(&v, "thread_name").to_owned(),
                );
            }
        } else if tool == "claude" {
            part.claude(&v);
        } else {
            part.codex(&v);
        }
    }
    if part.skip {
        part = Part {
            id: part.id,
            skip: true,
            ..Part::default()
        };
    }
    Ok((part, pos, format!("{:x}", hash.finish())))
}

fn matches_index(
    db: &Connection,
    source: &str,
    mark: &str,
    (part, pos, edge): &(Part, u64, String),
) -> Result<bool> {
    let Some(data) = db
        .prepare_cached("SELECT data FROM parts WHERE source=? AND mark=? AND pos=? AND edge=?")?
        .query_row(params![source, mark, pos, edge], |r| r.get::<_, Vec<u8>>(0))
        .optional()?
    else {
        return Ok(false);
    };
    let current = serde_json::to_vec(part)?;
    if current == data {
        return Ok(true);
    }
    // Older helpers omitted these fields. Compare without inferring
    // ancestry for a legacy turn or changing the newly parsed part.
    let prior: Part = serde_json::from_slice(&data)?;
    let mut normalized: Part = serde_json::from_slice(&current)?;
    if prior.lineage == Lineage::Unknown {
        normalized.lineage = Lineage::Unknown;
    }
    if prior.ordered.is_none() {
        normalized.ordered = None;
    }
    Ok(serde_json::to_vec(&normalized)? == serde_json::to_vec(&prior)?)
}

// A split can change sessions without changing its filename, size or mtime.
fn codex_id(path: &Path) -> Result<String> {
    for record in json_lines(private_file(path)?) {
        let row = record?;
        if row["type"] == "session_meta" {
            let id = field(&row["payload"], "id");
            if !id.is_empty() {
                return Ok(id.to_owned());
            }
        }
    }
    Ok(String::new())
}
