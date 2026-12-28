pub mod imports;
pub mod remove;
mod setup;

pub use setup::Session;

use crate::{cli, exec, paths};
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{FlockOperation, flock};
use std::io::{self, ErrorKind, Read, Seek, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};
use std::time::{Duration, Instant};
use std::{env, fs, thread};

const TOOLS: [&str; 4] = ["claude", "codex", "agy", "grok"];
const AGY_STATUS_LIMIT: u64 = 16 * 1024;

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

fn agy_email(value: &str) -> bool {
    value.split_once('@').is_some_and(|(user, domain)| {
        !user.is_empty() && !domain.is_empty() && !domain.contains('@')
    }) && !value.contains(|c: char| c.is_whitespace() || c.is_control())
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
                ready.len() <= AGY_STATUS_LIMIT && agy_email(&fs::read_to_string(marker)?)
            } else {
                ready.len() == 0
            },
            "invalid login marker for {id}"
        );
        Ok(account)
    }

    pub fn relogin(&self, dir: &Path, id: &str) -> Result<ExitCode> {
        let account = self.validated(id)?;
        let _login = account.lock_login()?;
        let pending = account.home.join(".pending");
        let removed = account.home.join(remove::REMOVED);
        if account
            .home
            .join(remove::REMOVING)
            .symlink_metadata()
            .is_ok()
        {
            account.check_not_removed(id)?;
        }
        // The account stays removed until its tool is logged in again.
        if paths::private_record(&removed)?.is_some() {
            if !pending.try_exists()? {
                private_file(&pending)?;
            }
            remove_marker(&account.home.join(".ready"))?;
        }
        let retry = paths::private_record(&pending)?;
        if let Some(info) = &retry {
            ensure!(info.len() == 0, "invalid pending login marker for {id}");
        }
        if account.home.join(".ready").try_exists()? {
            self.registered(id)?.relogin(dir, id)?;
        } else {
            ensure!(retry.is_some(), "{id} is not connected");
            confirm_login(account.tool)?;
            account.first_login(dir)?;
        }
        // Search keeps the hidden history while the account has a removal marker.
        fs::remove_file(pending)?;
        remove_marker(&removed)?;
        println!("Connected {id}.");
        Ok(ExitCode::SUCCESS)
    }

    pub fn connect(&self, dir: &Path, tool: &str, name: Option<&str>) -> Result<ExitCode> {
        let tool = TOOLS
            .into_iter()
            .find(|name| *name == tool)
            .context("--connect takes claude, codex, agy or grok")?;
        if let Some(name) = name {
            ensure!(valid_name(tool, name), "invalid {tool} account name");
        }
        confirm_login(tool)?;
        let folder = self.root.join("accounts");
        paths::create(&folder)?;
        // The new directory reserves this ID even if a second login starts
        // concurrently. A cancelled provider can leave credentials behind.
        for number in 0..=u32::MAX {
            let id = if let Some(name) = name {
                let id = format!("{tool}-{name}");
                for entry in fs::read_dir(&folder)? {
                    let entry = entry?;
                    let used = entry.file_name().eq_ignore_ascii_case(&id);
                    ensure!(
                        !used || !entry.path().join(remove::REMOVED).try_exists()?,
                        "{id} was removed. Connect it again with workbench --relogin {id}"
                    );
                    ensure!(
                        !used || !entry.path().join(remove::REMOVING).try_exists()?,
                        "the removal of {id} is not finished. Finish it with workbench --remove-account {id}"
                    );
                    ensure!(!used, "{id} already exists");
                }
                id
            } else if number == 0 {
                format!("{tool}-default")
            } else {
                format!("{tool}-{number}")
            };
            let home = folder.join(&id);
            if let Err(err) = fs::DirBuilder::new().mode(0o700).create(&home) {
                if name.is_none() && err.kind() == ErrorKind::AlreadyExists {
                    continue;
                }
                return Err(err.into());
            }
            let account = Account::at(tool, home)?;
            let _login = account.lock_login()?;
            account.setup()?;
            if name.is_some() {
                let pending = account.home.join(".pending");
                private_file(&pending)?;
                account
                    .first_login(dir)
                    .with_context(|| format!("retry with workbench --relogin {id}"))?;
                fs::remove_file(pending)?;
            } else {
                account.first_login(dir)?;
            }
            println!("Connected {id}.");
            return Ok(ExitCode::SUCCESS);
        }
        bail!("no account ID available")
    }
}

