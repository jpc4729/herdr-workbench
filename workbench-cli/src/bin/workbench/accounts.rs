pub mod handoffs;
pub mod imports;
mod login;
pub mod remove;
mod setup;
mod template;

pub use setup::Session;

use crate::{cli, exec, paths};
use anyhow::{Context, Result, bail, ensure};
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::{env, fs};
use template::Template;

const TOOLS: [&str; 4] = ["claude", "codex", "agy", "grok"];

// Claude Code answers this itself and asks no model. The limits hold if that changes,
// and no MCP server starts.
const CLAUDE_USAGE: [&str; 12] = [
    "-p",
    "/usage",
    "--output-format",
    "json",
    "--no-session-persistence",
    "--model",
    "haiku",
    "--max-turns",
    "1",
    "--strict-mcp-config",
    "--mcp-config",
    r#"{"mcpServers":{}}"#,
];

// The record of a tool folder that Workbench uses in place, such as ~/.claude.
const LINKED: &str = ".linked";

pub struct Accounts {
    pub root: PathBuf,
    pub bin: PathBuf,
    pub projects: PathBuf,
    pub ids: String,
    // The tool folder of each account in `ids`, in the same order.
    pub configs: String,
}

// `home` has what Workbench keeps for an account. The tool's own folder is in
// it, or it is an existing folder of the user that stays where it is.
pub struct Account {
    pub tool: &'static str,
    home: PathBuf,
    config: PathBuf,
    linked: bool,
}

fn folder_name(tool: &str) -> String {
    format!(".{}", if tool == "agy" { "gemini" } else { tool })
}

