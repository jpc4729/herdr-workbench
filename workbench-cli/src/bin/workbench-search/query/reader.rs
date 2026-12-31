//! Page through one conversation. Prompt Insights also binds each cursor to a verified request.

use super::{fingerprint, fingerprint_text, limit, offset};
use crate::insights::provenance;
use crate::{PAGE_BYTES, field};
use anyhow::{Result, ensure};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use std::hash::{DefaultHasher, Hash, Hasher};

// Even six-byte JSON escapes leave room for metadata under Herdr's 8 MiB exec limit.
const COPY_CHUNK: usize = 1024 * 1024;
const COPY_LIMIT: usize = 8 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Direction {
    Earlier,
    Later,
}

pub(crate) fn read(db: &Connection, req: &Value) -> Result<Value> {
    if req.get("sessionRevision").is_some()
        || !req["turn"].is_null()
        || req["single"] == true
        || req["copy"] == true
        || !req["cursor"]["binding"].is_null()
    {
        return verified_read(db, req);
    }
    let key = field(req, "key");
    if key.starts_with("live:") {
        return Ok(json!({"messages":[],"more":false,"offset":0}));
    }
    if let Some(expected) = req["anchor"].as_str() {
        let at = req["at"].as_u64().unwrap_or_default();
        let actual = db.query_row(
            "SELECT role,text FROM messages WHERE key=? AND at=?",
            params![key, at],
            fingerprint,
        )?;
        if actual != expected {
            return Ok(json!({"error":"The matching message changed. Search again."}));
        }
    }
    ensure!(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sessions WHERE key=?)",
        [key],
        |r| r.get::<_, bool>(0)
    )?);
    read_page(db, req)
}

fn cursor(offset: usize, byte: usize, direction: Direction) -> Value {
    json!({"offset":offset,"byte":byte,"reverse":direction == Direction::Earlier})
}

// A cursor names the first or last message to include. Byte zero starts
// at that message's leading edge for Later and trailing edge for Earlier.
fn fragment(
    text: &str,
    byte: usize,
    direction: Direction,
    size: usize,
) -> Result<std::ops::Range<usize>> {
    ensure!(byte < text.len());
    let (mut start, mut end) = if direction == Direction::Earlier {
        let end = if byte == 0 { text.len() } else { byte };
        (end.saturating_sub(size), end)
    } else {
        (byte, (byte + size).min(text.len()))
    };
    while !text.is_char_boundary(start) {
        start += 1;
    }
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    Ok(start..end)
}

fn binding(req: &Value, cursor: &Value) -> String {
    let mut hash = DefaultHasher::new();
    // Preserve bindings issued to ordinary readers by older helpers.
    if req["copy"] == true {
        "copy".hash(&mut hash);
    }
    for name in [
        "key",
        "sessionRevision",
        "at",
        "turn",
        "role",
        "anchor",
        "prompts",
        "single",
        "limit",
    ] {
        req[name].hash(&mut hash);
    }
    for name in ["offset", "byte", "reverse"] {
        cursor[name].hash(&mut hash);
    }
    format!("{:x}", hash.finish())
}

// A session may open at any indexed message. A message hit must still identify
// the same occurrence, even if the identical text appears elsewhere.
fn turn_anchor(
    db: &Connection,
    key: &str,
    revision: &str,
    at: u64,
    turn: &str,
    role: &str,
) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT role,text FROM messages JOIN insight_turns USING(key,at)
         JOIN insight_sessions USING(key)
         WHERE key=? AND revision=? AND at=? AND turn=? AND role=?",
            params![key, revision, at, turn, role],
            fingerprint,
        )
        .optional()?)
}

