//! The accounts in <root>/accounts: which there are, their checks and their environment.

pub(super) mod handoffs;
pub(super) mod imports;
mod login;
mod project;
pub(super) mod remove;
mod session;
mod template;

use crate::{cli::Mode, paths};
use anyhow::{Context, Result, bail, ensure};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::{env, fs};
use template::Template;

const TOOLS: [&str; 4] = ["claude", "codex", "agy", "grok"];

// Private files in the folder of an account that tell its state:
// A sign-in has started and is not finished. Empty.
const PENDING: &str = ".pending";
// The account is signed in. Empty, or the email of an Antigravity account.
const READY: &str = ".ready";
// Workbench uses a tool folder of the user in place, such as ~/.claude. Has its path.
const LINKED: &str = ".linked";
// A removal has started and is not finished. Has the answer about the history, then the email.
const REMOVING: &str = ".removing";
// The account is logged out and keeps its history. The email is on its second line.
const REMOVED: &str = ".removed";

pub(super) struct Accounts {
    pub(super) root: PathBuf,
    pub(super) bin: PathBuf,
    pub(super) projects: PathBuf,
    pub(super) ids: String,
    // The tool folder of each account in `ids`, in the same order.
    pub(super) configs: String,
    checking_start: bool,
}

// `home` has what Workbench keeps for an account. The tool's own folder is in
// it, or it is an existing folder of the user that stays where it is.
pub(super) struct Account {
    pub(super) tool: &'static str,
    home: PathBuf,
    config: PathBuf,
    linked: bool,
}

fn folder_name(tool: &str) -> String {
    format!(".{}", if tool == "agy" { "gemini" } else { tool })
}

fn valid_name(tool: &str, name: &str) -> bool {
    matches!(tool, "claude" | "codex")
        && name != "default"
        && name.len() <= 32
        && name.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
}

// The default and numbered profiles keep their original order, then names.
fn parse_profile(id: &str) -> Option<(usize, u64, &str)> {
    let (tool, suffix) = id.split_once('-')?;
    let index = TOOLS.iter().position(|name| *name == tool)?;
    let number = if suffix == "default" {
        0
    } else if !suffix.starts_with(['0', '+'])
        && let Ok(n) = suffix.parse::<u32>()
    {
        u64::from(n)
    } else if valid_name(tool, suffix) {
        u64::MAX
    } else {
        return None;
    };
    Some((index, number, suffix))
}

// Only inspect accounts participating in the requested session operation.
// A Claude transfer also needs its source, identified by the transcript path.
fn requested(mode: &Mode, id: &str, entry: &fs::DirEntry) -> bool {
    match mode {
        Mode::Session(target, chosen) => {
            id == chosen
                || chosen.starts_with("claude-")
                    && id.starts_with("claude-")
                    && Account::at("claude", entry.path()).is_ok_and(|account| {
                        Path::new(target).starts_with(account.config.join("projects"))
                    })
        }
        Mode::Fork(fork) => id == fork.from || id == fork.to,
        Mode::Combine(sources, to) => id == to || sources.iter().any(|source| source.from == id),
        _ => true,
    }
}

impl Accounts {
    pub(super) fn load(root: PathBuf, mode: &Mode) -> Result<Self> {
        let checking_start =
            matches!(mode, Mode::Helper(_, args) if session::helper::checks_start(args));
        if !checking_start {
            paths::initialize(&root)?;
        }
        paths::directory_exists(&root.join("herdr-app"))?;
        let folder = root.join("accounts");
        let accounts = Self {
            checking_start,
            projects: paths::projects(&root)?,
            root,
            bin: env::current_exe()?,
            ids: String::new(),
            configs: String::new(),
        };
        accounts.prepare_tmp(&accounts.root)?;
        if !paths::directory_exists(&folder)? {
            return Ok(accounts);
        }
        paths::private_dir(&folder)?;
        // Repository commands need only the root. Single-account commands
        // check their own home without opening unrelated accounts.
        if matches!(
            mode,
            Mode::Repos
                | Mode::Pins
                | Mode::Pin(..)
                | Mode::Helper(..)
                | Mode::Connect(..)
                | Mode::Relogin(_)
                | Mode::Link(_)
                | Mode::NotReady
                | Mode::Removal(_)
                | Mode::Remove(..)
                | Mode::Start(_)
                | Mode::Project
                | Mode::FolderAccounts(_)
                | Mode::ProjectAccount(_)
                | Mode::ClearProject(_)
                | Mode::Handoff(..)
        ) {
            return Ok(accounts);
        }
        let mut found = Vec::new();
        for entry in fs::read_dir(folder)? {
            let entry = entry?;
            let Ok(id) = entry.file_name().into_string() else {
                continue;
            };
            if !requested(mode, &id, &entry) {
                continue;
            }
            let account = if matches!(mode, Mode::Accounts { .. }) {
                accounts.registered(&id)
            } else {
                accounts.get(&id)
            };
            if let Ok(account) = account {
                found.push((id, account.config.display().to_string()));
            }
        }
        found.sort_by(|(a, _), (b, _)| parse_profile(a).cmp(&parse_profile(b)));
        let (ids, configs): (Vec<_>, Vec<_>) = found.into_iter().unzip();
        Ok(Self {
            ids: ids.join("\n"),
            configs: configs.join("\n"),
            ..accounts
        })
    }

