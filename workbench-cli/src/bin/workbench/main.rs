//! `workbench`: pick a repository or a session, and start its tool with one of the accounts.

mod accounts;
mod cli;
mod launch;
mod logos;
mod paths;
mod picker;

use accounts::Accounts;
use anyhow::{Context, Result, ensure};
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
        if let Some(images) = logos::IMAGES.as_ref() {
            cmd.env("WORKBENCH_LOGOS", "kitty")
                .env("WORKBENCH_LOGO_RGB", &images.rgb);
        } else if logos::automatic()
            && let Some(home) = env::var_os("HOME")
            && PathBuf::from(home)
                .join("Library/Fonts/HerdrTools.ttf")
                .is_file()
        {
            // The user can install this font from assets/, for logos in a terminal with no images.
            cmd.env("WORKBENCH_LOGOS", "font");
        }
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

// The row of workbench --here for the saved session target, from the lines of
// workbench --list sessions: kind, target, tool, profile, age, folder and title.
// The folder of the line keeps the logical path of the shell.
fn saved(sessions: &[u8], target: &str, chosen: &str, tool: &str) -> Option<picker::Selection> {
    sessions.split(|b| *b == b'\n').find_map(|line| {
        let fields: Vec<_> = std::str::from_utf8(line).ok()?.split('\t').collect();
        let [kind, found, _, owner, _, folder, _] = fields[..] else {
            return None;
        };
        // Claude can transfer a session. Other providers require its owner.
        let account = if tool == "claude" {
            kind == "r"
        } else {
            owner == chosen
        };
        (found == target && account).then(|| picker::Selection {
            key: String::new(),
            kind: kind.to_owned(),
            target: found.to_owned(),
            folder: folder.to_owned(),
            owner: owner.to_owned(),
            pick: chosen.to_owned(),
            fixed: true,
        })
    })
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

    // The accounts of the project of this folder that can start. An account that cannot, or a
    // setting that Workbench cannot read, brings the question of `open`.
    fn project_accounts(&self) -> String {
        let chosen = env::current_dir()
            .map_err(Into::into)
            .and_then(|folder| self.accounts.project(&folder))
            .unwrap_or_default();
        let ready = chosen.into_iter().filter(|c| c.problem.is_none());
        ready.map(|c| c.id).collect::<Vec<_>>().join("\n")
    }

    fn run(&self, mode: Mode) -> Result<ExitCode> {
        let (layout, info, query, chosen) = match mode {
            Mode::Version | Mode::Root | Mode::InitRoot | Mode::Imports | Mode::Import(_) => {
                unreachable!("run() answers these before the accounts load")
            }
            Mode::Connect(tool, name) => {
                return self.accounts.connect(&self.dir, &tool, name.as_deref());
            }
            Mode::Link(id) => {
                let home = env::var_os("HOME").context("HOME is unset")?;
                return self.accounts.link(&self.dir, Path::new(&home), &id);
            }
            Mode::Relogin(id) => return self.accounts.relogin(&self.dir, &id),
            Mode::NotReady => return self.accounts.list_not_ready(&self.dir),
            Mode::Removal(id) => return self.accounts.show_removal(&self.dir, &id),
            Mode::Remove(id, history) => return self.accounts.remove(&self.dir, &id, history),
            Mode::Accounts { refresh } => {
                let mut cmd = self.data("accounts");
                if refresh {
                    cmd.arg("--refresh");
                }
                return exec(&mut cmd);
            }
            Mode::Helper(id, args) => {
                return self
                    .accounts
                    .get(&id)?
                    .helper(&self.dir, &self.accounts.root, &args);
            }
            Mode::Pin(action, key) => return exec(self.data(&action).arg(key)),
            Mode::Project => return self.accounts.list_project(),
            Mode::ProjectAccount(id) => return self.accounts.choose_for_project(&id),
            Mode::ClearProject(tool) => return self.accounts.clear_project(&tool),
            Mode::Profiles => return exec(&mut self.data("profiles")),
            Mode::Repos => return exec(&mut self.data("repos")),
            Mode::Pins => return exec(&mut self.data("pins")),
            Mode::Sessions(folders) => return exec(self.data("sessions").args(folders)),
            // The Python of macOS cannot read TOML, and Sources needs it.
            Mode::Toml(path) => {
                let table: toml::Table = std::fs::read_to_string(path)?.parse()?;
                println!("{}", serde_json::to_string(&table)?);
                return Ok(ExitCode::SUCCESS);
            }
            Mode::RecoveryAccounts => {
                // Recovery must see the same safe, ready homes as the picker
                // without reading usage data or running a provider.
                paths::state(&self.accounts.root, "recovery")?;
                let accounts = &self.accounts;
                for (id, config) in accounts.ids.lines().zip(accounts.configs.lines()) {
                    println!("{id}\t{config}");
                }
                return Ok(ExitCode::SUCCESS);
            }
            Mode::Start(id) => return exec(&mut self.accounts.get(&id)?.launch()?),
            Mode::Fork(fork) => return self.fork(&fork),
            Mode::Handoff(key, id) => return self.handoff(&key, &id),
            Mode::Session(target, chosen) => {
                let tool = self.accounts.get(&chosen)?.tool;
                let sessions = self.data("sessions").stderr(Stdio::inherit()).output()?;
                if !sessions.status.success() {
                    return Ok(ExitCode::FAILURE);
                }
                let row = saved(&sessions.stdout, &target, &chosen, tool)
                    .with_context(|| format!("{target} is not a saved session of this folder"))?;
                return self.open(row, Some(&chosen));
            }
            Mode::Here(chosen) => ("here".to_owned(), String::new(), String::new(), chosen),
            Mode::Browse(query, chosen)
                if query.is_empty() && !has_checkout(&self.accounts.projects, 3) =>
            {
                ("here".to_owned(), String::new(), query, chosen)
            }
            Mode::Browse(query, chosen) => {
                let (layout, info) = picker::layout()?;
                (layout, info, query, chosen)
            }
        };
        ensure!(
            !self.accounts.ids.is_empty(),
            "connect an account with workbench --connect claude, codex, agy or grok"
        );
        let Some(row) = picker::pick(self, &layout, &query, &info, chosen.as_deref())? else {
            return Ok(ExitCode::FAILURE);
        };
        self.open(row, chosen.as_deref())
    }
}

