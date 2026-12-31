//! Refresh a saved session index in one write transaction.

mod exports;
mod logs;
pub(super) mod schema;
pub(super) mod sessions;

use crate::accounts::Install;
use crate::adapters::SavedSession;
use crate::history::{Part, Report, files::same_file};
use crate::insights::provenance;
use anyhow::{Context, Result};
use exports::Exports;
use rusqlite::{Connection, TransactionBehavior, params};
use serde_json::{Value, json};
use sessions::{hide, parts, rebuild};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::ErrorKind;
use std::path::Path;

struct Previous {
    key: String,
    mark: String,
}

impl Previous {
    fn unchanged(&self, source: &SavedSession, mark: &str) -> bool {
        if self.mark == mark {
            return true;
        }
        // A project log has a shared five-field file stamp, followed by
        // this session's own time, prompt digest, metadata and path.
        source.tool == "grok"
            && !source.needs_export()
            && same_file(&self.mark, mark)
            && self.mark.splitn(6, ':').nth(5) == mark.splitn(6, ':').nth(5)
    }
}

struct Update<'a> {
    db: &'a Connection,
    old: HashMap<String, Previous>,
    names: HashMap<String, BTreeMap<String, String>>,
    changed: HashSet<String>,
    // The sessions that this run hides or shows again, with the same evidence.
    toggled: HashSet<String>,
    stale: HashSet<String>,
    report: Report,
    more: bool,
}

pub(super) fn refresh(install: &Install, db: &mut Connection, stage: &str) -> Result<Value> {
    db.execute_batch(
        "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA secure_delete=ON;",
    )?;
    let exports = if stage == "main" {
        Exports::default()
    } else {
        Exports::prepare(install, db)?
    };
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !schema::current(&tx)? {
        provenance::reset(&tx)?;
        tx.execute_batch(
            "DROP TABLE IF EXISTS docs; DROP TABLE IF EXISTS titles;
             DROP TABLE IF EXISTS messages; DROP TABLE IF EXISTS sessions;
             DROP TABLE IF EXISTS parts; DROP TABLE IF EXISTS grok_inputs;",
        )?;
        schema::create(&tx)?;
    }
    schema::prepare_titles(&tx)?;
    provenance::prepare(&tx)?;
    let mut update = Update::load(&tx)?;
    if stage != "exports" {
        update.logs(install)?;
        update.removed_accounts(install)?;
    }
    update.adapters(install, stage, exports)?;
    let result = update.finish(stage)?;
    tx.commit()?;
    Ok(result)
}

impl<'a> Update<'a> {
    fn load(tx: &'a Connection) -> Result<Self> {
        let mut names = HashMap::new();
        for row in tx
            .prepare("SELECT key,data FROM parts WHERE key<>'' AND instr(key,':')=0")?
            .query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?))
            })?
        {
            let (profile, data) = row?;
            names.insert(profile, serde_json::from_slice::<Part>(&data)?.names);
        }
        let old = tx
            .prepare("SELECT source,key,mark FROM parts")?
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    Previous {
                        key: r.get(1)?,
                        mark: r.get(2)?,
                    },
                ))
            })?
            .collect::<rusqlite::Result<HashMap<_, _>>>()?;
        Ok(Self {
            db: tx,
            old,
            names,
            changed: HashSet::new(),
            toggled: HashSet::new(),
            stale: HashSet::new(),
            report: Report::default(),
            more: false,
        })
    }
    fn store(
        &mut self,
        source: &str,
        key: &str,
        mark: &str,
        time: i64,
        parsed: (Vec<u8>, u64, String),
    ) -> Result<()> {
        if let Some(old) = self.old.remove(source) {
            self.changed.insert(old.key);
        }
        self.changed.insert(key.to_owned());
        let (data, pos, edge) = parsed;
        self.db
            .prepare_cached("INSERT OR REPLACE INTO parts VALUES(?,?,?,?,?,?,?)")?
            .execute(params![source, key, mark, time, pos, edge, data])?;
        Ok(())
    }

    // Search hides the sessions of a removed account. Their parts and turns stay
    // while the files do, so that a reconnect brings back their feedback too.
    fn removed_accounts(&mut self, install: &Install) -> Result<()> {
        let removed = |key: &str| {
            install
                .removed
                .contains(key.split(':').next().unwrap_or_default())
        };
        let gone = |source: &str| {
            Path::new(source)
                .symlink_metadata()
                .is_err_and(|e| matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory))
        };
        self.old
            .retain(|source, old| !removed(&old.key) || gone(source));
        // A session that lost or changed a file gets new evidence instead.
        let mut changed: HashSet<_> = self.old.values().map(|old| old.key.as_str()).collect();
        changed.extend(self.changed.iter().map(String::as_str));
        let sessions = self
            .db
            .prepare(
                "SELECT key, s.key IS NULL FROM insight_sessions LEFT JOIN sessions s USING(key)",
            )?
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        for (key, hidden) in sessions {
            if removed(&key) == hidden || changed.contains(key.as_str()) {
                continue;
            }
            if hidden {
                let (profile, id) = key.split_once(':').context("session")?;
                let name = self.names.get(profile).and_then(|map| map.get(id));
                rebuild(self.db, &key, profile, id, name)?;
                // A rule check while the text was hidden found nothing.
                self.db
                    .prepare_cached("UPDATE insight_patterns SET version=0 WHERE key=?")?
                    .execute([&key])?;
            } else {
                hide(self.db, &key)?;
            }
            self.toggled.insert(key);
        }
        Ok(())
    }

    fn finish(mut self, stage: &str) -> Result<Value> {
        for (source, old) in self.old {
            if stage == "exports" && !source.starts_with("grok-") {
                continue;
            }
            if self.report.unavailable(&source) {
                self.stale.insert(old.key);
                continue;
            }
            self.db
                .prepare_cached("DELETE FROM parts WHERE source=?")?
                .execute([source])?;
            self.changed.insert(old.key);
        }
        let changed = !self.changed.is_empty() || !self.toggled.is_empty();
        let mut dirty = HashSet::new();
        for key in self.changed {
            if key.contains(':') {
                dirty.insert(key);
            } else if !key.is_empty() {
                let previous = self.names.entry(key.clone()).or_default();
                let current = parts(self.db, &key)?
                    .pop()
                    .map(|(_, _, part)| part.names)
                    .unwrap_or_default();
                for id in previous.keys().chain(current.keys()) {
                    if previous.get(id) != current.get(id) {
                        dirty.insert(format!("{key}:{id}"));
                    }
                }
                *previous = current;
            }
        }
        for key in dirty {
            if let Some((profile, id)) = key.split_once(':') {
                let name = self.names.get(profile).and_then(|map| map.get(id));
                rebuild(self.db, &key, profile, id, name)?;
            }
        }
        let changed = provenance::reconcile(self.db, &self.stale, &self.toggled, stage)? || changed;
        let mut warnings = self.report.warnings;
        warnings.sort();
        warnings.dedup();
        Ok(json!({"changed":changed,"more":self.more,"warnings":warnings}))
    }
}
