//! `workbench-search`: answers one JSON request about the saved sessions of each account.
//! The request is the only argument, or stdin. The answer is one JSON value on stdout.

mod accounts;
mod adapters;
mod cache;
mod history;
mod index;
mod insights;
mod patterns;
mod provenance;
mod query;
mod review;
mod targets;
mod work;

use accounts::{Install, profile_tool};
use anyhow::{Context, Result, bail, ensure};
use cache::database;
use serde_json::{Value, json};
use std::env;
use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

// The most bytes of a request on stdin, as large as arguments can be.
const REQUEST_LIMIT: u64 = 1024 * 1024;

// A session of any tool that this program can index.
struct SavedSession {
    tool: &'static str,
    profile: String,
    id: String,
    cwd: String,
    name: String,
    time: i64,
    path: PathBuf,
    resumable: bool,
    prompts: Vec<String>,
}

impl SavedSession {
    pub fn key(&self) -> String {
        format!("{}:{}", self.profile, self.id)
    }

    pub(crate) fn needs_export(&self) -> bool {
        self.tool == "grok" && self.path.ends_with("meta.json")
    }
}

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

fn private_file(path: &Path) -> Result<File> {
    let file = File::options()
        .read(true)
        .custom_flags(
            (rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK)
                .bits()
                .try_into()?,
        )
        .open(path)?;
    let meta = file.metadata()?;
    ensure!(
        meta.is_file()
            && meta.nlink() == 1
            && meta.mode() & 0o444 != 0
            && meta.uid() == rustix::process::getuid().as_raw()
    );
    Ok(file)
}

// The records of a log. A line that is not JSON, such as one still being written, does not count.
fn json_lines(file: File) -> impl Iterator<Item = Result<Value>> {
    BufReader::new(file)
        .split(b'\n')
        .filter_map(|line| match line {
            Ok(bytes) => serde_json::from_slice(&bytes).ok().map(Ok),
            Err(error) => Some(Err(error.into())),
        })
}

fn run() -> Result<Value> {
    let mut args = env::args_os().skip(1);
    let mut req: Value = match args.next() {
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
    let install = Install::load()?;
    let op = field(&req, "op").to_owned();
    if op.starts_with("assess-") {
        return Ok(review::request(&install, &req));
    }
    if op == "work" {
        return Ok(work::request(&install, &req));
    }
    if matches!(op.as_str(), "query" | "identify") {
        if let Some(items) = req["live"].as_array_mut() {
            for item in items {
                if op == "identify" {
                    targets::verify_active(&install, item);
                } else {
                    targets::identify(&install, item);
                }
            }
        }
        if op == "identify" {
            return Ok(json!({"live":req["live"].as_array().cloned().unwrap_or_default()}));
        }
    }
    let mut db = database(&install, &op)?;
    if op == "refresh" {
        return index::refresh(&install, &mut db, field(&req, "stage"));
    }
    let tx = db.transaction()?;
    if !tx.table_exists(None, "sessions")? {
        index::schema(&tx)?;
    }
    match op.as_str() {
        "insights" => insights::query(&tx, &req),
        "insight-feedback" => {
            let result = insights::query(&tx, &req)?;
            tx.commit()?;
            Ok(result)
        }
        "query" => query::search(&tx, &req),
        "read" => query::read(&tx, &req),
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