fn confirm_login(tool: &str) -> Result<()> {
    ensure!(
        cli::installed(tool),
        "install {tool} and put it on PATH before connecting"
    );
    if tool == "agy" {
        eprint!(
            "agy can share the OS keyring and change your personal login. Type yes to continue: "
        );
        io::stderr().flush()?;
        let mut answer = String::new();
        io::stdin().read_line(&mut answer)?;
        ensure!(answer.trim() == "yes", "login cancelled");
    }
    Ok(())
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

    // The directory stays in place while the provider replaces credential files.
    fn lock_login(&self) -> Result<fs::File> {
        let directory = fs::File::open(&self.home)?;
        match flock(&directory, FlockOperation::NonBlockingLockExclusive) {
            Ok(()) => Ok(directory),
            Err(rustix::io::Errno::WOULDBLOCK) => bail!(
                "a login or a removal of this account is still open. Close it, then try again"
            ),
            Err(err) => Err(err).context("cannot lock the account"),
        }
    }

    fn config(&self) -> &Path {
        &self.config
    }

    fn setup(&self) -> Result<()> {
        paths::private_dir(&self.home)?;
        paths::create(&self.home.join("tmp"))?;
        paths::create(self.config())?;
        if self.tool == "codex" {
            private_file(&self.config().join("config.toml"))?
                .write_all(b"cli_auth_credentials_store = \"file\"\n")?;
        }
        Ok(())
    }

    fn first_login(&self, dir: &Path) -> Result<()> {
        if self.tool == "agy" {
            ensure!(
                self.agy_status()?.is_none(),
                "agy found an existing login in a new profile. Check your system keyring."
            );
        }
        let identity = self.login(dir)?;
        let mut ready = private_file(&self.home.join(".ready"))?;
        if let Some(identity) = identity {
            ready.write_all(identity.as_bytes())?;
        }
        Ok(())
    }

    fn has_credentials(&self) -> io::Result<bool> {
        if matches!(self.tool, "codex" | "grok") {
            return self.config().join("auth.json").try_exists();
        }
        Ok(true)
    }

    fn login(&self, dir: &Path) -> Result<Option<String>> {
        let tool = self.tool;
        let mut cmd = self.command(tool);
        if tool == "claude" {
            cmd.arg("auth");
        }
        ensure!(
            cmd.arg("login").current_dir(&self.home).status()?.success(),
            "{tool} login failed"
        );
        self.validate()?;
        ensure!(
            self.has_credentials()?,
            "{tool} did not store credentials in the private profile"
        );
        let identity = if tool == "agy" {
            Some(self.agy_identity()?)
        } else {
            ensure!(
                self.login_status(dir)? == ExitCode::SUCCESS,
                "{tool} login could not be verified"
            );
            None
        };
        self.validate()?;
        Ok(identity)
    }

    fn relogin(&self, dir: &Path, id: &str) -> Result<()> {
        confirm_login(self.tool)?;
        if self.tool == "agy"
            && let Some(identity) = self.agy_status()?
        {
            self.check_identity(&identity)?;
        }
        // A provider may replace credentials before its status check fails.
        let pending = self.home.join(".pending");
        if !pending.try_exists()? {
            private_file(&pending)?;
        }
        if let Some(identity) = self.login(dir)? {
            self.check_identity(&identity)?;
        }
        self.clear_usage(dir, id)
    }

    // The next refresh must not show the usage of the previous login.
    fn clear_usage(&self, dir: &Path, id: &str) -> Result<()> {
        if self.tool == "claude" {
            remove_marker(&self.home.join(".cache/workbench").join(id))?;
        } else {
            ensure!(
                self.limits(dir, "clear").arg(self.tool).status()?.success(),
                "could not clear previous usage for {id}"
            );
        }
        Ok(())
    }

    // Some versions can reuse the system keyring despite a private home.
    // A successful status alone cannot identify which account would run.
    fn agy_status(&self) -> Result<Option<String>> {
        // A private, anonymous file avoids waiting for pipes held by descendants.
        let mut output = tempfile::tempfile_in(&self.home)?;
        let mut check = self
            .command("agy")
            .args(["login", "--status"])
            .current_dir(&self.home)
            .stdin(Stdio::null())
            .stdout(output.try_clone()?)
            .stderr(output.try_clone()?)
            .spawn()?;
        let deadline = Instant::now() + Duration::from_secs(2);
        let status = loop {
            if let Some(status) = check.try_wait()? {
                break status;
            }
            if Instant::now() >= deadline {
                check.kill()?;
                check.wait()?;
                bail!("agy login status timed out");
            }
            thread::sleep(Duration::from_millis(25));
        };
        output.rewind()?;
        let mut report = String::new();
        let size = output
            .take(AGY_STATUS_LIMIT + 1)
            .read_to_string(&mut report)?;
        ensure!(
            size as u64 <= AGY_STATUS_LIMIT,
            "agy login status too large"
        );
        if status.code() == Some(1) && report.trim() == "Not signed in." {
            return Ok(None);
        }
        ensure!(status.success(), "agy login could not be verified");
        let mut emails = report
            .lines()
            .filter_map(|line| line.trim().strip_prefix("Signed in as "));
        let email = emails
            .next()
            .and_then(|line| line.strip_suffix(" (Google OAuth)."))
            .filter(|email| agy_email(email))
            .context("agy did not report a verifiable account")?;
        ensure!(emails.next().is_none(), "agy reported multiple identities");
        Ok(Some(email.to_owned()))
    }

    fn agy_identity(&self) -> Result<String> {
        self.agy_status()?.context("agy is not signed in")
    }

    pub fn verify_identity(&self) -> Result<()> {
        if self.tool == "agy" {
            self.check_identity(&self.agy_identity()?)?;
        }
        Ok(())
    }

    fn check_identity(&self, identity: &str) -> Result<()> {
        ensure!(
            identity == fs::read_to_string(self.home.join(".ready"))?,
            "agy is signed in to a different account. Check the login before continuing."
        );
        Ok(())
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
            paths::private_record(&self.config().join("auth.json"))?;
        }
        if self.tool == "codex" {
            let path = self.config().join("config.toml");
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
        for (key, _) in env::vars_os() {
            if key.to_str().is_none_or(provider_variable) {
                cmd.env_remove(key);
            }
        }
        // The separate Workbench window has these folders in its root, and keeps
        // the user's own values beside them.
        let root = self.root();
        for key in [
            "XDG_CONFIG_HOME",
            "XDG_CACHE_HOME",
            "XDG_DATA_HOME",
            "XDG_STATE_HOME",
            "XDG_RUNTIME_DIR",
            "TMPDIR",
            "TMP",
            "TEMP",
        ] {
            if env::var_os(key).is_some_and(|value| Path::new(&value).starts_with(root)) {
                match env::var_os(format!("WORKBENCH_USER_{key}")) {
                    Some(value) => cmd.env(key, value),
                    None => cmd.env_remove(key),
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
            "claude" => cmd.env("CLAUDE_CONFIG_DIR", self.config()),
            "codex" => cmd.env("CODEX_HOME", self.config()),
            "agy" => {
                cmd.env("GEMINI_HOME", self.config());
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
            "grok" => cmd.env("GROK_HOME", self.config()),
            _ => &mut cmd,
        };
        cmd
    }

    fn limits(&self, dir: &Path, action: &str) -> Command {
        let mut cmd = self.command("python3");
        cmd.current_dir(&self.home)
            .env("XDG_CACHE_HOME", self.home.join(".cache"))
            .stdin(Stdio::null())
            .arg("-IS")
            .arg(dir.join("workbench-limits.py"))
            .arg(action);
        cmd
    }

    // Records the existing folder `config` as this account, and changes nothing in it.
    fn link(&self, dir: &Path) -> Result<()> {
        self.validate()?;
        let shown = self.config.display();
        ensure!(
            cli::installed(self.tool),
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
        private_file(&self.home.join(".ready"))?.write_all(identity.as_bytes())?;
        Ok(())
    }

    fn login_status(&self, dir: &Path) -> Result<ExitCode> {
        if self.tool == "agy" {
            self.verify_identity()?;
            return Ok(ExitCode::SUCCESS);
        }
        let code = self
            .limits(dir, "login")
            .arg(self.tool)
            .stdout(Stdio::null())
            .status()?
            .code();
        // Workbench itself exits 1 on error. Only an explicit sign-out is 3.
        Ok(match code {
            Some(0) => ExitCode::SUCCESS,
            Some(1) => ExitCode::from(3),
            _ => ExitCode::from(2),
        })
    }

    fn refresh(&self, dir: &Path) -> Result<ExitCode> {
        if self.tool == "claude" {
            // Run outside any project, with no project hooks or MCP servers.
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
                    .args([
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
                        "--setting-sources",
                        "project",
                    ]),
            );
        }
        let mut cmd = self.limits(dir, "refresh");
        if self.tool == "agy" {
            let identity = self.agy_identity()?;
            self.check_identity(&identity)?;
            cmd.env("WORKBENCH_AGY_ACCOUNT", identity);
        }
        exec(cmd.arg(self.tool))
    }

    pub fn helper(&self, dir: &Path, root: &Path, args: &[String]) -> Result<ExitCode> {
        match args.split_first() {
            Some((action, [id]))
                if action == "recover" || (action == "export" && self.tool == "grok") =>
            {
                // The saved session may have fallen off the picker's recent list.
                // Accept only an exact UUID and use the normal launch policy.
                ensure!(
                    id.len() == 36
                        && id.bytes().enumerate().all(|(i, b)| match i {
                            8 | 13 | 18 | 23 => b == b'-',
                            _ => b.is_ascii_hexdigit(),
                        }),
                    "invalid session ID"
                );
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
            Some((action, [])) if action == "read" && self.tool != "claude" => {
                exec(self.limits(dir, action).arg(self.tool))
            }
            Some((action, [])) if action == "accounts" && self.tool != "claude" => {
                exec(self.limits(dir, action).arg(self.tool))
            }
            _ => bail!("invalid account helper"),
        }
    }
}
