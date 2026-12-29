//! The private databases of saved history in <root>/cache/workbench-search.

use crate::{Install, index};
use anyhow::{Result, ensure};
use rusqlite::{Connection, OpenFlags};
use std::fs::{self, File};
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::Path;
use std::time::Duration;

pub enum Cache {
    Index,
    Refresh,
    Reservations,
    Work,
}

pub fn private_cache(home: &Path, cache: Cache) -> Result<Connection> {
    let name = match cache {
        Cache::Reservations => "reviews.sqlite3",
        Cache::Work => "work.sqlite3",
        Cache::Index | Cache::Refresh => "index.sqlite3",
    };
    let create = !matches!(cache, Cache::Index);
    let root = home.join("cache");
    let dir = root.join("workbench-search");
    let uid = rustix::process::geteuid().as_raw();
    for path in [&root, &dir] {
        if create {
            match fs::DirBuilder::new().mode(0o700).create(path) {
                Ok(()) => {}
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e.into()),
            }
        }
        let meta = match path.symlink_metadata() {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Connection::open_in_memory()?),
            Err(e) => return Err(e.into()),
        };
        ensure!(meta.is_dir() && meta.uid() == uid && meta.mode() & 0o077 == 0);
    }
    for suffix in ["", "-shm", "-wal", "-journal"] {
        match dir.join(format!("{name}{suffix}")).symlink_metadata() {
            Ok(m) => {
                ensure!(m.is_file() && m.uid() == uid && m.nlink() == 1 && m.mode() & 0o077 == 0)
            }
            Err(e) if e.kind() == ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    let path = dir.join(name);
    if create {
        match File::options()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&path)
        {
            Ok(_) => {}
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
    } else if !path.try_exists()? {
        return Ok(Connection::open_in_memory()?);
    }
    let db = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW,
    )?;
    db.busy_timeout(match cache {
        Cache::Refresh => Duration::from_secs(180),
        // Wait for the first read of a large session.
        Cache::Work => Duration::from_secs(10),
        Cache::Index | Cache::Reservations => Duration::from_millis(100),
    })?;
    db.execute_batch(
        "PRAGMA temp_store=MEMORY; PRAGMA trusted_schema=OFF; PRAGMA mmap_size=268435456",
    )?;
    Ok(db)
}

pub fn database(install: &Install, op: &str) -> Result<Connection> {
    let refresh = op == "refresh";
    let db = private_cache(
        &install.root,
        if refresh {
            Cache::Refresh
        } else {
            Cache::Index
        },
    )?;
    // Only a refresh can replace an index from another version.
    if !refresh && !index::current(&db)? {
        return Ok(Connection::open_in_memory()?);
    }
    // A login can be withdrawn between a refresh and a reader request.
    // Do not expose saved turns until a refresh removes disconnected sources.
    if !refresh && op != "validate" {
        let mut profiles = db.prepare("SELECT DISTINCT profile FROM sessions")?;
        for profile in profiles.query_map([], |row| row.get::<_, String>(0))? {
            install.account(&profile?)?;
        }
    }
    Ok(db)
}
