//! Search and rank saved sessions and live terminals.

pub(super) mod filter;
pub(super) mod reader;

use crate::accounts::profile_tool;
use crate::insights::provenance;
use crate::{field, uuid};
use anyhow::{Context, Result, ensure};
use filter::Filter;
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
const EXCERPT: usize = 220;

#[derive(Default, Hash, Serialize)]
pub(super) struct Session {
    pub(super) key: String,
    pub(super) tool: String,
    pub(super) profile: String,
    pub(super) id: String,
    pub(super) cwd: String,
    name: String,
    time: i64,
    #[serde(rename = "savedTime", skip_serializing_if = "Option::is_none")]
    saved_time: Option<i64>,
    // When its terminal closed. Only the app knows that, and sends it.
    #[serde(skip_serializing_if = "Option::is_none")]
    closed: Option<i64>,
    // Its folder is not there, so no tool can resume it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    gone: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    terminal: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    state: String,
    #[serde(rename = "nameMatch")]
    name_match: bool,
    role: &'static str,
    count: usize,
    at: usize,
    #[serde(skip_serializing_if = "String::is_empty")]
    anchor: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    byte: Option<usize>,
    excerpt: String,
}

// Keep the projection next to the decoder so a search avoids seven name lookups per session.
pub(super) const SELECT_SESSIONS: &str =
    "SELECT key,tool,profile,id,cwd,name,time,path FROM sessions";

pub(super) fn session(row: &Row<'_>) -> rusqlite::Result<Session> {
    Ok(Session {
        key: row.get(0)?,
        tool: row.get(1)?,
        profile: row.get(2)?,
        id: row.get(3)?,
        cwd: row.get(4)?,
        name: row.get(5)?,
        time: row.get(6)?,
        role: "name",
        ..Session::default()
    })
}

