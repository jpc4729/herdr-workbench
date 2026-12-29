//! The preview of what a provider would get to review one prompt. Nothing sends it.

mod preview;
#[cfg(test)]
mod tests;

use crate::cache::{Cache, database, private_cache};
use crate::{Install, field};
use anyhow::{Context, Result, ensure};
use preview::Selection;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

const TTL: i64 = 600_000;

fn now() -> Result<i64> {
    Ok(SystemTime::now()
        .duration_since(UNIX_EPOCH)?
        .as_millis()
        .try_into()?)
}

fn changed() -> anyhow::Error {
    anyhow::Error::msg("changed")
}

fn failure(error: anyhow::Error) -> Value {
    let code = error
        .downcast_ref::<&'static str>()
        .copied()
        .filter(|code| matches!(*code, "cancelled" | "changed" | "expired"))
        .unwrap_or("unavailable");
    json!({"error":"The review could not be confirmed. Open a fresh preview.","code":code})
}

pub(super) fn request(install: &Install, req: &Value) -> Value {
    private_cache(&install.root, Cache::Reservations)
        .and_then(|db| handle(install, &db, req, || database(install, "assess")))
        .unwrap_or_else(failure)
}

// No provider can receive a review, so this never sends one. A reference pages
// through its preview or cancels it.
fn handle(
    install: &Install,
    db: &Connection,
    req: &Value,
    open_search: impl FnOnce() -> Result<Connection>,
) -> Result<Value> {
    let op = field(req, "op");
    let reference = field(req, "reference");
    let prepare = op == "assess-prepare";
    ensure!(prepare || op == "assess-cancel");
    if !prepare || req.get("reference").is_some() {
        ensure!(reference.len() == 48 && reference.bytes().all(|b| b.is_ascii_hexdigit()));
        let fields = req.as_object().context("request")?;
        if prepare {
            ensure!(fields.len() == 4 && req["machine"] == "" && req["cursor"].is_string());
        } else {
            ensure!(fields.len() == 2);
        }
    }
    // Use a separate private database so Cancel never needs the search writer
    // lock. No transcript goes here. Existing files have the columns target,
    // state and lease, which nothing reads.
    db.execute_batch(
        "PRAGMA secure_delete=ON;
         CREATE TABLE IF NOT EXISTS reservations(
            reference TEXT PRIMARY KEY DEFAULT(hex(randomblob(24))),
            target TEXT NOT NULL,state TEXT NOT NULL,expires INTEGER NOT NULL,
            lease INTEGER,selection TEXT NOT NULL,binding TEXT NOT NULL);",
    )?;
    db.execute(
        "DELETE FROM reservations WHERE reference<>? AND expires<=?",
        params![reference, now()?],
    )?;
    if !prepare {
        cancel(db, reference)?;
        return Ok(json!({"cancelled":true}));
    }
    if reference.is_empty() {
        let selection = Selection::parse(req)?;
        let preview = selection.preview(install, &open_search()?)?;
        let expires = now()? + TTL;
        let reference: String = db.query_row(
            "INSERT INTO reservations(target,state,expires,selection,binding)
             VALUES('','prepared',?,?,?) RETURNING reference",
            params![expires, serde_json::to_string(&selection)?, preview.binding],
            |r| r.get(0),
        )?;
        return preview.page(&reference, expires, "");
    }
    let (selection, binding, expires) = db
        .query_row(
            "SELECT selection,binding,expires FROM reservations WHERE reference=?",
            [reference],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get(2)?)),
        )
        .optional()?
        .context("cancelled")?;
    if expires <= now()? {
        cancel(db, reference)?;
        return Err(anyhow::Error::msg("expired"));
    }
    let selection: Selection = serde_json::from_str(&selection)?;
    let preview = selection.preview(install, &open_search()?)?;
    ensure!(preview.binding == binding, changed());
    preview.page(reference, expires, field(req, "cursor"))
}

fn cancel(db: &Connection, reference: &str) -> Result<()> {
    db.execute("DELETE FROM reservations WHERE reference=?", [reference])?;
    Ok(())
}