    fn prepare_tmp(&self, home: &Path) -> Result<()> {
        let tmp = home.join("tmp");
        if self.checking_start {
            paths::check_private_output(&tmp)
        } else {
            paths::create(&tmp)
        }
    }

    fn validated(&self, id: &str) -> Result<Account> {
        let (index, number, suffix) = parse_profile(id).context("invalid account ID")?;
        let tool = TOOLS[index];
        if matches!(self.root.join("accounts").join(id).symlink_metadata(), Err(err) if err.kind() == ErrorKind::NotFound)
        {
            // Only the names that the user chose come after all numbers.
            let name = if number == u64::MAX {
                format!(" {suffix}")
            } else {
                String::new()
            };
            bail!("there is no account {id}. Connect one with workbench --connect {tool}{name}");
        }
        paths::private_dir(&self.root.join("accounts"))?;
        let account = Account::at(tool, self.root.join("accounts").join(id))
            .with_context(|| format!("unsafe or missing account {id}"))?;
        account
            .validate()
            .with_context(|| format!("unsafe or missing account {id}"))?;
        ensure!(
            account.home.canonicalize()?.file_name() == Some(id.as_ref()),
            "account name does not match {id}"
        );
        self.prepare_tmp(&account.home)?;
        Ok(account)
    }

    pub(super) fn get(&self, id: &str) -> Result<Account> {
        let account = self.registered(id)?;
        ensure!(
            !account.home.join(PENDING).try_exists()? && account.has_credentials()?,
            "sign in with workbench --relogin {id}"
        );
        Ok(account)
    }

    // The Accounts dialog must still offer sign-in after a failed renewal.
    fn registered(&self, id: &str) -> Result<Account> {
        let account = self.validated(id)?;
        account.check_not_removed(id)?;
        let marker = account.home.join(READY);
        let ready = paths::private_record(&marker)?.with_context(|| {
            format!("the sign-in of {id} did not finish. Go on with workbench --relogin {id}")
        })?;
        ensure!(
            if account.tool == "agy" {
                ready.len() <= login::AGY_STATUS_LIMIT
                    && login::agy_email(&fs::read_to_string(marker)?)
            } else {
                ready.len() == 0
            },
            "invalid login marker for {id}"
        );
        Ok(account)
    }
}

pub(super) fn session_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_hexdigit(),
        })
}

fn private_file(path: &Path) -> io::Result<fs::File> {
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
}

fn remove_marker(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(err) if err.kind() != ErrorKind::NotFound => Err(err),
        _ => Ok(()),
    }
}

impl Account {
    fn root(&self) -> &Path {
        self.home.ancestors().nth(2).unwrap_or(&self.home)
    }

    fn at(tool: &'static str, home: PathBuf) -> Result<Self> {
        let record = home.join(LINKED);
        let linked = paths::private_record(&record)?.is_some();
        let config = if linked {
            PathBuf::from(fs::read_to_string(record)?.trim_end_matches('\n'))
        } else {
            home.join(folder_name(tool))
        };
        ensure!(
            config.is_absolute()
                && config
                    .to_str()
                    .is_some_and(|s| !s.contains(char::is_control)),
            "invalid tool folder"
        );
        Ok(Self {
            tool,
            home,
            config,
            linked,
        })
    }

    // Claude Code keeps the state of its default folder beside it, and names the
    // Keychain item of the login for the value of CLAUDE_CONFIG_DIR.
    fn tool_default(&self) -> bool {
        self.linked && self.config.ends_with(folder_name(self.tool))
    }

    fn claude_state(&self) -> PathBuf {
        if self.tool_default() {
            self.config.with_file_name(".claude.json")
        } else {
            self.config.join(".claude.json")
        }
    }

    // The transcripts of the current folder, whose name has only letters and digits.
    fn project_here(&self) -> Result<PathBuf> {
        let name = env::current_dir()?
            .to_string_lossy()
            .replace(|c: char| !c.is_ascii_alphanumeric(), "-");
        Ok(self.config.join("projects").join(name))
    }