fn session_summaries(db: &Connection) -> Result<Vec<Session>> {
    let mut stmt = db.prepare("SELECT key,name,time FROM sessions")?;
    let rows = stmt.query_map([], |row| {
        Ok(Session {
            key: row.get(0)?,
            name: row.get(1)?,
            time: row.get(2)?,
            role: "name",
            ..Session::default()
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn sessions(
    db: &Connection,
    req: &Value,
    filter: &mut Filter,
    hits: &HashMap<String, Hit>,
) -> Result<Vec<Session>> {
    let mut all = filter.match_names(db, req)?;
    let mut lookup = db.prepare(&format!("{SELECT_SESSIONS} WHERE key=?"))?;
    if !filter.searches_messages() {
        let mut stmt = db.prepare(SELECT_SESSIONS)?;
        let saved = stmt.query_map([], session)?;
        if req["live"].as_array().is_none_or(Vec::is_empty) {
            return Ok(saved.collect::<rusqlite::Result<_>>()?);
        }
        for row in saved {
            let s = row?;
            all.insert(s.key.clone(), s);
        }
    } else {
        for key in hits.keys() {
            if !all.contains_key(key) {
                all.insert(key.clone(), lookup.query_row([key], session)?);
            }
        }
    }
    for live in req["live"].as_array().into_iter().flatten() {
        let terminal = field(live, "terminal");
        if terminal.is_empty() {
            continue;
        }
        let tool = field(live, "tool");
        let profile = field(live, "profile");
        let id = field(live, "id");
        let cwd = field(live, "cwd");
        let valid = uuid(id) && profile_tool(profile) == Some(tool);
        let mut key = format!("{profile}:{id}");
        // A live title can match even when neither the saved title nor a message does.
        if valid
            && !all.contains_key(&key)
            && let Some(saved) = lookup.query_row([&key], session).optional()?
        {
            all.insert(key.clone(), saved);
        }
        // A second terminal on the same session gets its own row.
        if !valid
            || all
                .get(&key)
                .is_none_or(|s| s.cwd != cwd || !s.terminal.is_empty())
        {
            key = format!("live:{terminal}");
        }
        let name = field(live, "name");
        let s = all.entry(key.clone()).or_insert_with(|| Session {
            key,
            tool: tool.to_owned(),
            profile: profile.to_owned(),
            id: id.to_owned(),
            cwd: cwd.to_owned(),
            name: name.to_owned(),
            role: "name",
            ..Session::default()
        });
        s.state = field(live, "state").to_owned();
        s.terminal = terminal.to_owned();
        // A live pane changes search rank, never the saved date filter.
        if !s.key.starts_with("live:") {
            s.saved_time = Some(s.time);
        }
        s.time = s.time.max(live["time"].as_i64().unwrap_or_default());
        // A terminal rename must not hide a match on the saved title.
        if !name.is_empty() && (filter.matches_name(name) || !filter.matches_name(&s.name)) {
            s.name = name.to_owned();
        }
    }
    Ok(all.into_values().collect())
}

#[derive(Default, Serialize)]
struct Counts {
    all: usize,
    blocked: usize,
    running: usize,
    completed: usize,
    idle: usize,
}

impl Counts {
    fn include(&mut self, state: &str) {
        self.all += 1;
        match state {
            "blocked" => self.blocked += 1,
            "running" => self.running += 1,
            "completed" => self.completed += 1,
            "idle" => self.idle += 1,
            _ => {}
        }
    }
}

struct Hit {
    count: usize,
    role: &'static str,
    at: usize,
    rowid: i64,
}

fn matches(db: &Connection, filter: &Filter) -> Result<HashMap<String, Hit>> {
    let mut hits = HashMap::<String, Hit>::new();
    if !filter.searches_messages() {
        return Ok(hits);
    }
    let mut stmt = db.prepare(if filter.fts.is_empty() {
        "SELECT key,role,min(at),rowid,count(*) FROM messages WHERE role=?2 GROUP BY key"
    } else {
        "SELECT key,role,at,m.rowid,1 FROM docs JOIN messages m ON m.rowid=docs.rowid
         WHERE docs MATCH ?1 AND (?2='' OR m.role=?2)"
    })?;
    let mut rows = stmt.query(params![filter.fts, filter.role])?;
    while let Some(row) = rows.next()? {
        let role = if row.get_ref(1)?.as_str()? == "user" {
            "user"
        } else {
            "assistant"
        };
        let at = row.get(2)?;
        let rowid = row.get(3)?;
        let key = row.get_ref(0)?.as_str()?;
        let count = row.get::<_, usize>(4)?;
        if let Some(hit) = hits.get_mut(key) {
            hit.count += count;
            if role == "user" && hit.role != "user" || role == hit.role && at < hit.at {
                hit.role = role;
                hit.at = at;
                hit.rowid = rowid;
            }
        } else {
            hits.insert(
                key.to_owned(),
                Hit {
                    count,
                    role,
                    at,
                    rowid,
                },
            );
        }
    }
    Ok(hits)
}

pub(super) fn match_byte(
    db: &Connection,
    fts: &str,
    rowid: i64,
    text: &str,
    anchor: &str,
) -> Result<usize> {
    // All terms matched. Anchor on the first search term or phrase so a
    // common word later in the query can't hide a distinctive opening.
    let term = fts.split_once(" AND ").map_or(fts, |(first, _)| first);
    let mut marker = format!("\x01{anchor}\x02");
    while text.contains(&marker) {
        marker.push('\x02');
    }
    let byte = db
        .prepare_cached(
            "SELECT instr(CAST(highlight(docs,0,?3,'') AS BLOB),CAST(?3 AS BLOB))-1
             FROM docs WHERE docs MATCH ?1 AND rowid=?2",
        )?
        .query_row(params![term, rowid, marker], |r| r.get::<_, usize>(0))?;
    ensure!(text.is_char_boundary(byte));
    Ok(byte)
}

pub(super) fn excerpt(text: &str, byte: usize, end: usize, before: usize) -> (String, usize) {
    // Leave room for a long original quote as well as both omission marks.
    let context = (EXCERPT - 2)
        .saturating_sub(text[byte..end].chars().take(EXCERPT).count())
        .min(before);
    let start = if context == 0 {
        byte
    } else {
        text[..byte]
            .char_indices()
            .rev()
            .nth(context - 1)
            .map_or(0, |(i, _)| i)
    };
    let mut preview = if start == 0 {
        String::new()
    } else {
        "…".to_owned()
    };
    let mut chars = text[start..].chars();
    preview.extend(chars.by_ref().take(EXCERPT - usize::from(start > 0)));
    if chars.next().is_some() {
        preview.pop();
        preview.push('…');
    }
    (
        preview,
        text[start..byte].chars().count() + usize::from(start > 0),
    )
}

// Index updates can put a different message at the same position.
pub(super) fn fingerprint(row: &Row<'_>) -> rusqlite::Result<String> {
    Ok(fingerprint_text(
        row.get_ref(0)?.as_str()?,
        row.get_ref(1)?.as_str()?,
    ))
}

fn fingerprint_text(role: &str, text: &str) -> String {
    let mut hash = DefaultHasher::new();
    role.hash(&mut hash);
    text.hash(&mut hash);
    format!("{:x}", hash.finish())
}

fn rank(s: &Session) -> u8 {
    if s.name_match {
        0
    } else if s.role == "user" {
        1
    } else {
        2
    }
}

// A session can go on elsewhere after its terminal closed.
fn last_open(s: &Session) -> i64 {
    s.closed.map_or(s.time, |at| at.max(s.time))
}

fn limit(req: &Value) -> usize {
    req["limit"]
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .unwrap_or(30)
        .clamp(1, 100)
}

fn offset(req: &Value) -> Option<usize> {
    req["offset"]
        .as_u64()
        .and_then(|n| usize::try_from(n).ok())
        .filter(|n| *n <= isize::MAX.unsigned_abs())
}

// Look up only the visible hits. An old or dirty index remains searchable.
fn identify_hits(db: &Connection, rows: &mut [Value]) -> Result<()> {
    if rows.is_empty() || provenance::generation(db)?.is_none() {
        return Ok(());
    }
    let mut stmt = db.prepare(
        "SELECT revision,turn FROM insight_sessions s
         LEFT JOIN insight_turns t ON t.key=s.key AND t.at=?2 WHERE s.key=?1",
    )?;
    for hit in rows {
        let at = if hit["role"] == "name" {
            None
        } else {
            hit["at"].as_u64()
        };
        let mut matches = stmt.query(params![field(hit, "key"), at])?;
        if let Some(row) = matches.next()? {
            if let Some(turn) = row.get::<_, Option<String>>(1)? {
                hit["turn"] = Value::String(turn);
            } else if at.is_some() {
                continue;
            }
            hit["sessionRevision"] = Value::String(row.get(0)?);
        }
    }
    Ok(())
}

pub(super) fn search(db: &Connection, req: &Value) -> Result<Value> {
    let mut filter = Filter::search(field(req, "q"))?;
    let hits = matches(db, &filter)?;
    // When listing all sessions, key, name and time suffice for ranking.
    // Only fetch the remaining strings for the visible page.
    let summaries = filter.summaries_only(req);
    let mut rows = if summaries {
        session_summaries(db)?
    } else {
        sessions(db, req, &mut filter, &hits)?
    };
    let mut counts = Counts::default();
    let state = field(req, "state");
    let closed = req["closed"].as_object();
    rows.retain_mut(|s| {
        s.closed = closed.and_then(|times| times.get(&s.key)?.as_i64());
        if !filter.accepts(s) {
            return false;
        }
        // The title controls rank, but the matching message controls the reader.
        s.name_match = filter.matches_name(&s.name);
        if let Some(hit) = hits.get(&s.key) {
            s.count = hit.count;
            s.role = hit.role;
            s.at = hit.at;
        } else if !s.name_match {
            return false;
        } else if !filter.fts.is_empty() {
            s.count = 1;
        }
        counts.include(&s.state);
        state.is_empty() || state == "all" || s.state == state
    });
    let sort = field(req, "sort");
    rows.sort_unstable_by(|a, b| {
        match sort {
            "name" => a
                .name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase()),
            "oldest" => a.time.cmp(&b.time),
            "recent" => std::cmp::Ordering::Equal,
            "closed" => last_open(b).cmp(&last_open(a)),
            _ => rank(a).cmp(&rank(b)),
        }
        .then_with(|| b.time.cmp(&a.time))
        .then_with(|| a.key.cmp(&b.key))
    });
    // Another view can refresh the index between pages, shifting every offset.
    let mut revision = DefaultHasher::new();
    rows.hash(&mut revision);
    let revision = format!("{:x}", revision.finish());
    let start = offset(req).unwrap_or_default().min(rows.len());
    let end = (start + limit(req)).min(rows.len());
    let page = &mut rows[start..end];
    if summaries {
        let mut stmt = db.prepare("SELECT tool,profile,id,cwd FROM sessions WHERE key=?")?;
        for s in page.iter_mut() {
            (s.tool, s.profile, s.id, s.cwd) = stmt.query_row([&s.key], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?;
        }
    }
    for s in page.iter_mut() {
        s.gone = closed.is_some() && !Path::new(&s.cwd).is_dir();
        s.excerpt = if s.role == "name" {
            s.name.clone()
        } else if let Some(hit) = hits.get(&s.key) {
            message_excerpt(db, s, hit, &filter.fts)?
        } else {
            String::new()
        };
    }
    let mut result = json!({"rows":page,"more":end<rows.len(),"counts":counts,"revision":revision});
    if let Some(hits) = result["rows"].as_array_mut()
        && identify_hits(db, hits).is_err()
    {
        result["warnings"] = json!(["Prompt Insights is unavailable. Refresh the session index."]);
    }
    Ok(result)
}

fn message_excerpt(db: &Connection, s: &mut Session, hit: &Hit, fts: &str) -> Result<String> {
    let mut stmt = db.prepare_cached("SELECT role,text FROM messages WHERE rowid=?")?;
    let mut messages = stmt.query([hit.rowid])?;
    let row = messages.next()?.context("missing search hit")?;
    s.anchor = fingerprint(row)?;
    let text = row.get_ref(1)?.as_str()?;
    // A single long token can push the match out of a token-based snippet.
    // Keep short single-line hits on the fast path without a second FTS lookup.
    let snippet = if fts.is_empty() {
        text.chars().take(EXCERPT).collect()
    } else if text.len() <= EXCERPT && !text.contains(['\n', '\r']) {
        text.to_owned()
    } else {
        let byte = match_byte(db, fts, hit.rowid, text, &s.anchor)?;
        s.byte = Some(byte);
        excerpt(text, byte, byte, 8).0
    };
    Ok(snippet.split_whitespace().collect::<Vec<_>>().join(" "))
}
