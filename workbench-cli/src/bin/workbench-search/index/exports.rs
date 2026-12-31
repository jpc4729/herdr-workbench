//! Read local Antigravity and Grok messages and stage Grok exports outside the write transaction.

use super::{Update, schema};
use crate::accounts::Install;
use crate::adapters::{self, SavedSession, grok};
use crate::history::{Part, Report, files::stamp};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension};
use std::collections::HashMap;
use std::fs::{File, Metadata};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::MetadataExt;
use std::time::{Duration, Instant};

struct Export {
    mark: String,
    previous: Option<String>,
    revision: Option<String>,
    location: Option<(u64, usize)>,
}

// Keep only offsets between batches. A single anonymous file lets the final
// transaction publish all parts and their search and insight rows together.
#[derive(Default)]
pub(super) struct Exports {
    entries: HashMap<String, Export>,
    file: Option<File>,
}

impl Exports {
    pub(super) fn prepare(install: &Install, db: &mut Connection) -> Result<Self> {
        let mut exports = Self::default();
        let pending = exports.plan(install, db)?;
        if pending.is_empty() {
            return Ok(exports);
        }
        let mut file = install.temporary_file()?;
        let deadline = Instant::now() + Duration::from_secs(90);
        for batch in pending.chunks(4) {
            if Instant::now() >= deadline {
                break;
            }
            let results = grok::export_batch(install, batch, deadline);
            for (source, result) in batch.iter().zip(results) {
                let Ok(messages) = result else { continue };
                let bytes = adapter_data(source, messages)?;
                let entry = exports.entries.get_mut(&source.key()).context("export")?;
                entry.location = Some((file.stream_position()?, bytes.len()));
                file.write_all(&bytes)?;
            }
        }
        exports.file = Some(file);
        Ok(exports)
    }

    fn plan(&mut self, install: &Install, db: &mut Connection) -> Result<Vec<SavedSession>> {
        let mut pending = Vec::new();
        let tx = db.transaction()?;
        let indexed = schema::current(&tx)?;
        let inputs = (indexed && tx.table_exists(None, "grok_inputs")?).then_some(&*tx);
        let revisions = indexed && tx.table_exists(None, "insight_sessions")?;
        let mut report = Report::default();
        for source in grok::export_candidates(install, inputs, &mut report)? {
            if !source.needs_export() || report.grok_offline {
                continue;
            }
            let key = source.key();
            let previous = if indexed {
                tx.prepare_cached("SELECT mark FROM parts WHERE source=?")?
                    .query_row([&key], |r| r.get::<_, String>(0))
                    .optional()?
            } else {
                None
            };
            if previous.is_some() && report.unavailable(&key) {
                continue;
            }
            let Ok(meta) = source.path.symlink_metadata() else {
                continue;
            };
            if !meta.is_file() || meta.nlink() != 1 {
                continue;
            }
            let mark = adapter_mark(&source, &meta, &report)?;
            if previous.as_ref() == Some(&mark) {
                continue;
            }
            let revision = if revisions {
                revision(&tx, &key)?
            } else {
                None
            };
            self.entries.insert(
                key,
                Export {
                    mark,
                    previous,
                    revision,
                    location: None,
                },
            );
            pending.push(source);
        }
        tx.commit()?;
        Ok(pending)
    }

    fn data(&mut self, key: &str, mark: &str) -> Result<Option<Vec<u8>>> {
        let Some((offset, size)) = self
            .entries
            .get(key)
            .filter(|e| e.mark == mark)
            .and_then(|e| e.location)
        else {
            return Ok(None);
        };
        let file = self.file.as_mut().context("export")?;
        file.seek(SeekFrom::Start(offset))?;
        let mut bytes = vec![0; size];
        file.read_exact(&mut bytes)?;
        Ok(Some(bytes))
    }
}