    // The transcript of a Claude session. A worktree move can leave an older copy.
    // Claude Code resumes the one of the current folder.
    pub(super) fn transcript(&self, id: &str) -> Result<PathBuf> {
        let here = self.project_here()?;
        let mut found = Vec::new();
        let projects = match fs::read_dir(self.config.join("projects")) {
            // An account with no session yet has no such folder.
            Err(err) if err.kind() == ErrorKind::NotFound => None,
            projects => Some(projects.context("cannot read the saved sessions")?),
        };
        for project in projects.into_iter().flatten().flatten() {
            let path = project.path().join(format!("{id}.jsonl"));
            if project.file_type()?.is_dir()
                && let Ok(info) = path.symlink_metadata()
                && info.is_file()
            {
                found.push((project.path() == here, info.modified()?, path));
            }
        }
        let (_, _, path) = found
            .into_iter()
            .max()
            .context("this session has no saved transcript yet")?;
        Ok(path)
    }

    // If this account has a copy that a resume here takes in place of this transcript: a
    // longer one, which the transfer keeps, or one of the current folder.
    pub(super) fn has_other(&self, owner: &Account, transcript: &Path) -> Result<bool> {
        let copy = self.config.join(transcript.strip_prefix(&owner.config)?);
        let size = transcript.symlink_metadata()?.len();
        let file = transcript.file_name().context("missing transcript name")?;
        let here = self.project_here()?.join(file);
        Ok((here != copy && here.symlink_metadata().is_ok())
            || copy.symlink_metadata().is_ok_and(|info| info.len() > size))
    }

    fn create_home(&self, template: Option<&Template>) -> Result<()> {
        paths::private_dir(&self.home)?;
        paths::create(&self.home.join("tmp"))?;
        paths::create(&self.config)?;
        if let Some(template) = template {
            template.copy_to(&self.config)?;
        } else if self.tool == "codex" {
            private_file(&self.config.join("config.toml"))?
                .write_all(b"cli_auth_credentials_store = \"file\"\n")?;
        }
        if self.tool == "claude" {
            self.add_status_line()?;
        }
        Ok(())
    }

    // Claude Code has no status line of its own. The settings of the user stay as they are.
    fn add_status_line(&self) -> Result<()> {
        let settings = self.config.join("settings.json");
        let program = self.root().join("bin/workbench-statusline");
        // Only a build that is not installed has no such program.
        if settings.try_exists()? || !program.is_file() {
            return Ok(());
        }
        let program = program
            .to_str()
            .context("the Workbench root is not UTF-8")?;
        // A shell runs the command, and the default root on macOS has a space.
        let settings_text = serde_json::to_string_pretty(&serde_json::json!({
            "statusLine": {
                "type": "command",
                "command": format!("'{}'", program.replace('\'', r"'\''")),
                "refreshInterval": 60,
            }
        }))?;
        writeln!(private_file(&settings)?, "{settings_text}")?;
        Ok(())
    }

    fn has_credentials(&self) -> io::Result<bool> {
        if matches!(self.tool, "codex" | "grok") {
            return self.config.join("auth.json").try_exists();
        }
        Ok(true)
    }

    fn validate(&self) -> Result<()> {
        if self.linked {
            // The user owns the content of this folder, so only its place counts.
            paths::private_dir(&self.home)?;
            let info = self.config.symlink_metadata()?;
            ensure!(
                info.is_dir() && paths::owned(&info) && info.mode() & 0o022 == 0,
                "{} must be your own directory, and only you can write in it",
                self.config.display()
            );
            return Ok(());
        }
        for dir in [&self.home, &self.config] {
            paths::private_dir(dir)?;
            for entry in fs::read_dir(dir)? {
                let file = entry?.metadata()?;
                ensure!(
                    !file.is_symlink() && (!file.is_file() || file.nlink() == 1),
                    "unsafe link in {}",
                    dir.display()
                );
            }
        }
        for path in [
            ".local/share",
            ".local/state",
            ".cache/workbench-limits",
            ".cache/workbench",
        ] {
            ensure!(
                !self.home.join(path).is_symlink(),
                "unsafe account directory"
            );
        }
        if matches!(self.tool, "codex" | "grok") {
            paths::private_record(&self.config.join("auth.json"))?;
        }
        if self.tool == "codex" {
            let path = self.config.join("config.toml");
            ensure!(path.is_file(), "missing Codex config");
            // Keep parser diagnostics (which can include secrets) out of errors.
            let config = fs::read_to_string(path)?
                .parse::<toml::Table>()
                .ok()
                .context("invalid Codex config")?;
            ensure!(
                config
                    .get("cli_auth_credentials_store")
                    .and_then(toml::Value::as_str)
                    == Some("file"),
                "Codex must use file storage for credentials"
            );
        }
        Ok(())
    }
}