fn valid_target(db: &Connection, req: &Value) -> Result<bool> {
    let role = field(req, "role");
    if matches!(role, "" | "name") {
        return Ok(req["turn"].is_null() && req["anchor"].is_null());
    }
    let Some(at) = req["at"].as_u64() else {
        return Ok(false);
    };
    if req["prompts"] == true && role != "user" {
        return Ok(false);
    }
    let actual = turn_anchor(
        db,
        field(req, "key"),
        field(req, "sessionRevision"),
        at,
        field(req, "turn"),
        role,
    )?;
    Ok(actual.is_some() && actual.as_deref() == req["anchor"].as_str())
}

fn verified_read(db: &Connection, req: &Value) -> Result<Value> {
    let key = field(req, "key");
    let revision = field(req, "sessionRevision");
    if revision.is_empty() || key.starts_with("live:") || provenance::generation(db)?.is_none() {
        return Ok(json!({"error":"Refresh saved sessions before opening Prompt Insights."}));
    }
    let session = db
        .query_row(
            "SELECT messages,prompts,stale,ordered FROM insight_sessions WHERE key=? AND revision=?",
            [key, revision],
            |row| {
                Ok((
                    row.get::<_, usize>(0)?,
                    row.get::<_, usize>(1)?,
                    row.get::<_, bool>(2)?,
                    row.get::<_, bool>(3)?,
                ))
            },
        )
        .optional()?;
    let Some((messages, prompts, stale, ordered)) = session else {
        return Ok(json!({"error":"The saved session changed. Open it again."}));
    };
    let single = req["single"] == true;
    if !single && !valid_target(db, req)? {
        return Ok(json!({"error":"The matching message changed. Search again."}));
    }
    let cursor = &req["cursor"];
    let count = if req["prompts"] == true {
        prompts
    } else {
        messages
    };
    if req["copy"] == true && (!single || req["role"] != "user")
        || !cursor.is_null() && cursor["binding"] != binding(req, cursor)
        || !req["offset"].is_null() && (single || offset(req).is_none_or(|pos| pos >= count.max(1)))
        || !req["at"].is_null()
            && req["at"]
                .as_u64()
                .is_none_or(|at| at >= messages.max(1) as u64)
        || !req["byte"].is_null() && req["byte"].as_u64().is_none()
        || !req["single"].is_null() && !req["single"].is_boolean()
    {
        return Ok(json!({"error":"Invalid message position. Open the session again."}));
    }
    let mut page = read_page(db, req)?;
    // Single-turn reads always include the target. Verify its returned identity
    // here so we fetch and hash the full message just once per request.
    if single
        && ["at", "role", "turn", "anchor"]
            .iter()
            .any(|&name| req[name] != page["messages"][0][name])
    {
        return Ok(json!({"error":"The matching message changed. Search again."}));
    }
    for name in ["prev", "next"] {
        if !page[name].is_null() {
            page[name]["binding"] = json!(binding(req, &page[name]));
        }
    }
    page["key"] = json!(key);
    page["sessionRevision"] = json!(revision);
    page["messageCount"] = json!(messages);
    page["promptCount"] = json!(prompts);
    page["stale"] = json!(stale);
    page["ordered"] = json!(ordered);
    Ok(page)
}