impl Update<'_> {
    pub(super) fn adapters(
        &mut self,
        install: &Install,
        stage: &str,
        mut exports: Exports,
    ) -> Result<()> {
        let tool = (stage == "exports").then_some("grok");
        let sources = adapters::sources(install, tool, Some(self.db), &mut self.report)?;
        for source in &sources {
            self.adapter(source, stage, &mut exports)?;
        }
        Ok(())
    }

    fn adapter(&mut self, source: &SavedSession, stage: &str, exports: &mut Exports) -> Result<()> {
        let key = source.key();
        if self.report.replaced.contains(&key) {
            self.db
                .prepare_cached("INSERT OR IGNORE INTO insight_changes VALUES(?)")?
                .execute([&key])?;
        }
        if self.report.unavailable(&key) {
            self.stale.insert(key.clone());
            if self.old.contains_key(&key) {
                return Ok(());
            }
        }
        let Ok(meta) = source.path.symlink_metadata() else {
            self.report
                .unread(key, format!("Some {} history is unavailable.", source.tool));
            return Ok(());
        };
        if !meta.is_file() || meta.nlink() != 1 {
            return Ok(());
        }
        let mut mark = adapter_mark(source, &meta, &self.report)?;
        let offline = source.needs_export() && self.report.grok_offline;
        if offline {
            self.stale.insert(key.clone());
        }
        let old = self.old.get(&key);
        if old.is_some_and(|old| old.unchanged(source, &mark)) {
            self.old.remove(&key);
            return Ok(());
        }
        if stage == "main" && source.needs_export() && !offline {
            self.more = true;
            self.stale.insert(key.clone());
            // A terminal can keep its latest results while exports are loading.
            if self.old.remove(&key).is_none() {
                let data = serde_json::to_vec(&with_prompts(source))?;
                self.store(&key, &key, "pending", source.time, (data, 0, String::new()))?;
            }
            return Ok(());
        }
        let data = if offline {
            None
        } else if source.needs_export() {
            // Another refresh can win while the exporter is running.
            if let Some(entry) = exports.entries.get(&key)
                && (entry.previous.as_ref() != old.map(|old| &old.mark)
                    || entry.revision != revision(self.db, &key)?)
            {
                self.old.remove(&key);
                self.stale.insert(key);
                self.report
                    .warnings
                    .push("Some Grok history changed during export.".to_owned());
                return Ok(());
            }
            exports.data(&key, &mark)?
        } else {
            adapters::local_messages(source)
                .ok()
                .map(|m| adapter_data(source, m))
                .transpose()?
        };
        let data = if let Some(data) = data {
            data
        } else {
            if !offline {
                self.stale.insert(key.clone());
                self.report
                    .warnings
                    .push(format!("Some {} history is unavailable.", source.tool));
                // Retry the export next time. Do not replace identical
                // cached evidence on every unsuccessful attempt.
                mark.insert_str(0, "retry:");
                if old.is_some_and(|old| old.mark == mark) {
                    self.old.remove(&key);
                    return Ok(());
                }
            }
            let part = self
                .earlier(&key, source)?
                .unwrap_or_else(|| with_prompts(source));
            serde_json::to_vec(&part)?
        };
        self.store(&key, &key, &mark, source.time, (data, 0, String::new()))
    }

    // The messages of the last good export, with the current name and folder.
    fn earlier(&self, key: &str, source: &SavedSession) -> Result<Option<Part>> {
        let data: Option<Vec<u8>> = self
            .db
            .query_row("SELECT data FROM parts WHERE source=?", [key], |r| r.get(0))
            .optional()?;
        let Some(data) = data else { return Ok(None) };
        let mut old: Part = serde_json::from_slice(&data)?;
        if let Some(count) = old.exported_turns {
            old.turns.truncate(count);
        } else if self
            .old
            .get(key)
            .is_some_and(|previous| previous.mark.ends_with("/prompt_history.jsonl"))
        {
            // A legacy project-only import had no export boundary.
            return Ok(None);
        }
        if old.turns.is_empty() {
            return Ok(None);
        }
        let mut part = Part {
            turns: old.turns,
            ordered: old.ordered,
            lineage: old.lineage,
            ..source_part(source)
        };
        if source.needs_export() {
            grok::merge_prompts(&mut part, &source.prompts);
        }
        Ok(Some(part))
    }
}

fn source_part(source: &SavedSession) -> Part {
    Part {
        id: source.id.clone(),
        cwd: source.cwd.clone(),
        name: source.name.clone(),
        ..Part::fresh()
    }
}

fn with_prompts(source: &SavedSession) -> Part {
    let mut part = source_part(source);
    part.exported_turns = Some(0);
    for text in &source.prompts {
        part.push("user", text.clone(), "");
        if part.skip {
            break;
        }
    }
    part
}

fn adapter_mark(source: &SavedSession, meta: &Metadata, report: &Report) -> Result<String> {
    // Grok can write prompts or replies without touching meta.json.
    let mut revision = DefaultHasher::new();
    source.prompts.hash(&mut revision);
    if source.needs_export() {
        if report.grok_offline {
            "offline".hash(&mut revision);
        }
        for file in ["session.sqlite", "session.sqlite-wal"] {
            let meta = source.path.with_file_name(file).symlink_metadata().ok();
            meta.as_ref().map(stamp).hash(&mut revision);
        }
    }
    Ok(format!(
        "{}:{}:{}:{}:{}:{}:{}",
        stamp(meta),
        source.time,
        source.resumable,
        revision.finish(),
        source.cwd,
        source.name,
        source.path.to_str().context("source")?
    ))
}

fn adapter_data(source: &SavedSession, messages: Option<adapters::Messages>) -> Result<Vec<u8>> {
    let mut part = source_part(source);
    if let Some(messages) = messages {
        for (role, text) in messages {
            part.push(&role, text, "");
            if part.skip {
                break;
            }
        }
        if source.needs_export() && !part.skip {
            grok::merge_prompts(&mut part, &source.prompts);
        } else if source.tool == "grok" {
            part.exported_turns = Some(0);
        }
    } else {
        part.skip = true;
    }
    Ok(serde_json::to_vec(&part)?)
}

fn revision(db: &Connection, key: &str) -> Result<Option<String>> {
    Ok(db
        .prepare_cached("SELECT revision FROM insight_sessions WHERE key=?")?
        .query_row([key], |r| r.get(0))
        .optional()?)
}
