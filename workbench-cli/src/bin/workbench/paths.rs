//! Where Workbench keeps its files, and the checks that a folder is private and safe to use.

use anyhow::{Context, Result, ensure};
use rustix::fs::{Access, access};
use rustix::process::geteuid;
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::{env, fs};

const MARKER: &str = ".workbench-root";

fn in_provider_home(path: &Path) -> bool {
    for part in path {
        let name = part
            .as_encoded_bytes()
            .split(|&b| b == b'-')
            .next()
            .unwrap_or_default();
        if [".claude", ".codex", ".agy", ".gemini", ".grok"]
            .iter()
            .any(|tool| name.eq_ignore_ascii_case(tool.as_bytes()))
        {
            return true;
        }
    }
    [
        "CLAUDE_CONFIG_DIR",
        "CODEX_HOME",
        "GEMINI_HOME",
        "GROK_HOME",
    ]
    .into_iter()
    .filter_map(env::var_os)
    .map(PathBuf::from)
    .any(|dir| dir.is_absolute() && path.starts_with(dir))
}

pub(super) fn private_record(path: &Path) -> Result<Option<fs::Metadata>> {
    let info = match path.symlink_metadata() {
        Ok(info) => info,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err.into()),
    };
    ensure!(
        info.is_file() && owned(&info) && info.nlink() == 1 && info.mode() & 0o7777 == 0o600,
        "invalid Workbench record at {}",
        path.display()
    );
    Ok(Some(info))
}

fn root_marker(path: &Path) -> Result<bool> {
    let Some(marker) = private_record(&path.join(MARKER))? else {
        return Ok(false);
    };
    ensure!(marker.len() == 0, "invalid Workbench root marker");
    Ok(true)
}

fn has_receipt(path: &Path) -> Result<bool> {
    let bin = path.join("bin");
    if !directory_exists(&bin)? {
        return Ok(false);
    }
    let receipt = bin.join(".workbench-install");
    Ok(private_record(&receipt)?.is_some()
        && fs::read_to_string(receipt)?.lines().next() == Some("herdr-workbench v1"))
}

pub(super) fn root(home: &Path) -> Result<PathBuf> {
    let path = match env::var_os("WORKBENCH_ROOT") {
        Some(path) => PathBuf::from(path),
        None => env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .unwrap_or_else(|| {
                home.join(if cfg!(target_os = "macos") {
                    "Library/Application Support"
                } else {
                    ".local/share"
                })
            })
            .join("herdr-workbench"),
    };
    for dir in [home, &path] {
        ensure!(
            dir.is_absolute()
                && !dir.components().any(|part| part == Component::ParentDir)
                && dir.to_str().is_some_and(|s| !s.contains(char::is_control)),
            "HOME and the Workbench root must be absolute paths without .. or control characters"
        );
    }
    let path: PathBuf = path.components().collect();
    ensure!(
        !in_provider_home(&path),
        "choose a Workbench directory outside provider homes"
    );
    ensure!(
        !home.starts_with(&path),
        "choose a dedicated Workbench directory outside HOME's ancestors"
    );
    if directory_exists(&path)? {
        let root = private_dir(&path)?;
        // A case-insensitive filesystem can have multiple spellings of HOME.
        ensure!(
            !home
                .metadata()
                .is_ok_and(|info| info.dev() == root.dev() && info.ino() == root.ino()),
            "the Workbench root cannot be HOME"
        );
        ensure!(
            fs::read_dir(&path)?.next().is_none() || root_marker(&path)? || has_receipt(&path)?,
            "choose an empty directory or an existing Workbench root"
        );
    }
    Ok(path)
}

// The folder with the checkouts of the user. install.sh --projects can name one
// outside the root, such as ~/code, in setup.json.
pub(super) fn projects(root: &Path) -> Result<PathBuf> {
    Ok(chosen(root, "projects")?.unwrap_or_else(|| root.join("projects")))
}

// The folder with the user's own rules, skills and settings, if there is one.
pub(super) fn profile(root: &Path) -> Result<Option<PathBuf>> {
    chosen(root, "profile")
}

fn chosen(root: &Path, name: &str) -> Result<Option<PathBuf>> {
    let setup = root.join("setup.json");
    if private_record(&setup)?.is_none() {
        return Ok(None);
    }
    let setup: serde_json::Value = serde_json::from_slice(&fs::read(setup)?)
        .ok()
        .context("setup.json in the Workbench root is not JSON")?;
    let Some(folder) = setup.get(name) else {
        return Ok(None);
    };
    folder
        .as_str()
        .filter(|path| path.starts_with('/') && !path.contains(char::is_control))
        .map(|path| Some(PathBuf::from(path)))
        .with_context(|| format!("{name} in setup.json is not an absolute path"))
}

pub(super) fn initialize(path: &Path) -> Result<()> {
    create(path)?;
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path.join(MARKER))
    {
        Ok(_) => Ok(()),
        Err(err) if err.kind() == ErrorKind::AlreadyExists && root_marker(path)? => Ok(()),
        Err(err) => Err(err.into()),
    }
}

// Inspect each component before touching a child, including dangling links.
pub(super) fn directory_exists(path: &Path) -> Result<bool> {
    let mut dir = PathBuf::new();
    for part in path {
        dir.push(part);
        match dir.symlink_metadata() {
            Ok(info) => ensure!(
                info.is_dir(),
                "{} must be a directory, not a link",
                dir.display()
            ),
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(false),
            Err(err) => return Err(err.into()),
        }
    }
    Ok(true)
}

pub(super) fn owned(info: &fs::Metadata) -> bool {
    info.uid() == geteuid().as_raw()
}

pub(super) fn private_dir(path: &Path) -> Result<fs::Metadata> {
    let info = path.symlink_metadata()?;
    ensure!(
        info.is_dir() && owned(&info) && info.mode() & 0o7777 == 0o700,
        "{} must be your own directory with mode 0700",
        path.display()
    );
    Ok(info)
}

// A launch check must not create any part of the destination.
pub(super) fn writable_parent(path: &Path) -> Result<&Path> {
    let mut parent = path;
    while !directory_exists(parent)? {
        parent = parent.parent().context("no parent directory")?;
    }
    access(parent, Access::WRITE_OK | Access::EXEC_OK)
        .with_context(|| format!("cannot write in {}", parent.display()))?;
    Ok(parent)
}

pub(super) fn check_private_output(path: &Path) -> Result<()> {
    if writable_parent(path)? == path {
        private_dir(path)?;
    }
    Ok(())
}

pub(super) fn create(path: &Path) -> Result<()> {
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(path)
        .with_context(|| format!("cannot create {}", path.display()))?;
    private_dir(path)?;
    Ok(())
}

// A folder of state/workbench. Each part of its path must be private.
pub(super) fn state(root: &Path, name: &str) -> Result<PathBuf> {
    let mut path = root.to_owned();
    for part in ["state", "workbench", name] {
        path.push(part);
        create(&path)?;
    }
    Ok(path)
}

pub(super) fn temp(cmd: &mut Command, home: &Path) {
    for key in ["TMPDIR", "TMP", "TEMP", "XDG_RUNTIME_DIR"] {
        cmd.env(key, home.join("tmp"));
    }
}