fn read_page(db: &Connection, req: &Value) -> Result<Value> {
    use Direction::{Earlier, Later};

    let key = field(req, "key");
    let verified = req["sessionRevision"].is_string();
    let single = req["single"] == true;
    let limit = if single { 1 } else { limit(req) };
    let at = req["at"].as_u64().unwrap_or_default();
    let prompts = req["prompts"] == true;
    let requested = offset(&req["cursor"]).or_else(|| offset(req));
    let direction = if req["cursor"]["reverse"] == true {
        Earlier
    } else {
        Later
    };
    let anchor = if let Some(pos) = requested {
        pos
    } else if prompts {
        db.query_row(
            "SELECT count(*) FROM messages WHERE key=? AND role='user' AND at<?",
            params![key, at],
            |r| r.get::<_, usize>(0),
        )?
    } else {
        usize::try_from(at)?
    };
    let start = if direction == Earlier {
        anchor.saturating_sub(limit - 1)
    } else {
        requested.unwrap_or(anchor.saturating_sub(limit / 2))
    };
    // Select a contiguous window around the match before loading any bodies.
    let mut stmt = db.prepare(if prompts {
        "SELECT at,octet_length(text) FROM messages WHERE key=?1 AND role='user' ORDER BY at LIMIT ?3 OFFSET ?2"
    } else {
        "SELECT at,octet_length(text) FROM messages WHERE key=? AND at>=? ORDER BY at LIMIT ?"
    })?;
    let sizes = stmt
        .query_map(params![key, start, limit + 1], |r| {
            Ok((r.get::<_, usize>(0)?, r.get::<_, usize>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if sizes.is_empty() {
        ensure!(!single);
        let prev = start.checked_sub(1).map(|i| cursor(i, 0, Earlier));
        return Ok(json!({"messages":[],"offset":start,"more":false,"prev":prev}));
    }
    let mut first = (anchor - start).min(sizes.len() - 1);
    let mut last = first;
    let mut bytes = sizes[first].1;
    let page_bytes = if req["copy"] == true {
        ensure!(bytes <= COPY_LIMIT);
        COPY_CHUNK
    } else {
        PAGE_BYTES
    };
    while first > 0 && bytes + sizes[first - 1].1 <= page_bytes {
        first -= 1;
        bytes += sizes[first].1;
    }
    while direction == Later
        && last + 1 < limit.min(sizes.len())
        && bytes + sizes[last + 1].1 <= page_bytes
    {
        last += 1;
        bytes += sizes[last].1;
    }
    let position = start + first;
    let mut prev = (!single && position > 0).then(|| cursor(position - 1, 0, Earlier));
    let mut next = (!single && last + 1 < sizes.len()).then(|| cursor(start + last + 1, 0, Later));
    let mut stmt = db.prepare(if verified {
        "SELECT at,role,text,turn,origin FROM messages LEFT JOIN insight_turns USING(key,at)
         WHERE key=? AND at BETWEEN ? AND ? AND (?=0 OR role='user') ORDER BY at"
    } else {
        "SELECT at,role,text FROM messages WHERE key=? AND at BETWEEN ? AND ?
         AND (?=0 OR role='user') ORDER BY at"
    })?;
    let mut rows = stmt.query(params![key, sizes[first].0, sizes[last].0, prompts])?;
    let mut messages = Vec::new();
    while let Some(row) = rows.next()? {
        let index = row.get::<_, usize>(0)?;
        ensure!(!single || index == usize::try_from(at)?);
        let role = row.get_ref(1)?.as_str()?;
        let text = row.get_ref(2)?.as_str()?;
        let range = if text.len() > page_bytes {
            let byte = if requested.is_none() && index == usize::try_from(at)? {
                req["byte"].as_u64().unwrap_or_default().saturating_sub(128)
            } else {
                req["cursor"]["byte"].as_u64().unwrap_or_default()
            };
            let range = fragment(text, usize::try_from(byte)?, direction, page_bytes)?;
            if range.start > 0 {
                prev = Some(cursor(position, range.start, Earlier));
            }
            if range.end < text.len() {
                next = Some(cursor(position, range.end, Later));
            }
            range
        } else {
            0..text.len()
        };
        let mut message = json!({"at":index,"role":role,"text":&text[range.clone()]});
        if verified {
            message["turn"] = Value::String(row.get(3)?);
            message["origin"] = json!(row.get_ref(4)?.as_str_or_null()?);
            message["anchor"] = Value::String(fingerprint_text(role, text));
            message["start"] = json!(range.start);
            message["end"] = json!(range.end);
            message["total"] = json!(text.len());
        }
        messages.push(message);
    }
    Ok(json!({"messages":messages,"offset":position,"more":next.is_some(),"prev":prev,"next":next}))
}
