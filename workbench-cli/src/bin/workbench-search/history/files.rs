//! Read the private transcripts used by Search, Insights and Work.

use anyhow::{Result, ensure};
use serde_json::Value;
use std::fs::{File, Metadata};
use std::hash::{DefaultHasher, Hasher};
use std::io::{BufRead, BufReader, Read};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

pub(crate) fn private_file(path: &Path) -> Result<File> {
    let file = File::options()
        .read(true)
        .custom_flags(
            (rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK)
                .bits()
                .try_into()?,
        )
        .open(path)?;
    let meta = file.metadata()?;
    ensure!(meta.is_file() && meta.nlink() == 1 && readable_by_owner(&meta));
    Ok(file)
}

pub(crate) fn readable_by_owner(meta: &Metadata) -> bool {
    meta.mode() & 0o444 != 0 && meta.uid() == rustix::process::getuid().as_raw()
}

// The records of a log. A line that is not JSON, such as one still being written, does not count.
pub(crate) fn json_lines(file: File) -> impl Iterator<Item = Result<Value>> {
    BufReader::new(file)
        .split(b'\n')
        .filter_map(|line| match line {
            Ok(bytes) => serde_json::from_slice(&bytes).ok().map(Ok),
            Err(error) => Some(Err(error.into())),
        })
}

pub(crate) fn stamp(meta: &Metadata) -> String {
    format!(
        "{}:{}:{}:{}:{}",
        meta.dev(),
        meta.ino(),
        meta.mtime(),
        meta.mtime_nsec(),
        meta.len()
    )
}

// The device and inode identify the file even when its contents change.
pub(crate) fn same_file(old: &str, new: &str) -> bool {
    old.split(':').take(2).eq(new.split(':').take(2))
}

// A growing file can also have edits in its middle. Check the previous
// bytes of changed files without parsing or storing any raw log records.
pub(crate) fn prefix(file: &mut File, pos: u64) -> Result<DefaultHasher> {
    let mut hash = DefaultHasher::new();
    let mut reader = BufReader::with_capacity(65536, file.take(pos));
    loop {
        let bytes = reader.fill_buf()?;
        if bytes.is_empty() {
            return Ok(hash);
        }
        let n = bytes.len();
        hash.write(bytes);
        reader.consume(n);
    }
}

pub(crate) fn walk(dir: &Path, depth: u8, files: &mut Vec<PathBuf>) -> Result<()> {
    if dir.is_symlink() || !dir.try_exists()? {
        return Ok(());
    }
    let mut complete = true;
    for entry in dir.read_dir()? {
        let Ok((entry, kind)) = entry.and_then(|e| e.file_type().map(|kind| (e, kind))) else {
            complete = false;
            continue;
        };
        if kind.is_dir() && depth > 0 {
            complete &= walk(&entry.path(), depth - 1, files).is_ok();
        } else if kind.is_file() && entry.path().extension().is_some_and(|e| e == "jsonl") {
            files.push(entry.path());
        }
    }
    ensure!(complete);
    Ok(())
}

pub(crate) fn log_folders(tool: &str) -> &'static [(&'static str, u8)] {
    if tool == "claude" {
        &[("projects", 1)]
    } else {
        &[("sessions", 3), ("archived_sessions", 3)]
    }
}
