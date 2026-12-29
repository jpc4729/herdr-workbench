//! The Work view: the steps, tests, changed files and agents of the session in a terminal.

mod log;
mod output;
mod record;
mod reply;
mod shell;
mod store;
#[cfg(test)]
mod tests;

use crate::cache::{Cache, private_cache};
use crate::index::{log_folders, walk};
use crate::{Install, field, targets, uuid};
use anyhow::{Context, Result};
use log::{Log, Notice, Via};
use reply::View;
use rusqlite::{Connection, TransactionBehavior};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use store::Store;

// One transcript. The main session has no agent id.
struct Transcript<'a> {
    agent: String,
    path: PathBuf,
    // Its steps are in the store under this row.
    row: i64,
    log: Log<'a>,
}

#[derive(Default)]
struct Session<'a> {
    transcripts: Vec<Transcript<'a>>,
    // Claude keeps facts of an agent beside its transcript.
    facts: HashMap<String, Value>,
}

impl Session<'_> {
    fn notice(&self, id: &str) -> Option<&Notice> {
        self.transcripts.iter().find_map(|s| s.log.notices.get(id))
    }
}

fn unknown(reason: &str) -> Value {
    json!({"status":"unknown","reason":reason})
}

// The work of the session that a terminal shows now. `live` is the terminal, as
// in `identify`. Times are ms since the epoch. Each failure gives
// `unknown`, so that nobody reads it as a session with no work.
//
// With no other field it gives the newest steps and the facts of the whole
// session. `cut` counts what the reply has no space for. One more field asks
// for something else: `before` a step for older steps, `files` with the path of
// the last known file for more files, `output` with a step for its output, and
// `command` with a script for its newest finished run in `folder`, which is a
// checkout or, outside Git, any folder. `here` is false if it has none there:
// the run is then the newest one elsewhere.
pub fn request(install: &Install, req: &Value) -> Value {
    let mut live = req["live"].clone();
    let tool = field(&live, "tool").to_owned();
    if !matches!(tool.as_str(), "claude" | "codex") {
        return unknown("tool");
    }
    targets::verify_active(install, &mut live);
    let (profile, id) = (field(&live, "profile"), field(&live, "id"));
    if profile.is_empty() || !uuid(id) {
        return unknown("session");
    }
    let Ok(account) = install.account(profile) else {
        return unknown("session");
    };
    let root = &account.config;
    // Saved state only saves time, so a cache that cannot open is no failure.
    private_cache(&install.root, Cache::Work)
        .or_else(|_| Ok(Connection::open_in_memory()?))
        .and_then(|mut db| {
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let store = Store::new(&tx, account.user_home.to_str().context("home")?)?;
            let session = if tool == "claude" {
                claude(&store, root, id)
            } else {
                codex(&store, root, id)
            };
            let dropped = store.sweep()?;
            let reply = session
                .and_then(|session| answer(&View::new(&store, &tool, profile, id, &session)?, req));
            // Also keep what was read before a failure.
            tx.commit()?;
            if dropped {
                // Parts of deleted rows can stay in pages that are in use, and the
                // file keeps its size. The reply does not depend on this, and the
                // next drop does it again.
                let _ = db.execute_batch("VACUUM");
            }
            reply
        })
        .unwrap_or_else(|_| unknown("unreadable"))
}

fn answer(view: &View, req: &Value) -> Result<Value> {
    let asked = |key: &str| req.get(key).map(|value| value.as_str().context("text"));
    let reply = if let Some(text) = asked("command") {
        return view.command(text?, field(req, "folder"));
    } else if let Some(id) = asked("output") {
        view.output(id?)?
    } else if let Some(id) = asked("before") {
        view.before(id?)?
    } else if let Some(path) = asked("files") {
        view.files(path?)?
    } else {
        return view.live();
    };
    // The record can have changed since the client got the id or the path.
    Ok(reply.unwrap_or_else(|| unknown("missing")))
}

