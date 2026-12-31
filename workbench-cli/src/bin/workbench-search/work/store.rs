//! What earlier reads found in each transcript, in a private database.

#[cfg(test)]
mod tests;

use super::log::{Log, Step, Work};
use crate::history::files::{prefix, private_file, same_file, stamp};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, params};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::hash::Hasher;
use std::io::{BufReader, ErrorKind, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::time::Duration;

// Raise this when the tables or the parse change. The next read then starts
// from nothing.
const VERSION: i64 = 7;
const BUFFER: usize = 1024 * 1024;
// How long the state stays after the last write to a transcript. A later read
// can always build it again.
const KEEP: Duration = Duration::from_secs(14 * 24 * 60 * 60);

// What earlier reads found in each transcript, so that a read parses only the
// new lines. A database in memory gives the same results from the start.
pub(super) struct Store<'a> {
    db: &'a Connection,
    home: &'a str,
    // The logs that this request read.
    shown: RefCell<HashSet<i64>>,
}

// Enough to place a step in its session. Its data can stay in the database.
pub(super) struct Key {
    pub(super) place: i64,
    pub(super) id: String,
    pub(super) at: i64,
    pub(super) edit: bool,
    pub(super) script: Option<i64>,
}

// The steps of one transcript. It holds those that this read adds or changes,
// and finds the others in the database.
#[derive(Default)]
pub(super) struct Steps<'a> {
    saved: Option<(&'a Connection, i64)>,
    next: i64,
    held: Vec<(i64, Step)>,
    // The index in `held` of each id.
    places: HashMap<String, usize>,
}

impl Steps<'_> {
    pub(super) fn get(&mut self, id: &str) -> Result<Option<&mut Step>> {
        if !self.places.contains_key(id)
            && let Some((db, log)) = self.saved
        {
            let place = db
                .prepare_cached("SELECT place FROM steps WHERE log=? AND id=?")?
                .query_row(params![log, id], |r| r.get(0))
                .optional()?;
            if let Some(place) = place {
                self.hold(place, step(db, log, place)?);
            }
        }
        let held = self.places.get(id).and_then(|i| self.held.get_mut(*i));
        Ok(held.map(|(_, step)| step))
    }

    pub(super) fn push(&mut self, step: Step) {
        self.hold(self.next, step);
        self.next += 1;
    }

    fn hold(&mut self, place: i64, step: Step) {
        self.places.insert(step.id.clone(), self.held.len());
        self.held.push((place, step));
    }
}

impl<'a> Store<'a> {
    pub(super) fn new(db: &'a Connection, home: &'a str) -> Result<Self> {
        // Text of a deleted transcript must not stay in free pages.
        db.pragma_update(None, "secure_delete", true)?;
        let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version != VERSION {
            // Most reads need only the index, which is far smaller than the data.
            db.execute_batch(
                "DROP TABLE IF EXISTS logs;
                 DROP TABLE IF EXISTS steps;
                 CREATE TABLE logs(
                   log INTEGER PRIMARY KEY, path TEXT UNIQUE, stamp TEXT, pos INTEGER, edge TEXT, state TEXT);
                 CREATE TABLE steps(
                   log INTEGER, place INTEGER, id TEXT, at INTEGER, edit INTEGER, script INTEGER,
                   record INTEGER, data TEXT, PRIMARY KEY(log,place)) WITHOUT ROWID;
                 CREATE UNIQUE INDEX keys ON steps(log,id,place,at,edit,script);",
            )?;
            db.pragma_update(None, "user_version", VERSION)?;
        }
        Ok(Self {
            db,
            home,
            shown: RefCell::default(),
        })
    }

