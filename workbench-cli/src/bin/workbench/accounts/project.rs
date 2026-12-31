//! The accounts of a project: the one that Workbench puts first for each tool in a repository.
//!
//! They are defaults, so the user can start any other account. An ID can later belong to another
//! login, so each record also has the login that it was made for. In all cases where Workbench
//! cannot tell which account is right, it asks before a session starts.

use super::{Account, Accounts, TOOLS, parse_profile};
use crate::paths;
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{FlockOperation, flock};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{self, BufRead, ErrorKind, IsTerminal, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::time::{Duration, Instant};
use std::{env, fs, thread};

const FILE: &str = "project-accounts.json";
// How many Git processes run at a time.
const GITS: usize = 8;
const LOCK_WAIT: Duration = Duration::from_secs(2);
// --list project-accounts ends with this if it cannot read the setting. An older
// Workbench does not know the option and ends with 1.
const UNREADABLE: u8 = 3;

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Record {
    id: String,
    login: String,
}

// By tool.
type Records = BTreeMap<String, Record>;

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Store {
    // By the shared Git folder of the project, or its own folder without Git.
    projects: BTreeMap<String, Records>,
}

// One account of a project. `problem` tells why it cannot start, if it cannot.
struct Chosen {
    id: String,
    problem: Option<String>,
}

fn utf8(path: &Path) -> Result<String> {
    path.to_str()
        .filter(|path| !path.contains(char::is_control))
        .map(str::to_owned)
        .context("the path of the project is not plain text")
}

// None outside Git. The worktrees of a repository share this folder.
fn git_folder(folder: &Path) -> Result<Option<String>> {
    let mut git = Command::new("git");
    // Inside a Git hook, these lead to the repository of the hook.
    for (key, _) in env::vars_os() {
        if key.as_encoded_bytes().starts_with(b"GIT_") {
            git.env_remove(key);
        }
    }
    let output = git
        .arg("-C")
        .arg(folder)
        .args(["rev-parse", "--path-format=absolute", "--git-common-dir"])
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .output()
        .context("cannot run git")?;
    if output.status.success() {
        let text = String::from_utf8(output.stdout).context("the path of the project")?;
        return Ok(Some(utf8(Path::new(text.trim_end_matches('\n')))?));
    }
    let text = String::from_utf8_lossy(&output.stderr);
    // A worktree without its repository has another text after "repository".
    if text.starts_with("fatal: not a git repository (or any") {
        return Ok(None);
    }
    bail!(
        "Git cannot read {}: {}",
        folder.display(),
        text.lines().next().unwrap_or("no reason").trim()
    )
}

fn key(folder: &Path) -> Result<String> {
    match git_folder(folder)? {
        Some(key) => Ok(key),
        None => utf8(folder),
    }
}

impl Account {
    // Who pays for this account: IDs that the tool keeps beside its credentials. One email can
    // have a personal and a team bill. This never keeps a token.
    fn who(&self) -> Result<String> {
        let read =
            |path: PathBuf| -> Option<Value> { serde_json::from_slice(&fs::read(path).ok()?).ok() };
        let known = match self.tool {
            "claude" => read(self.claude_state()).and_then(|state| {
                let login = &state["oauthAccount"];
                let user = login["accountUuid"].as_str().filter(|id| !id.is_empty())?;
                let bill = login["organizationUuid"].as_str().unwrap_or_default();
                Some(format!("{user} {bill}"))
            }),
            "codex" => read(self.config.join("auth.json")).and_then(|auth| {
                let id = auth["tokens"]["account_id"].as_str()?;
                Some(id.to_owned()).filter(|id| !id.is_empty())
            }),
            "grok" => read(self.config.join("auth.json")).and_then(|auth| {
                let mut logins: Vec<_> = auth
                    .as_object()?
                    .values()
                    .filter_map(|login| {
                        let user = login["user_id"].as_str().filter(|id| !id.is_empty())?;
                        Some(format!(
                            "{user} {}",
                            login["team_id"].as_str().unwrap_or_default()
                        ))
                    })
                    .collect();
                logins.sort();
                Some(logins.join(" ")).filter(|logins| !logins.is_empty())
            }),
            // A start checks this email against the login itself.
            _ => fs::read_to_string(self.home.join(super::READY)).ok(),
        };
        known.context("its tool does not tell who is signed in")
    }
}

impl Accounts {
    // An empty store without the file.
    fn projects_store(&self) -> Result<Store> {
        let path = self.root.join(FILE);
        if paths::private_record(&path)?.is_none() {
            return Ok(Store::default());
        }
        let store: Store = serde_json::from_slice(&fs::read(&path)?)
            .ok()
            .with_context(|| format!("{} is not valid", path.display()))?;
        for (tool, record) in store.projects.values().flatten() {
            ensure!(
                parse_profile(&record.id).is_some_and(|(index, ..)| TOOLS[index] == tool),
                "{} is not valid",
                path.display()
            );
        }
        Ok(store)
    }

    // <projects>/<owner>/<repo> is the folder above the checkouts of a repository, or a checkout itself.
    fn checkouts(&self, folder: &Path) -> Result<Option<Vec<PathBuf>>> {
        let above = folder.parent().and_then(Path::parent);
        if above.is_none()
            || above != self.projects.canonicalize().ok().as_deref()
            || folder.join(".git").exists()
        {
            return Ok(None);
        }
        let mut found = Vec::new();
        for entry in fs::read_dir(folder)? {
            let path = entry?.path();
            if path.is_dir() && path.join(".git").exists() {
                found.push(path);
            }
        }
        Ok(Some(found).filter(|found| !found.is_empty()))
    }

    fn records(&self, folder: &Path) -> Result<Records> {
        self.records_by(folder, &key)
    }

    fn records_by(&self, folder: &Path, key: &dyn Fn(&Path) -> Result<String>) -> Result<Records> {
        let mut store = self.projects_store()?;
        // Most users have no such account. Then a problem of Git does not count.
        if store.projects.is_empty() {
            return Ok(Records::new());
        }
        let folder = folder.canonicalize()?;
        let Some(checkouts) = self.checkouts(&folder)? else {
            return Ok(store.projects.remove(&key(&folder)?).unwrap_or_default());
        };
        let mut all = checkouts.iter().map(|path| -> Result<Records> {
            Ok(store.projects.get(&key(path)?).cloned().unwrap_or_default())
        });
        let first = all.next().transpose()?.unwrap_or_default();
        for other in all {
            ensure!(
                first == other?,
                "the checkouts in {} are separate clones with different accounts",
                folder.display()
            );
        }
        Ok(first)
    }

    // The accounts of the project of this folder, by tool.
    fn project(&self, folder: &Path) -> Result<Vec<Chosen>> {
        let records = self
            .records(folder)
            .context("cannot read the account of this project")?;
        Ok(records
            .into_values()
            .map(|record| Chosen {
                problem: self.problem(&record),
                id: record.id,
            })
            .collect())
    }

    // Why this account cannot start, if it cannot.
    fn problem(&self, record: &Record) -> Option<String> {
        match self.get(&record.id).and_then(|account| account.who()) {
            Ok(who) if who == record.login => None,
            Ok(_) => Some("another person or team is signed in to it".to_owned()),
            Err(err) => Some(format!("{err:#}")),
        }
    }

    // Those that can start. An account that cannot, or a setting that Workbench cannot read,
    // brings the question of confirm_for_project.
    pub(crate) fn ready_for_project(&self, folder: &Path) -> Vec<String> {
        let chosen = self.project(folder).unwrap_or_default();
        let ready = chosen.into_iter().filter(|c| c.problem.is_none());
        ready.map(|c| c.id).collect()
    }

    // One line for each of these folders whose project has accounts that can start: the folder,
    // then the accounts.
    pub(crate) fn list_folders(&self, folders: &[String]) -> Result<ExitCode> {
        if self.projects_store()?.projects.is_empty() {
            return Ok(ExitCode::SUCCESS);
        }
        let paths: Vec<_> = folders
            .iter()
            .filter_map(|folder| Some((folder, Path::new(folder).canonicalize().ok()?)))
            .collect();
        // A tree can have a hundred checkouts, so run some Git processes at a time.
        let keys: BTreeMap<_, _> = thread::scope(|scope| {
            let workers: Vec<_> = paths
                .chunks(paths.len().div_ceil(GITS).max(1))
                .map(|part| {
                    scope.spawn(move || {
                        let keys = part.iter().map(|(_, path)| (path, key(path).ok()));
                        keys.collect::<Vec<_>>()
                    })
                })
                .collect();
            let keys = workers.into_iter().filter_map(|worker| worker.join().ok());
            keys.flatten().collect()
        });
        let known = |path: &Path| match keys.get(&path.to_path_buf()) {
            Some(Some(key)) => Ok(key.clone()),
            _ => key(path),
        };
        for (folder, path) in &paths {
            let Ok(records) = self.records_by(path, &known) else {
                continue;
            };
            let ready = records.into_values().filter(|r| self.problem(r).is_none());
            let line: Vec<_> = ready.map(|record| record.id).collect();
            if !line.is_empty() {
                println!("{folder}\t{}", line.join("\t"));
            }
        }
        Ok(ExitCode::SUCCESS)
    }

    pub(crate) fn list_project(&self) -> Result<ExitCode> {
        match self.project(&env::current_dir()?) {
            Ok(chosen) => {
                for Chosen { id, problem } in chosen {
                    let tool = id.split('-').next().unwrap_or_default();
                    let state = problem.unwrap_or_else(|| "ready".to_owned());
                    println!("{tool}\t{id}\t{}", state.replace(char::is_control, " "));
                }
                Ok(ExitCode::SUCCESS)
            }
            Err(err) => {
                crate::report(&err);
                Ok(ExitCode::from(UNREADABLE))
            }
        }
    }

    pub(crate) fn choose_for_project(&self, id: &str) -> Result<ExitCode> {
        let account = self.get(id)?;
        let login = account.who().with_context(|| format!("cannot use {id}"))?;
        let record = Record {
            id: id.to_owned(),
            login,
        };
        self.change_project(account.tool, Some(record))
    }

    pub(crate) fn clear_project(&self, tool: &str) -> Result<ExitCode> {
        ensure!(
            TOOLS.contains(&tool),
            "--project-account takes claude, codex, agy or grok with --clear"
        );
        self.change_project(tool, None)
    }

    fn change_project(&self, tool: &str, record: Option<Record>) -> Result<ExitCode> {
        let folder = env::current_dir()?.canonicalize()?;
        let mut keys = match self.checkouts(&folder)? {
            Some(checkouts) => checkouts
                .iter()
                .map(|path| key(path))
                .collect::<Result<Vec<_>>>()?,
            None => vec![key(&folder)?],
        };
        keys.sort();
        keys.dedup();
        let _lock = self.lock_projects()?;
        let mut store = self.projects_store()?;
        for key in keys {
            let records = store.projects.entry(key).or_default();
            match &record {
                Some(record) => records.insert(tool.to_owned(), record.clone()),
                None => records.remove(tool),
            };
        }
        store.projects.retain(|_, records| !records.is_empty());
        // The new file has mode 0600.
        let mut file = tempfile::Builder::new()
            .prefix(".project-accounts.")
            .tempfile_in(&self.root)?;
        serde_json::to_writer_pretty(&mut file, &store)?;
        file.write_all(b"\n")?;
        file.persist(self.root.join(FILE))
            .context("cannot save the account of this project")?;
        Ok(ExitCode::SUCCESS)
    }

    // The file is replaced on each write, so the lock is on another one.
    fn lock_projects(&self) -> Result<fs::File> {
        let path = self.root.join(format!("{FILE}.lock"));
        paths::private_record(&path)?;
        let file = fs::OpenOptions::new()
            .append(true)
            .create(true)
            .mode(0o600)
            .open(path)?;
        let deadline = Instant::now() + LOCK_WAIT;
        loop {
            match flock(&file, FlockOperation::NonBlockingLockExclusive) {
                Ok(()) => return Ok(file),
                Err(rustix::io::Errno::WOULDBLOCK) if Instant::now() < deadline => {
                    thread::sleep(Duration::from_millis(10));
                }
                Err(err) => {
                    return Err(err).context("another program changes the project accounts");
                }
            }
        }
    }

    // Asks before `id` starts in place of an account of the project that cannot start now, or
    // that Workbench cannot read. The picker always has its cursor on some account, so without
    // this question one Enter could use the wrong one.
    pub(crate) fn confirm_for_project(&self, folder: &Path, id: &str) -> Result<()> {
        let why = match self.project(folder) {
            Err(err) => format!("Workbench {err:#}."),
            Ok(chosen) => {
                if chosen.iter().any(|c| c.id == id && c.problem.is_none()) {
                    return Ok(());
                }
                let problems: Vec<_> = chosen
                    .iter()
                    .filter_map(|c| {
                        let problem = c.problem.as_ref()?;
                        Some(format!(
                            "{} is the account of this project, but it cannot start: {problem}.",
                            c.id
                        ))
                    })
                    .collect();
                if problems.is_empty() {
                    return Ok(());
                }
                problems.join("\n")
            }
        };
        eprint!("{why}\nStart {id} in {}? [y/N] ", folder.display());
        io::stderr().flush()?;
        let mut answer = String::new();
        if io::stdin().is_terminal() {
            io::stdin().lock().read_line(&mut answer).or_else(|err| {
                if err.kind() == ErrorKind::Interrupted {
                    Ok(0)
                } else {
                    Err(err)
                }
            })?;
        } else {
            eprintln!();
        }
        ensure!(
            matches!(answer.trim(), "y" | "Y" | "yes"),
            "no session started"
        );
        Ok(())
    }
}
