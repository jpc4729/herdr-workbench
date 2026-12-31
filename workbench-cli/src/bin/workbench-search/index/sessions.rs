//! Combine the parts of a session and update its message and title postings.

use crate::accounts::profile_tool;
use crate::history::{Part, Turn};
use anyhow::{Context, Result};
use rusqlite::{Connection, params};
use std::collections::HashMap;

pub(crate) fn parts(db: &Connection, key: &str) -> Result<Vec<(String, i64, Part)>> {
    let mut parts = Vec::new();
    let mut files =
        db.prepare_cached("SELECT source,time,data FROM parts WHERE key=? ORDER BY source")?;
    for row in files.query_map([key], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, i64>(1)?,
            r.get::<_, Vec<u8>>(2)?,
        ))
    })? {
        let (source, time, data) = row?;
        parts.push((source, time, serde_json::from_slice::<Part>(&data)?));
    }
    Ok(parts)
}

pub(crate) fn merged(parts: &[(String, i64, Part)]) -> (Vec<&Turn>, bool) {
    let mut positions = HashMap::new();
    let mut turns: Vec<&Turn> = Vec::new();
    let mut ordered = true;
    for (_, _, part) in parts {
        let mut previous = None;
        for turn in part.messages() {
            let at = if turn.id.is_empty() {
                turns.len()
            } else {
                *positions.entry(&turn.id).or_insert(turns.len())
            };
            if let Some(original) = turns.get(at) {
                ordered &= original.role == turn.role && original.text == turn.text;
            } else {
                turns.push(turn);
            }
            // Keep the first occurrence for search. Every split must agree
            // on the relative order before its context can support a rule.
            ordered &= previous.is_none_or(|last| last <= at);
            previous = Some(at);
        }
    }
    (turns, ordered)
}

pub(super) fn hide(db: &Connection, key: &str) -> Result<()> {
    db.prepare_cached("DELETE FROM messages WHERE key=?")?
        .execute([key])?;
    db.prepare_cached("DELETE FROM sessions WHERE key=?")?
        .execute([key])?;
    Ok(())
}

pub(super) fn rebuild(
    db: &Connection,
    key: &str,
    profile: &str,
    id: &str,
    name: Option<&String>,
) -> Result<()> {
    let tool = profile_tool(profile).context("profile")?;
    let parts = parts(db, key)?;
    let (turns, _) = merged(&parts);
    let first = turns.iter().find(|m| m.role == "user");
    let remove =
        parts.iter().any(|p| p.2.skip) || first.is_none() && matches!(tool, "claude" | "codex");
    if remove || parts.is_empty() {
        return hide(db, key);
    }
    let (path, time, part) = parts.iter().max_by_key(|part| part.1).context("source")?;
    let title = name
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            parts
                .iter()
                .rev()
                .map(|p| &p.2.name)
                .find(|n| !n.trim().is_empty())
        })
        .or_else(|| (!part.fallback.is_empty()).then_some(&part.fallback))
        .or_else(|| first.map(|m| &m.text))
        .map_or(tool, String::as_str);
    let title = title
        .trim()
        .chars()
        .take(160)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    // Keep the rowid and title postings stable when only messages changed.
    let values = params![key, tool, profile, id, part.cwd, title, time, path];
    if db
        .prepare_cached(
            "UPDATE sessions SET tool=?2,profile=?3,id=?4,cwd=?5,name=?6,time=?7,path=?8 WHERE key=?1",
        )?
        .execute(values)?
        == 0
    {
        db.prepare_cached("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?)")?
            .execute(values)?;
    }
    replace_messages(db, key, &turns)
}

fn replace_messages(db: &Connection, key: &str, turns: &[&Turn]) -> Result<()> {
    // Preserve the unchanged prefix of a split or extended rollout and its FTS entries.
    let mut old = db.prepare_cached("SELECT role,text FROM messages WHERE key=? ORDER BY at")?;
    let mut rows = old.query([key])?;
    let mut same = 0;
    for turn in turns {
        let Some(row) = rows.next()? else {
            break;
        };
        if row.get_ref(0)?.as_str()? != turn.role || row.get_ref(1)?.as_str()? != turn.text {
            break;
        }
        same += 1;
    }
    drop(rows);
    db.prepare_cached("DELETE FROM messages WHERE key=? AND at>=?")?
        .execute(params![key, same])?;
    let mut insert = db.prepare_cached("INSERT INTO messages VALUES(?,?,?,?)")?;
    for (at, m) in turns.iter().enumerate().skip(same) {
        insert.execute(params![key, at, m.role, m.text])?;
    }
    Ok(())
}
