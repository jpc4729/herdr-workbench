//! Use the tool folders that the user already has: copy their history with `--import`, or
//! use one in place with `--use`.

use super::{
    Account, Accounts, LINKED, PENDING, READY, TOOLS, parse_profile, private_file,
    template::Template,
};
use crate::{cli, paths};
use anyhow::{Context, Result, ensure};
use rustix::fs::{CWD, Mode, OFlags, RenameFlags, open, renameat_with};
use std::collections::{BTreeMap, HashSet};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::{fs, io, io::Write};
use tempfile::TempDir;

fn personal_id(name: &str, path: &Path) -> Option<String> {
    let name = name.strip_prefix('.')?;
    let (mut tool, suffix) = match name.split_once('-') {
        Some(parts) => parts,
        None => (name, "default"),
    };
    if tool == "gemini" {
        if !path
            .join("antigravity-cli")
            .symlink_metadata()
            .ok()?
            .is_dir()
        {
            return None;
        }
        tool = "agy";
    }
    let id = format!("{tool}-{suffix}");
    parse_profile(&id)?;
    Some(id)
}

fn candidates(home: &Path, root: &Path) -> Result<BTreeMap<String, PathBuf>> {
    let mut existing = HashSet::new();
    let accounts = root.join("accounts");
    if paths::directory_exists(&accounts)? {
        paths::private_dir(&accounts)?;
        for entry in fs::read_dir(&accounts)? {
            existing.insert(entry?.file_name().to_ascii_lowercase());
        }
    }

    let mut personal = BTreeMap::<String, Vec<String>>::new();
    if paths::directory_exists(home)? {
        for entry in fs::read_dir(home)? {
            let entry = entry?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if entry.file_type()?.is_dir()
                && let Some(id) = personal_id(&name, &entry.path())
                && !existing.contains(std::ffi::OsStr::new(&id))
            {
                personal.entry(id).or_default().push(name);
            }
        }
    }
    let mut sources = BTreeMap::new();
    for (id, names) in personal {
        // Distinguish legacy folders that would import to the same profile.
        if let [name] = names.as_slice() {
            sources.insert(id, home.join(name));
        } else {
            for name in names {
                sources.insert(format!("{name}/{id}"), home.join(name));
            }
        }
    }
    // Sideflow is an earlier name of Workbench, from before its first public version.
    for label in ["workbench", "sideflow"] {
        let folder = home.join(format!(".local/share/herdr-{label}/accounts"));
        if folder == accounts || !matches!(paths::directory_exists(&folder), Ok(true)) {
            continue;
        }
        for entry in fs::read_dir(folder)? {
            let entry = entry?;
            let Ok(id) = entry.file_name().into_string() else {
                continue;
            };
            if let Some((index, _, _)) = parse_profile(&id)
                && !existing.contains(std::ffi::OsStr::new(&id))
                && entry.file_type()?.is_dir()
            {
                let config = entry.path().join(super::folder_name(TOOLS[index]));
                sources.insert(format!("{label}/{id}"), config);
            }
        }
    }
    Ok(sources)
}

pub(crate) fn list(home: &Path, root: &Path) -> Result<ExitCode> {
    for id in candidates(home, root)?.keys() {
        println!("{id}");
    }
    Ok(ExitCode::SUCCESS)
}

// The account ID and the tool of a listed source, such as codex-1 or .codex-1/codex-1.
fn account_of(source: &str) -> Result<(&str, &'static str)> {
    let id = source.split_once('/').map_or(source, |(_, id)| id);
    let (index, _, _) = parse_profile(id).context("invalid account ID")?;
    Ok((id, TOOLS[index]))
}

// A partial account cannot become a login target or replace a concurrent signup.
fn staging(folder: &Path) -> Result<TempDir> {
    Ok(tempfile::Builder::new()
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(folder)?)
}

fn publish(staging: &TempDir, home: &Path) -> Result<()> {
    Ok(renameat_with(
        CWD,
        staging.path(),
        CWD,
        home,
        RenameFlags::NOREPLACE,
    )?)
}

