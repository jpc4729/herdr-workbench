//! `workbench`: pick a repository or a session, and start its tool with one of the accounts.

mod accounts;
mod cli;
mod launch;
mod paths;
mod picker;

use accounts::Accounts;
use anyhow::{Context, Result};
use cli::Mode;
use std::env;
use std::ffi::OsStr;
use std::io::{self, IsTerminal};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

struct Workbench {
    dir: PathBuf,
    accounts: Accounts,
}

fn child(program: impl AsRef<OsStr>) -> Command {
    let mut cmd = Command::new(program);
    cmd.env_remove("WORKBENCH_BIN")
        .env_remove("WORKBENCH_CD_FILE")
        .env_remove("WORKBENCH_ROOT")
        .env_remove("WORKBENCH_ACCOUNTS")
        .env_remove("WORKBENCH_CONFIGS")
        .env_remove("WORKBENCH_PROJECTS")
        .env_remove("WORKBENCH_RENDERER")
        .env_remove("WORKBENCH_TMP");
    cmd
}

// Only the picker and its helpers need the installation and display settings.
impl Workbench {
    fn command(&self, program: impl AsRef<OsStr>) -> Command {
        let mut cmd = child(program);
        paths::temp(&mut cmd, &self.accounts.root);
        cmd.env("WORKBENCH_ROOT", &self.accounts.root)
            .env("WORKBENCH_PROJECTS", &self.accounts.projects)
            .env("HERDR_APP_HOME", self.accounts.root.join("herdr-app"))
            .env("WORKBENCH_BIN", &self.accounts.bin)
            .env("WORKBENCH_ACCOUNTS", &self.accounts.ids)
            .env("WORKBENCH_CONFIGS", &self.accounts.configs)
            .env_remove("WORKBENCH_PROJECT_ACCOUNTS")
            .env_remove("WORKBENCH_LOGO_RGB");
        picker::logos::configure(&mut cmd);
        if env_set("WORKBENCH_CD_FILE") {
            cmd.env("WORKBENCH_SHELL", "1");
        } else {
            cmd.env_remove("WORKBENCH_SHELL");
        }
        cmd
    }
}

fn env_set(name: &str) -> bool {
    env::var_os(name).is_some_and(|v| !v.is_empty())
}

fn exec(cmd: &mut Command) -> Result<ExitCode> {
    Err(cmd.exec()).with_context(|| format!("cannot run {}", cmd.get_program().to_string_lossy()))
}

impl Workbench {
    fn data(&self, action: &str) -> Command {
        let mut cmd = self.command("zsh");
        cmd.arg("-f")
            .arg(self.dir.join("workbench-data.zsh"))
            .arg(action);
        if matches!(action, "profiles" | "prepare") {
            cmd.env("WORKBENCH_PROJECT_ACCOUNTS", self.project_accounts());
        }
        cmd
    }

    fn project_accounts(&self) -> String {
        env::current_dir()
            .map(|folder| self.accounts.ready_for_project(&folder).join("\n"))
            .unwrap_or_default()
    }

