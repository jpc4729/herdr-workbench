//! The Workbench install that this program belongs to, and its accounts, as the launcher lists them.

use anyhow::{Context, Result, ensure};
use std::collections::HashSet;
use std::env;
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Command;

pub(super) struct Install {
    pub(super) root: PathBuf,
    pub(super) accounts: Vec<Account>,
    // The accounts that a removal has marked. Their history can still be there.
    pub(super) removed: HashSet<String>,
}

pub(super) struct Account {
    pub(super) profile: String,
    pub(super) tool: &'static str,
    // The folder that has `config`, and the HOME of the sessions.
    pub(super) home: PathBuf,
    pub(super) user_home: PathBuf,
    pub(super) config: PathBuf,
}

pub(super) fn profile_tool(profile: &str) -> Option<&'static str> {
    let (name, id) = profile.split_once('-')?;
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
    {
        return None;
    }
    ["claude", "codex", "agy", "grok"]
        .into_iter()
        .find(|tool| *tool == name)
}

// In an Antigravity session, HOME can be its private folder in the root. The
// launcher needs only its explicit root and PATH then.
fn user_home(root: &Path) -> PathBuf {
    env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|home| home.is_absolute() && !home.starts_with(root))
        .unwrap_or_else(|| "/".into())
}

fn launcher(root: &Path) -> Command {
    let mut cmd = Command::new(root.join("bin/workbench"));
    cmd.env_clear()
        .env("HOME", user_home(root))
        .env("WORKBENCH_ROOT", root)
        .env("PATH", env::var_os("PATH").unwrap_or_default());
    cmd
}

fn removed(root: &Path) -> HashSet<String> {
    root.join("accounts")
        .read_dir()
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| {
            // The names are from accounts.rs of the launcher.
            [".removing", ".removed"]
                .iter()
                .any(|name| entry.path().join(name).symlink_metadata().is_ok())
        })
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect()
}

impl Install {
    pub(super) fn load() -> Result<Self> {
        let exe = env::current_exe()?;
        let bin = exe.parent().context("bin")?;
        let root = if bin.ends_with("bin") {
            bin.parent().context("root")?.to_owned()
        } else {
            // A checkout has no installation to infer from the executable.
            PathBuf::from(env::var_os("WORKBENCH_ROOT").context("root")?)
        };
        ensure!(root.is_absolute() && root.canonicalize()? == root);
        let info = root.symlink_metadata()?;
        let uid = rustix::process::geteuid().as_raw();
        ensure!(info.is_dir() && info.uid() == uid && info.mode() & 0o7777 == 0o700);
        let bin = root.join("bin");
        ensure!(bin.symlink_metadata()?.is_dir());
        let info = bin.join("workbench").symlink_metadata()?;
        ensure!(info.is_file() && info.uid() == uid && info.mode() & 0o022 == 0);
        // The launcher verifies the installation, account homes, login markers,
        // credential storage and pending sign-ins without starting a provider.
        // A removal can start or go back while the launcher runs, so look before
        // and after it. An account that is missing for another reason is gone.
        let before = removed(&root);
        let output = launcher(&root).arg("--recovery-accounts").output()?;
        ensure!(output.status.success());
        let mut install = Self::from_ids(&root, std::str::from_utf8(&output.stdout)?)?;
        install.removed.extend(before);
        Ok(install)
    }

    fn from_ids(root: &Path, ids: &str) -> Result<Self> {
        let mut accounts = Vec::new();
        for line in ids.lines().filter(|s| !s.is_empty()) {
            let (profile, config) = line.split_once('\t').context("account")?;
            let config = PathBuf::from(config);
            let tool = profile_tool(profile).context("account")?;
            ensure!(config.is_absolute() && config.canonicalize()? == config);
            let home = config.parent().context("account")?.to_owned();
            let user_home = if tool != "agy" && home.starts_with(root) {
                user_home(root)
            } else {
                home.clone()
            };
            accounts.push(Account {
                profile: profile.to_owned(),
                tool,
                home,
                user_home,
                config,
            });
        }
        Ok(Self {
            root: root.to_owned(),
            accounts,
            removed: removed(root),
        })
    }

    pub(super) fn account(&self, profile: &str) -> Result<&Account> {
        self.accounts
            .iter()
            .find(|a| a.profile == profile)
            .context("account")
    }

    pub(super) fn export(&self, profile: &str, id: &str) -> Command {
        let mut cmd = launcher(&self.root);
        cmd.args(["--account-helper", profile, "export", id]);
        cmd
    }

    pub(super) fn temporary_file(&self) -> Result<fs::File> {
        Ok(tempfile::tempfile_in(
            self.root.join("cache/workbench-search"),
        )?)
    }
}