pub(crate) fn import(home: &Path, root: &Path, source: &str) -> Result<ExitCode> {
    let from = candidates(home, root)?
        .remove(source)
        .context("unknown or already imported profile")?;
    let (id, tool) = account_of(source)?;
    ensure!(
        paths::directory_exists(&from)?
            && paths::owned(&from.symlink_metadata()?)
            && !root.starts_with(&from),
        "unsafe import directory"
    );

    paths::initialize(root)?;
    let template = Template::choose(root, tool)?;
    let folder = root.join("accounts");
    paths::create(&folder)?;
    let staging = staging(&folder)?;
    let account = Account::at(tool, staging.path().to_owned())?;
    account.create_home(template.as_ref())?;
    let history = match account.tool {
        "claude" => Some(("projects", 1, "")),
        "codex" => Some(("sessions", 3, "rollout-")),
        _ => None,
    };
    if let Some((name, depth, prefix)) = history {
        let src = from.join(name);
        if paths::directory_exists(&src)? {
            copy_history(&src, &account.config.join(name), depth, prefix)?;
        }
    }
    private_file(&account.home.join(PENDING))?;
    publish(&staging, &folder.join(id))?;
    println!("Imported {id}. Sign in with workbench --relogin {id}.");
    Ok(ExitCode::SUCCESS)
}

impl Accounts {
    // Uses an existing folder of the user, such as ~/.claude, where it is.
    pub(crate) fn link(&self, dir: &Path, home: &Path, source: &str) -> Result<ExitCode> {
        let config = candidates(home, &self.root)?
            .remove(source)
            .context("unknown profile, or one that Workbench already has")?;
        ensure!(
            config.parent() == Some(home) && !self.root.starts_with(&config),
            "Workbench can use only a folder in your home. Copy this one with --import"
        );
        let (id, tool) = account_of(source)?;
        let folder = self.root.join("accounts");
        paths::create(&folder)?;
        let staging = staging(&folder)?;
        writeln!(
            private_file(&staging.path().join(LINKED))?,
            "{}",
            config.display()
        )?;
        paths::create(&staging.path().join("tmp"))?;
        Account::at(tool, staging.path().to_owned())?.link(dir)?;
        publish(&staging, &folder.join(id))?;
        println!("{id} uses {}. Nothing in it changed.", config.display());
        if tool == "codex" {
            println!(
                "Its first session adds one link there, plugins/cache/workbench, for the skills."
            );
        }
        Ok(ExitCode::SUCCESS)
    }
}

impl Account {
    // Records the existing folder `config` as this account, and changes nothing in it.
    fn link(&self, dir: &Path) -> Result<()> {
        self.validate()?;
        let shown = self.config.display();
        ensure!(
            cli::on_path(self.tool),
            "install {} and put it on PATH before you use its account",
            self.tool
        );
        let identity = if self.tool == "agy" {
            self.agy_status()?
        } else {
            (self.has_credentials()? && self.login_status(dir)? == ExitCode::SUCCESS)
                .then(String::new)
        };
        let identity = identity
            .with_context(|| format!("{shown} has no login. Sign in with {} first", self.tool))?;
        private_file(&self.home.join(READY))?.write_all(identity.as_bytes())?;
        Ok(())
    }
}

// Only Claude project transcripts and Codex dated rollout files are data.
// Never copy credentials, settings, hooks, plugins or executable permissions.
fn copy_history(src: &Path, dest: &Path, depth: usize, prefix: &str) -> Result<()> {
    let dir = src.symlink_metadata()?;
    ensure!(
        dir.is_dir() && paths::owned(&dir),
        "unsafe history directory"
    );
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.starts_with('.') || name.contains(char::is_control) {
            continue;
        }
        let path = entry.path();
        let kind = entry.file_type()?;
        ensure!(!kind.is_symlink(), "link in history: {}", path.display());
        if depth > 0 {
            if kind.is_dir() {
                copy_history(&path, &dest.join(name), depth - 1, prefix)?;
            }
            continue;
        }
        if !name.starts_with(prefix) || !name.ends_with(".jsonl") || name.starts_with('-') {
            continue;
        }
        ensure!(kind.is_file(), "invalid history file");
        let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
        let mut input = fs::File::from(open(&path, flags, Mode::empty())?);
        let info = input.metadata()?;
        ensure!(
            info.is_file() && info.nlink() == 1 && paths::owned(&info) && info.mode() & 0o111 == 0,
            "unsafe history file: {}",
            path.display()
        );
        paths::create(dest)?;
        let mut output = private_file(&dest.join(name))?;
        io::copy(&mut input, &mut output)?;
        output.set_modified(info.modified()?)?;
    }
    Ok(())
}