    fn run(&self, mode: Mode) -> Result<ExitCode> {
        match mode {
            Mode::Version | Mode::Root | Mode::InitRoot | Mode::Imports | Mode::Import(_) => {
                unreachable!("run() answers these before the accounts load")
            }
            Mode::Connect(tool, name) => self.accounts.connect(&self.dir, &tool, name.as_deref()),
            Mode::Link(id) => {
                let home = env::var_os("HOME").context("HOME is unset")?;
                self.accounts.link(&self.dir, Path::new(&home), &id)
            }
            Mode::Relogin(id) => self.accounts.relogin(&self.dir, &id),
            Mode::NotReady => self.accounts.list_not_ready(&self.dir),
            Mode::Removal(id) => self.accounts.show_removal(&self.dir, &id),
            Mode::Remove(id, history) => self.accounts.remove(&self.dir, &id, history),
            Mode::Accounts { refresh } => {
                let mut cmd = self.data("accounts");
                if refresh {
                    cmd.arg("--refresh");
                }
                exec(&mut cmd)
            }
            Mode::Helper(id, args) => self.accounts.get(&id)?.helper(&self.dir, &args),
            Mode::Pin(action, key) => exec(self.data(&action).arg(key)),
            Mode::Project => self.accounts.list_project(),
            Mode::FolderAccounts(folders) => self.accounts.list_folders(&folders),
            Mode::ProjectAccount(id) => self.accounts.choose_for_project(&id),
            Mode::ClearProject(tool) => self.accounts.clear_project(&tool),
            Mode::Profiles => exec(&mut self.data("profiles")),
            Mode::Repos => exec(&mut self.data("repos")),
            Mode::Pins => exec(&mut self.data("pins")),
            Mode::Sessions(folders) => exec(self.data("sessions").args(folders)),
            // The Python of macOS cannot read TOML, and Sources needs it.
            Mode::Toml(path) => {
                let table: toml::Table = std::fs::read_to_string(path)?.parse()?;
                println!("{}", serde_json::to_string(&table)?);
                Ok(ExitCode::SUCCESS)
            }
            Mode::RecoveryAccounts => {
                // Recovery must see the same safe, ready homes as the picker
                // without reading usage data or running a provider.
                paths::state(&self.accounts.root, "recovery")?;
                let accounts = &self.accounts;
                for (id, config) in accounts.ids.lines().zip(accounts.configs.lines()) {
                    println!("{id}\t{config}");
                }
                Ok(ExitCode::SUCCESS)
            }
            Mode::Start(id) => exec(&mut self.accounts.get(&id)?.launch()?),
            Mode::Fork(fork) => self.fork(&fork),
            Mode::Combine(sources, to) => self.combine(&sources, &to),
            Mode::Handoff(key, id) => self.handoff(&key, &id),
            Mode::Session(target, chosen) => {
                let tool = self.accounts.get(&chosen)?.tool;
                let sessions = self.data("sessions").stderr(Stdio::inherit()).output()?;
                if !sessions.status.success() {
                    return Ok(ExitCode::FAILURE);
                }
                let row = picker::saved(&sessions.stdout, &target, &chosen, tool)
                    .with_context(|| format!("{target} is not a saved session of this folder"))?;
                self.open(row, Some(&chosen))
            }
            Mode::Here(chosen) => self.pick(None, chosen.as_deref()),
            Mode::Browse(query, chosen) => self.pick(Some(&query), chosen.as_deref()),
        }
    }
}

fn run() -> Result<ExitCode> {
    let args = env::args_os()
        .skip(1)
        .map(|arg| arg.into_string().ok().context("arguments must be UTF-8"))
        .collect::<Result<Vec<_>>>()?;
    let mode = Mode::parse(&args)?;
    // For a bug report, so it also works when the folders are wrong.
    if matches!(mode, Mode::Version) {
        // The installer gives the tag and commit of its checkout.
        let version = option_env!("WORKBENCH_VERSION")
            .filter(|version| !version.is_empty())
            .unwrap_or(concat!("v", env!("CARGO_PKG_VERSION"), " (commit unknown)"));
        println!("workbench {version}");
        return Ok(ExitCode::SUCCESS);
    }
    let home = PathBuf::from(env::var_os("HOME").context("HOME is unset")?);
    let root = paths::root(&home)?;
    match &mode {
        Mode::Root | Mode::InitRoot => {
            if matches!(mode, Mode::InitRoot) {
                paths::initialize(&root)?;
            }
            println!("{}", root.display());
            return Ok(ExitCode::SUCCESS);
        }
        Mode::Imports => return accounts::imports::list(&home, &root),
        Mode::Import(source) => return accounts::imports::import(&home, &root, source),
        _ => {}
    }
    // The mods run these as the program of a terminal, which closes with it.
    let closes = matches!(
        mode,
        Mode::Fork(_)
            | Mode::Combine(..)
            | Mode::Handoff(..)
            | Mode::Connect(..)
            | Mode::Relogin(_)
    );
    let done = start(root, mode);
    if closes && let Err(err) = &done {
        report(err);
        wait_for_enter()?;
        return Ok(ExitCode::FAILURE);
    }
    done
}

// Keeps a message on screen in a terminal that closes with this program.
fn wait_for_enter() -> io::Result<()> {
    if io::stdin().is_terminal() {
        eprintln!("\nPress Enter to close.");
        io::stdin().read_line(&mut String::new())?;
    }
    Ok(())
}

fn report(err: &anyhow::Error) {
    eprintln!("workbench: {err:#}");
}

fn start(root: PathBuf, mode: Mode) -> Result<ExitCode> {
    let accounts = Accounts::load(root, &mode)?;
    let mut dir = accounts
        .bin
        .parent()
        .context("missing workbench directory")?
        .to_owned();
    if !dir.join("workbench-data.zsh").is_file()
        && let Some(view) = dir.parent().and_then(Path::parent)
        && view.ends_with("workbench-cli")
        && view.join("Cargo.toml").is_file()
    {
        dir = view.join("helpers");
    }
    Workbench { dir, accounts }.run(mode)
}

fn main() -> ExitCode {
    run().unwrap_or_else(|err| {
        report(&err);
        ExitCode::FAILURE
    })
}