// A login in the environment would win over the login of the account.
fn provider_variable(name: &str) -> bool {
    [
        "AGY_",
        "ANTHROPIC_",
        "ANTIGRAVITY_",
        "CLAUDE",
        "CODEX_",
        "GEMINI_",
        "GROK_",
        "HERD_",
        "OPENAI_",
        "WORKBENCH_",
        "XAI_",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
        || matches!(name, "GOOGLE_API_KEY" | "GOOGLE_APPLICATION_CREDENTIALS")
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
fn parse(id: &str) -> Option<(usize, u64, &str)> {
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

impl Accounts {
    pub fn load(root: PathBuf, mode: &cli::Mode) -> Result<Self> {
        paths::initialize(&root)?;
        paths::directory_exists(&root.join("herdr-app"))?;
        paths::create(&root.join("tmp"))?;
        let folder = root.join("accounts");
        let accounts = Self {
            projects: paths::projects(&root)?,
            root,
            bin: env::current_exe()?,
            ids: String::new(),
            configs: String::new(),
        };
        if !paths::directory_exists(&folder)? {
            return Ok(accounts);
        }
        paths::private_dir(&folder)?;
        // Repository commands need only the root. Single-account commands
        // check their own home without opening unrelated accounts.
        if matches!(
            mode,
            cli::Mode::Repos
                | cli::Mode::Pins
                | cli::Mode::Pin(..)
                | cli::Mode::Helper(..)
                | cli::Mode::Connect(..)
                | cli::Mode::Relogin(_)
                | cli::Mode::Link(_)
                | cli::Mode::NotReady
                | cli::Mode::Removal(_)
                | cli::Mode::Remove(..)
                | cli::Mode::Start(_)
                | cli::Mode::Handoff(..)
        ) {
            return Ok(accounts);
        }
        let mut found = Vec::new();
        for entry in fs::read_dir(folder)? {
            let entry = entry?;
            let Ok(id) = entry.file_name().into_string() else {
                continue;
            };
            // Resuming by ID must not probe other accounts. A Claude transfer
            // also needs the source home, identified by its transcript path.
            if let cli::Mode::Session(target, chosen) = mode {
                let source = chosen.starts_with("claude-")
                    && id.starts_with("claude-")
                    && Account::at("claude", entry.path()).is_ok_and(|account| {
                        Path::new(target).starts_with(account.config.join("projects"))
                    });
                if &id != chosen && !source {
                    continue;
                }
            }
            if let cli::Mode::Fork(fork) = mode
                && id != fork.from
                && id != fork.to
            {
                continue;
            }
            let account = if matches!(mode, cli::Mode::Accounts { .. }) {
                accounts.registered(&id)
            } else {
                accounts.get(&id)
            };
            if let Ok(account) = account {
                found.push((id, account.config.display().to_string()));
            }
        }
        found.sort_by(|(a, _), (b, _)| parse(a).cmp(&parse(b)));
        let (ids, configs): (Vec<_>, Vec<_>) = found.into_iter().unzip();
        Ok(Self {
            ids: ids.join("\n"),
            configs: configs.join("\n"),
            ..accounts
        })
    }

    fn validated(&self, id: &str) -> Result<Account> {
        let (index, _, _) = parse(id).context("invalid account ID")?;
        paths::private_dir(&self.root.join("accounts"))?;
        let account = Account::at(TOOLS[index], self.root.join("accounts").join(id))
            .with_context(|| format!("unsafe or missing account {id}"))?;
        account
            .validate()
            .with_context(|| format!("unsafe or missing account {id}"))?;
        ensure!(
            account.home.canonicalize()?.file_name() == Some(id.as_ref()),
            "account name does not match {id}"
        );
        paths::create(&account.home.join("tmp"))?;
        Ok(account)
    }

    pub fn get(&self, id: &str) -> Result<Account> {
        let account = self.registered(id)?;
        ensure!(
            !account.home.join(".pending").try_exists()? && account.has_credentials()?,
            "sign in with workbench --relogin {id}"
        );
        Ok(account)
    }

    // The Accounts dialog must still offer sign-in after a failed renewal.
    fn registered(&self, id: &str) -> Result<Account> {
        let account = self.validated(id)?;
        account.check_not_removed(id)?;
        let marker = account.home.join(".ready");
        let ready =
            paths::private_record(&marker)?.with_context(|| format!("{id} is not connected"))?;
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

pub fn session_id(id: &str) -> bool {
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
    pub fn transcript(&self, id: &str) -> Result<PathBuf> {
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
    pub fn has_other(&self, owner: &Account, transcript: &Path) -> Result<bool> {
        let copy = self.config.join(transcript.strip_prefix(&owner.config)?);
        let size = transcript.symlink_metadata()?.len();
        let file = transcript.file_name().context("missing transcript name")?;
        let here = self.project_here()?.join(file);
        Ok((here != copy && here.symlink_metadata().is_ok())
            || copy.symlink_metadata().is_ok_and(|info| info.len() > size))
    }

    fn setup(&self, template: Option<&Template>) -> Result<()> {
        paths::private_dir(&self.home)?;
        paths::create(&self.home.join("tmp"))?;
        paths::create(&self.config)?;
        if let Some(template) = template {
            template.copy_to(&self.config)?;
        } else if self.tool == "codex" {
            private_file(&self.config.join("config.toml"))?
                .write_all(b"cli_auth_credentials_store = \"file\"\n")?;
        }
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

    // The options that the user wants for each session of this account, as a JSON
    // list in options.json. A file that is not valid starts no session.
    pub fn start_options(&self) -> Result<Option<Vec<String>>> {
        let path = self.home.join("options.json");
        if paths::private_record(&path)?.is_none() {
            return Ok(None);
        }
        serde_json::from_slice::<Vec<String>>(&fs::read(&path)?)
            .ok()
            .filter(|options| {
                options
                    .iter()
                    .all(|option| !option.is_empty() && !option.contains(char::is_control))
            })
            .with_context(|| {
                format!(
                    "no session started, because {} is not a JSON list of options",
                    path.display()
                )
            })
            .map(Some)
    }

    // The tool runs as the user would start it, with the user's Git, SSH and shell
    // settings. Only the login, and what is private to Workbench, is different.
    pub fn command(&self, program: &str) -> Command {
        let mut cmd = Command::new(program);
        // The separate Workbench window has the XDG folders in its root, and keeps
        // the user's own values beside them. A shell profile can derive more paths
        // from them, such as GNUPGHOME.
        let root = self.root();
        let window = ["cache", "config", "data", "state"].map(|name| root.join(name));
        for (key, value) in env::vars_os() {
            let Some(name) = key.to_str().filter(|name| !provider_variable(name)) else {
                cmd.env_remove(key);
                continue;
            };
            let value = Path::new(&value);
            let folder = name.starts_with("XDG_") || matches!(name, "TMPDIR" | "TMP" | "TEMP");
            let derived =
                !name.starts_with("HC_") && window.iter().any(|path| value.starts_with(path));
            if derived || folder && value.starts_with(root) {
                match env::var_os(format!("WORKBENCH_USER_{name}")) {
                    Some(value) => cmd.env(name, value),
                    None => cmd.env_remove(name),
                };
            }
        }
        if self.linked
            && let Some(home) = self.config.parent()
        {
            cmd.env("HOME", home);
        }
        match self.tool {
            "claude" if self.tool_default() => &mut cmd,
            "claude" => cmd.env("CLAUDE_CONFIG_DIR", &self.config),
            "codex" => cmd.env("CODEX_HOME", &self.config),
            "agy" => {
                cmd.env("GEMINI_HOME", &self.config);
                // Only a private HOME separates a second Antigravity login.
                if !self.linked {
                    paths::temp(&mut cmd, &self.home);
                    cmd.env("HOME", &self.home)
                        .env("XDG_CONFIG_HOME", self.home.join(".config"))
                        .env("XDG_CACHE_HOME", self.home.join(".cache"))
                        .env("XDG_DATA_HOME", self.home.join(".local/share"))
                        .env("XDG_STATE_HOME", self.home.join(".local/state"))
                        .env("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "1");
                }
                &mut cmd
            }
            "grok" => cmd.env("GROK_HOME", &self.config),
            _ => &mut cmd,
        };
        cmd
    }

    // A request to workbench-limits.py for this account.
    fn limits(&self, dir: &Path, action: &str) -> Command {
        let mut cmd = self.command("python3");
        cmd.current_dir(&self.home)
            .env("XDG_CACHE_HOME", self.home.join(".cache"))
            .stdin(Stdio::null())
            .arg("-IS")
            .arg(dir.join("workbench-limits.py"))
            .args([action, self.tool]);
        cmd
    }

    fn refresh(&self, dir: &Path) -> Result<ExitCode> {
        if self.tool == "claude" {
            // Run outside any project, with no project hooks.
            let cache = self.home.join(".cache/workbench");
            fs::DirBuilder::new()
                .mode(0o700)
                .recursive(true)
                .create(&cache)?;
            return exec(
                self.command("claude")
                    .current_dir(cache)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .args(CLAUDE_USAGE)
                    .args(["--setting-sources", "project"]),
            );
        }
        let mut cmd = self.limits(dir, "refresh");
        if self.tool == "agy" {
            let identity = self.agy_identity()?;
            self.check_identity(&identity)?;
            cmd.env("WORKBENCH_AGY_ACCOUNT", identity);
        }
        exec(&mut cmd)
    }

    pub fn helper(&self, dir: &Path, root: &Path, args: &[String]) -> Result<ExitCode> {
        match args.split_first() {
            Some((action, [id]))
                if action == "recover" || (action == "export" && self.tool == "grok") =>
            {
                // The saved session may have fallen off the picker's recent list.
                // Accept only an exact UUID and use the normal launch policy.
                ensure!(session_id(id), "invalid session ID");
                if action == "export" {
                    return exec(
                        self.command("grok")
                            .current_dir(&self.home)
                            .args(["export", id]),
                    );
                }
                exec(self.resume(id)?.env("PWD", env::current_dir()?))
            }
            Some((action, args)) if action == "sharpen" && !args.is_empty() => {
                // The helper provides the empty working folder and streams the
                // prompt on stdin. Keep the same account checks as a normal start.
                self.verify_identity()?;
                exec(
                    self.command(self.tool)
                        .env("PWD", env::current_dir()?)
                        .args(args),
                )
            }
            // For workbench-mcp.py: the MCP commands of the tool, in the folder of the caller.
            Some((action, args)) if action == "mcp" && !args.is_empty() => exec(
                self.command(self.tool)
                    .env("PWD", env::current_dir()?)
                    .arg("mcp")
                    .args(args),
            ),
            // Codex has no MCP command that turns a server on or off, but its server has a method.
            Some((action, [])) if action == "app-server" && self.tool == "codex" => exec(
                self.command("codex")
                    .env("PWD", env::current_dir()?)
                    .arg("app-server"),
            ),
            Some((action, args)) if action == "herd" => {
                self.verify_identity()?;
                let mut cmd = self.command(self.tool);
                // A worker can launch a child from the same templates.
                let config = root.join("config");
                paths::directory_exists(&config.join("herdr-core/templates"))?;
                cmd.env("WORKBENCH_HERD_CONFIG", config);
                if self.tool == "claude" {
                    cmd.env("HERD_WORKER", "1");
                }
                // Codex takes these options before and after its resume command.
                self.load_setup(&mut cmd, &Session::Worker)?;
                exec(cmd.args(args))
            }
            Some((action, paths))
                if action == "sessions" && matches!(self.tool, "codex" | "agy") =>
            {
                let folders = if paths.first().is_some_and(|p| p == "--exact") {
                    &paths[1..]
                } else {
                    paths
                };
                ensure!(
                    !folders.is_empty() && folders.iter().all(|p| Path::new(p).is_absolute()),
                    "sessions needs absolute folder paths"
                );
                self.verify_identity()?;
                exec(
                    self.command("python3")
                        .current_dir(&self.home)
                        .arg("-IS")
                        .arg(dir.join(format!("workbench-{}.py", self.tool)))
                        .args(paths),
                )
            }
            Some((action, [])) if action == "status" => self.login_status(dir),
            Some((action, [])) if action == "refresh" => self.refresh(dir),
            Some((action, []))
                if matches!(action.as_str(), "read" | "accounts") && self.tool != "claude" =>
            {
                exec(&mut self.limits(dir, action))
            }
            _ => bail!("invalid account helper"),
        }
    }
}
