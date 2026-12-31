//! `workbench-search`: answers one JSON request about the saved sessions of each account.
//! The request is the only argument, or stdin. The answer is one JSON value on stdout.

mod accounts;
mod adapters;
mod cache;
mod history;
mod index;
mod insights;
mod query;
mod targets;
mod work;

use accounts::Install;
use anyhow::{Context, Result, bail, ensure};
use cache::database;
use serde_json::{Value, json};
use std::env;
use std::io::Read;

// The most bytes of a request on stdin, as large as arguments can be.
const REQUEST_LIMIT: u64 = 1024 * 1024;
const PAGE_BYTES: usize = 64 * 1024;

fn uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit() && !b.is_ascii_uppercase(),
        })
}

fn field<'a>(value: &'a Value, key: &str) -> &'a str {
    value[key].as_str().unwrap_or_default()
}

fn request() -> Result<Value> {
    let mut args = env::args_os().skip(1);
    let req: Value = match args.next() {
        Some(text) => serde_json::from_str(text.to_str().context("encoding")?)?,
        // Other processes can see an argument, so private text comes this way.
        None => {
            let mut text = Vec::new();
            std::io::stdin()
                .take(REQUEST_LIMIT + 1)
                .read_to_end(&mut text)?;
            ensure!(u64::try_from(text.len())? <= REQUEST_LIMIT);
            serde_json::from_slice(&text)?
        }
    };
    ensure!(args.next().is_none() && req.is_object());
    Ok(req)
}

fn run() -> Result<Value> {
    let mut req = request()?;
    let install = Install::load()?;
    match field(&req, "op") {
        "work" => return Ok(work::request(&install, &req)),
        "identify" => {
            let Value::Array(mut live) = req["live"].take() else {
                return Ok(json!({"live":[]}));
            };
            for item in &mut live {
                targets::verify_active(&install, item);
            }
            return Ok(json!({"live":live}));
        }
        "query" => {
            if let Some(items) = req["live"].as_array_mut() {
                for item in items {
                    targets::identify(&install, item);
                }
            }
        }
        _ => {}
    }
    let op = field(&req, "op");
    let mut db = database(&install, op)?;
    if op == "refresh" {
        return index::refresh(&install, &mut db, field(&req, "stage"));
    }
    let tx = db.transaction()?;
    if !tx.table_exists(None, "sessions")? {
        index::schema::create(&tx)?;
    }
    match op {
        "insights" => insights::query(&tx, &req),
        "insight-feedback" => {
            let result = insights::query(&tx, &req)?;
            tx.commit()?;
            Ok(result)
        }
        "query" => query::search(&tx, &req),
        "read" => query::reader::read(&tx, &req),
        "validate" => Ok(targets::validate(&install, &tx, field(&req, "key")).unwrap_or_else(|_| {
            json!({"error":"Check the session, its owner and folder. It may already be open."})
        })),
        _ => bail!("invalid operation"),
    }
}

fn main() -> std::io::Result<()> {
    // Parsing and database errors can include prompt fragments. Keep both streams private.
    let result = run().unwrap_or_else(|_| {
        json!({"error":"Session history is unavailable. Check the private cache and try again."})
    });
    serde_json::to_writer(std::io::stdout().lock(), &result).map_err(std::io::Error::other)
}
