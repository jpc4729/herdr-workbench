//! The command line: each option of `workbench` as a `Mode`.

use crate::accounts::remove::History;
use anyhow::{Context, Result, bail, ensure};
use std::env;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

/// A new session from another one, which stays as it is.
#[derive(Debug)]
pub(super) struct Fork {
    pub(super) id: String,
    pub(super) from: String,
    pub(super) to: String,
    pub(super) summary: bool,
}

/// One of the sessions that a new one starts from, and the folder where it ran.
#[derive(Debug)]
pub(super) struct Source {
    pub(super) id: String,
    pub(super) from: String,
    pub(super) folder: String,
}

#[derive(Debug)]
pub(super) enum Mode {
    // These need no account, so they run before the accounts load.
    Version,
    Root,
    InitRoot,
    Imports,
    Import(String),
    Connect(String, Option<String>),
    Relogin(String),
    Link(String),
    NotReady,
    Removal(String),
    Remove(String, Option<History>),
    Accounts { refresh: bool },
    Helper(String, Vec<String>),
    Pin(String, String),
    Profiles,
    Repos,
    Pins,
    Sessions(Vec<String>),
    RecoveryAccounts,
    Toml(String),
    Start(String),
    Project,
    FolderAccounts(Vec<String>),
    ProjectAccount(String),
    ClearProject(String),
    Session(String, String),
    Fork(Fork),
    Combine(Vec<Source>, String),
    Handoff(String, String),
    Here(Option<String>),
    Browse(String, Option<String>),
}

impl Mode {
    pub(super) fn parse(args: &[String]) -> Result<Self> {
        let fields: Vec<_> = args.iter().map(String::as_str).collect();
        Ok(match fields.as_slice() {
            ["--version"] => Mode::Version,
            ["--root"] => Mode::Root,
            ["--init-root"] => Mode::InitRoot,
            ["--list", "imports"] => Mode::Imports,
            ["--import", source] => Mode::Import((*source).to_owned()),
            ["--connect", tool] => Mode::Connect((*tool).to_owned(), None),
            ["--connect", tool, name] => {
                Mode::Connect((*tool).to_owned(), Some((*name).to_owned()))
            }
            ["--use", id] => Mode::Link((*id).to_owned()),
            ["--relogin", id] => Mode::Relogin((*id).to_owned()),
            ["--remove-account", id] => Mode::Remove((*id).to_owned(), None),
            ["--remove-account", id, "--show"] => Mode::Removal((*id).to_owned()),
            ["--remove-account", id, "--history", answer] => Mode::Remove(
                (*id).to_owned(),
                Some(History::parse(answer).context("--history takes keep or delete")?),
            ),
            ["--list", "not-ready"] => Mode::NotReady,
            ["--list", "accounts"] => Mode::Accounts { refresh: false },
            ["--list", "accounts", "--refresh"] => Mode::Accounts { refresh: true },
            ["--account-helper", id, ..] => Mode::Helper((*id).to_owned(), args[2..].to_vec()),
            ["--pin" | "--unpin", key] => Mode::Pin(args[0][2..].to_owned(), (*key).to_owned()),
            ["--list", "project-accounts"] => Mode::Project,
            // For the picker, which starts sessions in many folders.
            ["--folder-accounts", _, ..] => Mode::FolderAccounts(args[1..].to_vec()),
            ["--project-account", tool, "--clear"] => Mode::ClearProject((*tool).to_owned()),
            ["--project-account", id] => Mode::ProjectAccount((*id).to_owned()),
            ["--list", "profiles"] => Mode::Profiles,
            ["--list", "repos"] => Mode::Repos,
            ["--list", "pins"] => Mode::Pins,
            ["--list", "sessions"] => Mode::Sessions(Vec::new()),
            ["--sessions-batch", _, ..] => {
                ensure!(
                    args[1..]
                        .iter()
                        .all(|p| Path::new(p).is_absolute() && !p.contains(char::is_control)),
                    "sessions needs absolute folder paths without control characters"
                );
                Mode::Sessions(args[1..].to_vec())
            }
            ["--recovery-accounts"] => Mode::RecoveryAccounts,
            ["--toml", path] => Mode::Toml((*path).to_owned()),
            ["--here", "--start", id] => Mode::Start((*id).to_owned()),
            ["--here", "--session", target, "--account", id] => {
                Mode::Session((*target).to_owned(), (*id).to_owned())
            }
            [
                "--here",
                how @ ("--fork" | "--summary"),
                id,
                "--from",
                from,
                "--account",
                to,
            ] => Mode::Fork(Fork {
                id: (*id).to_owned(),
                from: (*from).to_owned(),
                to: (*to).to_owned(),
                summary: *how == "--summary",
            }),
            ["--here", "--fork" | "--summary", ..] => {
                bail!("{} needs a session ID, --from ID and --account ID", args[1])
            }
            ["--here", "--combine", "--account", to, sources @ ..]
                if !sources.is_empty() && sources.len() % 3 == 0 =>
            {
                let sources = sources
                    .as_chunks()
                    .0
                    .iter()
                    .map(|source: &[&str; 3]| {
                        let [id, from, folder] = source.map(str::to_owned);
                        ensure!(
                            Path::new(&folder).is_absolute() && !folder.contains(char::is_control),
                            "--combine needs absolute folder paths without control characters"
                        );
                        Ok(Source { id, from, folder })
                    })
                    .collect::<Result<_>>()?;
                Mode::Combine(sources, (*to).to_owned())
            }
            ["--here", "--combine", ..] => {
                bail!(
                    "--combine needs --account ID, then a session ID, its account and its folder for each session"
                )
            }
            // For workbench-handoff.py, which wrote the file of this key.
            ["--here", "--handoff", key, "--account", id] => {
                Mode::Handoff((*key).to_owned(), (*id).to_owned())
            }
            ["--here", "--session", ..] => bail!("--session needs a target and --account ID"),
            ["--here"] => Mode::Here(None),
            ["--here", "--account", id] | ["--account", id, "--here"] => {
                Mode::Here(Some((*id).to_owned()))
            }
            [] => Mode::Browse(String::new(), None),
            ["--account", id] => Mode::Browse(String::new(), Some((*id).to_owned())),
            [term] if !term.starts_with('-') => Mode::Browse((*term).to_owned(), None),
            [term, "--account", id] | ["--account", id, term] if !term.starts_with('-') => {
                Mode::Browse((*term).to_owned(), Some((*id).to_owned()))
            }
            _ => bail!("cannot use {}. See workbench --help", args.join(" ")),
        })
    }
}

fn executable(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|m| m.is_file() && m.mode() & 0o111 != 0)
}

pub(super) fn on_path(program: &str) -> bool {
    env::var_os("PATH")
        .is_some_and(|path| env::split_paths(&path).any(|dir| executable(&dir.join(program))))
}
