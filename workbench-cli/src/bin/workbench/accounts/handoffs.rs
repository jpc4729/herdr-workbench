//! What a new session gets from an earlier one, see workbench-handoff.py. Each handoff is
//! a private folder with a UUID as its name, and its file `account` has a line for each
//! source account.

use super::session_id;
use crate::paths;
use anyhow::{Context, Result};
use rustix::fs::{AtFlags, FlockOperation, Mode, OFlags, flock, open, openat, unlinkat};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);

pub(crate) fn folder(root: &Path) -> Result<PathBuf> {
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
pub(super) fn forget(root: &Path, account: &str) -> Result<()> {
    for handoff in all(root)? {
        if fs::read_to_string(handoff.join("account"))
            .is_ok_and(|from| from.lines().any(|id| id == account))
        {
            fs::remove_dir_all(handoff)?;
        }
    }
    Ok(())
}

// Keep this list and the expiry protocol in sync with mods/accounts/scripts/session.py.
fn transcript(name: &str) -> bool {
    if name == "transcript.md" {
        return true;
    }
    let Some(part) = name
        .strip_prefix("session-")
        .and_then(|s| s.strip_suffix(".md"))
    else {
        return false;
    };
    let n = part.strip_suffix("-all").unwrap_or(part);
    !n.is_empty() && !n.starts_with('0') && n.bytes().all(|b| b.is_ascii_digit())
}

fn expire(path: &Path) -> Result<()> {
    const PREFIX: &str = ".expiring-";
    let dir = open(
        path,
        OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
        Mode::empty(),
    )?;
    flock(&dir, FlockOperation::NonBlockingLockExclusive)?;
    paths::private_dir(path.parent().context("missing handoff directory")?)?;
    let mut modified = paths::private_dir(path)?
        .modified()?
        .duration_since(UNIX_EPOCH)?;
    let mut marker = None;
    let mut names = HashSet::new();
    for entry in fs::read_dir(path)? {
        let Ok(name) = entry?.file_name().into_string() else {
            return Ok(());
        };
        if let Some(stamp) = name.strip_prefix(PREFIX) {
            let seconds = stamp.parse::<u64>()?;
            if marker.is_some()
                || stamp != seconds.to_string()
                || !paths::private_record(&path.join(&name))?.is_some_and(|info| info.len() == 0)
            {
                return Ok(());
            }
            modified = Duration::from_secs(seconds);
            marker = Some(name);
        } else {
            names.insert(name);
        }
    }
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?;
    if now.saturating_sub(modified) <= KEEP {
        return Ok(());
    }

    // A previous sweep can have finished all the copies, leaving just the
    // account or the marker. Check every name and record before removing any.
    let finished = marker.is_some() && names.iter().all(|name| name == "account");
    if !finished && !(names.contains("account") && names.contains("handoff.md")) {
        return Ok(());
    }
    for name in &names {
        if !matches!(name.as_str(), "account" | "handoff.md") && !transcript(name) {
            return Ok(());
        }
        if paths::private_record(&path.join(name))?.is_none() {
            return Ok(());
        }
    }

    // Creating a file changes the directory's mtime. Publish its original
    // timestamp in the name in one exclusive create, before the first unlink.
    let marker = if let Some(marker) = marker {
        marker
    } else {
        let name = format!("{PREFIX}{}", modified.as_secs());
        openat(
            &dir,
            name.as_str(),
            OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::CLOEXEC,
            Mode::RUSR | Mode::WUSR,
        )?;
        name
    };
    let handoff = names.remove("handoff.md");
    let account = names.remove("account");
    for name in names {
        unlinkat(&dir, name, AtFlags::empty())?;
    }
    if handoff {
        unlinkat(&dir, "handoff.md", AtFlags::empty())?;
    }
    if account {
        unlinkat(&dir, "account", AtFlags::empty())?;
    }
    unlinkat(&dir, marker, AtFlags::empty())?;
    fs::remove_dir(path)?;
    Ok(())
}

// Each start of a session does this. It must not stop the session, and another
// start can remove the same folder.
pub(super) fn sweep(root: &Path) {
    for handoff in all(root).unwrap_or_default() {
        let _ = expire(&handoff);
    }
}

#[cfg(test)]
mod tests {
    use super::{folder, sweep};
    use crate::accounts::private_file;
    use crate::paths;
    use anyhow::Result;
    use std::fs;
    use std::os::unix::fs::symlink;
    use std::path::PathBuf;
    use std::time::UNIX_EPOCH;

    #[test]
    fn sweep_only_removes_private_handoff_copies() -> Result<()> {
        let root = tempfile::tempdir()?;
        let base = root.path().canonicalize()?;
        let folder = folder(&base)?;
        let copy = |n| -> Result<PathBuf> {
            let dir = folder.join(format!("{n:08}-89ab-cdef-0123-456789abcdef"));
            paths::create(&dir)?;
            private_file(&dir.join("account"))?;
            private_file(&dir.join("handoff.md"))?;
            Ok(dir)
        };
        let fresh = copy(1)?;
        let old = copy(2)?;
        private_file(&old.join("session-1.md"))?;
        private_file(&old.join("session-1-all.md"))?;
        let other = copy(3)?;
        private_file(&other.join("session-0.md"))?;
        let linked = copy(4)?;
        symlink(fresh.join("handoff.md"), linked.join("transcript.md"))?;
        let shared = copy(5)?;
        fs::hard_link(fresh.join("handoff.md"), shared.join("transcript.md"))?;
        for dir in [&old, &other, &linked, &shared] {
            fs::File::open(dir)?.set_modified(UNIX_EPOCH)?;
        }

        sweep(&base);
        assert!(!old.exists());
        for dir in [fresh, other, linked, shared] {
            assert!(dir.join("account").exists());
            assert!(dir.join("handoff.md").exists());
        }
        Ok(())
    }
}