    // Bring the saved state of one transcript up to date. Its steps are then
    // in the database, not in the log.
    pub(super) fn read(&self, tool: &str, path: &Path) -> Result<(i64, Log<'a>)> {
        let mut file = private_file(path)?;
        let meta = file.metadata()?;
        let now = format!("{}:{}:{}", stamp(&meta), meta.ctime(), meta.ctime_nsec());
        let source = path.to_str().context("path")?;
        let saved = self
            .db
            .prepare_cached("SELECT log,stamp,pos,edge,state FROM logs WHERE path=?")?
            .query_row([source], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, u64>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })
            .optional()?;
        let mut log = Log::new();
        let mut start = 0;
        if let Some((row, old, pos, last, state)) = saved {
            let same = old == now;
            if same || meta.len() >= pos && same_file(&old, &now) && last == edge(&mut file, pos)? {
                log = serde_json::from_str(&state)?;
                start = pos;
            }
            if same {
                self.shown.borrow_mut().insert(row);
                return Ok((row, log));
            }
            if start > 0 {
                log.steps.saved = Some((self.db, row));
                log.steps.next = self.db.query_row(
                    "SELECT ifnull(max(place)+1,0) FROM steps WHERE log=?",
                    [row],
                    |r| r.get(0),
                )?;
            } else {
                self.drop_log(row)?;
            }
        }
        if start == 0 && tool == "claude" {
            path.file_stem()
                .and_then(|s| s.to_str())
                .context("id")?
                .clone_into(&mut log.history.id);
        }
        self.home.clone_into(&mut log.home);
        file.seek(SeekFrom::Start(start))?;
        let end = log.read(tool, BufReader::with_capacity(BUFFER, &file), start)?;
        let row = self
            .db
            .prepare_cached(
                "INSERT INTO logs(path,stamp,pos,edge,state) VALUES(?,?,?,?,?)
                 ON CONFLICT(path) DO UPDATE SET
                   stamp=excluded.stamp,pos=excluded.pos,edge=excluded.edge,state=excluded.state
                 RETURNING log",
            )?
            .query_row(
                params![
                    source,
                    now,
                    end,
                    edge(&mut file, end)?,
                    serde_json::to_string(&log)?
                ],
                |r| r.get(0),
            )?;
        self.shown.borrow_mut().insert(row);
        let mut insert = self
            .db
            .prepare_cached("INSERT OR REPLACE INTO steps VALUES(?,?,?,?,?,?,?,?)")?;
        for (place, step) in std::mem::take(&mut log.steps).held {
            insert.execute(params![
                row,
                place,
                step.id,
                step.at,
                matches!(step.work, Work::Edit { .. }),
                step.script,
                step.record,
                serde_json::to_string(&step)?,
            ])?;
        }
        Ok((row, log))
    }

    pub(super) fn keys(&self, log: i64) -> Result<Vec<Key>> {
        let mut query = self
            .db
            .prepare_cached("SELECT place,id,at,edit,script FROM steps WHERE log=?")?;
        let keys = query.query_map([log], |r| {
            Ok(Key {
                place: r.get(0)?,
                id: r.get(1)?,
                at: r.get(2)?,
                edit: r.get(3)?,
                script: r.get(4)?,
            })
        })?;
        let mut keys = keys.collect::<rusqlite::Result<Vec<_>>>()?;
        keys.sort_unstable_by_key(|key| key.place);
        Ok(keys)
    }

    pub(super) fn step(&self, log: i64, place: i64) -> Result<Step> {
        step(self.db, log, place)
    }

    // Forget transcripts that are gone or old, but not those that this request
    // read. The value says if any went. Only a read that saved something can have
    // made the database larger, so the others skip this.
    pub(super) fn sweep(&self) -> Result<bool> {
        if self.db.total_changes() == 0 {
            return Ok(false);
        }
        let mut dropped = false;
        let mut query = self.db.prepare("SELECT log,path FROM logs")?;
        let logs = query.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        for (log, path) in logs.collect::<rusqlite::Result<Vec<_>>>()? {
            let stale = match Path::new(&path).symlink_metadata() {
                Ok(meta) => {
                    !self.shown.borrow().contains(&log)
                        && meta.modified()?.elapsed().is_ok_and(|age| age > KEEP)
                }
                Err(e) => e.kind() == ErrorKind::NotFound,
            };
            if stale {
                self.drop_log(log)?;
                dropped = true;
            }
        }
        Ok(dropped)
    }

    fn drop_log(&self, log: i64) -> Result<()> {
        self.db.execute("DELETE FROM steps WHERE log=?", [log])?;
        self.db.execute("DELETE FROM logs WHERE log=?", [log])?;
        Ok(())
    }
}

fn step(db: &Connection, log: i64, place: i64) -> Result<Step> {
    let (data, script, record) = db
        .prepare_cached("SELECT data,script,record FROM steps WHERE log=? AND place=?")?
        .query_row([log, place], |r| {
            Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?))
        })?;
    Ok(Step {
        script,
        record,
        ..serde_json::from_str(&data)?
    })
}

fn edge(file: &mut File, pos: u64) -> Result<String> {
    // A rewrite can change a command result anywhere before an unchanged tail.
    file.rewind()?;
    Ok(format!("{:x}", prefix(file, pos)?.finish()))
}