fn has_checkout(root: &Path, depth: u8) -> bool {
    !root.is_symlink()
        && root.read_dir().is_ok_and(|entries| {
            entries.flatten().any(|entry| {
                !entry.file_name().as_encoded_bytes().starts_with(b".")
                    && entry.file_type().is_ok_and(|kind| kind.is_dir())
                    && (depth == 1 || has_checkout(&entry.path(), depth - 1))
            })
        })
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
        Mode::Fork(_) | Mode::Handoff(..) | Mode::Connect(..) | Mode::Relogin(_)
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

#[test]
fn session_finds_only_the_entire_target_with_its_owner_and_folder() {
    let sessions =
        b"r\t/h/.claude/projects/-w/abc.jsonl\tclaude\tclaude-default\t5m\t/w/link\tTidy\n\
        x\t0194\tcodex\tcodex-1\t1h\t/w/link\tAudit\n";
    let row = saved(
        sessions,
        "/h/.claude/projects/-w/abc.jsonl",
        "claude-team",
        "claude",
    )
    .unwrap();
    assert_eq!(
        (row.key.as_str(), row.kind.as_str(), row.owner.as_str()),
        ("", "r", "claude-default")
    );
    assert_eq!(
        (row.folder.as_str(), row.pick.as_str()),
        ("/w/link", "claude-team")
    );
    assert!(row.fixed);
    for absent in ["019", "abc", "codex", "", "0194\tcodex", "0194"] {
        assert!(saved(sessions, absent, "claude-team", "claude").is_none());
    }
}

#[test]
fn session_of_both_codex_accounts_goes_to_the_chosen_one() {
    let sessions = b"x\t0194\tcodex\tcodex-default\t1h\t/w\tAudit\n\
        x\t0194\tcodex\tcodex-1\t2h\t/w\tAudit\n";
    for owner in ["codex-default", "codex-1"] {
        assert_eq!(
            saved(sessions, "0194", owner, "codex").unwrap().owner,
            owner
        );
    }
    assert!(saved(sessions, "0194", "codex-2", "codex").is_none());
}
