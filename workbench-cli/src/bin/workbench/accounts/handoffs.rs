//! What a new session gets from an earlier one, see workbench-handoff.py. Each handoff is
//! a private folder with a UUID as its name, and its file `account` has a line for each
//! source account.

use super::session_id;
use crate::paths;
use anyhow::Result;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

const KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);

pub fn folder(root: &Path) -> Result<PathBuf> {
    paths::state(root, "handoffs")
}

fn all(root: &Path) -> Result<Vec<PathBuf>> {
    let folder = root.join("state/workbench/handoffs");
    if !paths::directory_exists(&folder)? {
        return Ok(Vec::new());
    }
    Ok(fs::read_dir(folder)?
        .flatten()
        .filter(|entry| {
            entry.file_type().is_ok_and(|kind| kind.is_dir())
                && entry.file_name().to_str().is_some_and(session_id)
        })
        .map(|entry| entry.path())
        .collect())
}

// They hold a copy of the history of the account, also one that has other accounts too.
pub fn forget(root: &Path, account: &str) -> Result<()> {
    for handoff in all(root)? {
        if fs::read_to_string(handoff.join("account"))
            .is_ok_and(|from| from.lines().any(|id| id == account))
        {
            fs::remove_dir_all(handoff)?;
        }
    }
    Ok(())
}

// Each start of a session does this. It must not stop the session, and another
// start can remove the same folder.
pub fn sweep(root: &Path) {
    for handoff in all(root).unwrap_or_default() {
        let old = handoff
            .symlink_metadata()
            .and_then(|info| info.modified())
            .is_ok_and(|at| at.elapsed().is_ok_and(|age| age > KEEP));
        if old {
            let _ = fs::remove_dir_all(handoff);
        }
    }
}