// Claude writes no file before the first prompt, so none is an empty session.
fn claude<'a>(store: &Store<'a>, root: &Path, id: &str) -> Result<Session<'a>> {
    let mut session = Session::default();
    let projects = root.join("projects");
    anyhow::ensure!(!projects.is_symlink());
    let projects = match projects.read_dir() {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(session),
        projects => projects?,
    };
    let mut folders = projects
        .map(|entry| Ok(entry?.path()))
        .collect::<Result<Vec<_>>>()?;
    folders.sort();
    let mut agents = Vec::new();
    for folder in folders {
        if folder.is_symlink() {
            continue;
        }
        let path = folder.join(format!("{id}.jsonl"));
        if !path.try_exists()? {
            continue;
        }
        let (row, log) = store.read("claude", &path)?;
        session.transcripts.push(Transcript {
            agent: String::new(),
            path,
            row,
            log,
        });
        // An agent of a workflow is two folders deeper.
        if !folder.join(id).is_symlink() {
            walk(&folder.join(id).join("subagents"), 2, &mut agents)?;
        }
    }
    let mut found = Vec::new();
    for path in &agents {
        let name = path.file_stem().and_then(|s| s.to_str()).context("name")?;
        // A workflow also keeps a journal there.
        let Some(agent) = name.strip_prefix("agent-") else {
            continue;
        };
        let facts = targets::small(&path.with_extension("meta.json")).unwrap_or_default();
        found.push((facts["spawnDepth"].as_u64(), agent.to_owned(), path.clone()));
        session.facts.insert(agent.to_owned(), facts);
    }
    // An agent can start with a copy of its parent's records, so parents are first.
    found.sort();
    for (_, agent, path) in found {
        let (row, log) = store.read("claude", &path)?;
        session.transcripts.push(Transcript {
            agent,
            path,
            row,
            log,
        });
    }
    Ok(session)
}

// The id of the thread in the name of a rollout. A rewound thread goes on in
// another file, which has the id of that part after the id of the thread.
fn thread(path: &Path) -> Option<&str> {
    let name = path.file_stem()?.to_str()?.strip_prefix("rollout-")?;
    let name = name.split_once('_').map_or(name, |(thread, _)| thread);
    name.get(name.len().checked_sub(36)?..)
        .filter(|id| uuid(id))
}

fn codex<'a>(store: &Store<'a>, root: &Path, id: &str) -> Result<Session<'a>> {
    let mut paths = Vec::new();
    for (folder, depth) in log_folders("codex") {
        walk(&root.join(folder), *depth, &mut paths)?;
    }
    paths.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    let mut rollouts: HashMap<&str, Vec<&Path>> = HashMap::new();
    for path in &paths {
        if let Some(thread) = thread(path) {
            rollouts.entry(thread).or_default().push(path);
        }
    }
    let mut session = Session::default();
    let mut known = HashSet::from([id.to_owned()]);
    let mut waiting = VecDeque::from([(id.to_owned(), String::new())]);
    while let Some((thread, agent)) = waiting.pop_front() {
        for path in rollouts.get(thread.as_str()).into_iter().flatten() {
            let (row, log) = store.read("codex", path)?;
            // A split or archived copy can keep its name after its contents change.
            if log.history.id != thread {
                continue;
            }
            // An agent can also write to its parent or to another session.
            if !agent.is_empty() && !known.contains(&log.parent) {
                continue;
            }
            for launch in &log.launches {
                if launch.via == Via::Native && known.insert(launch.agent.clone()) {
                    waiting.push_back((launch.agent.clone(), launch.agent.clone()));
                }
            }
            session.transcripts.push(Transcript {
                agent: agent.clone(),
                path: path.to_path_buf(),
                row,
                log,
            });
        }
    }
    session.transcripts.first().context("rollout")?;
    Ok(session)
}
