//! The rules, skills and roles of Workbench sessions. workbench-setup.py builds
//! them in <root>/setup, with the start options of each tool in <tool>.json.
//! A tool gives no error when one of its files is missing, so a start checks them.

use super::Account;
use crate::paths;
use anyhow::{Context, Result, ensure};
use rustix::fs::{FlockOperation, flock};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, symlink};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::{env, fs};

#[derive(Default, Deserialize)]
pub struct Start {
    args: Vec<String>,
    rules: Rules,
    needs: Vec<PathBuf>,
    // From options.json of the profile, for each account without its own.
    #[serde(default)]
    pub options: Vec<String>,
    // The next three are the theme of the profile, which a worker gets too.
    #[serde(default)]
    env: BTreeMap<String, String>,
    #[serde(default)]
    settings: Map<String, Value>,
    #[serde(default)]
    themes: Vec<PathBuf>,
}

impl Start {
    // Claude Code uses only the last --settings, so the theme joins the one that the
    // user or a worker already has. Their own values win, and a file stays as it is.
    pub fn with_settings(&self, args: &[String]) -> Result<Vec<String>> {
        let mut args = args.to_vec();
        if self.settings.is_empty() {
            return Ok(args);
        }
        let last = args.iter().rposition(|arg| arg == "--settings");
        if let Some(value) = last.and_then(|index| args.get_mut(index + 1)) {
            if let Ok(own) = serde_json::from_str::<Map<String, Value>>(value) {
                let mut all = self.settings.clone();
                all.extend(own);
                *value = serde_json::to_string(&all)?;
            }
        } else {
            let settings = serde_json::to_string(&self.settings)?;
            args.splice(0..0, ["--settings".to_owned(), settings]);
        }
        Ok(args)
    }
}

#[derive(Default, Deserialize)]
struct Rules {
    args: Vec<String>,
    env: BTreeMap<String, String>,
    // The rules of Codex, which must join the developer_instructions of config.toml.
    #[serde(default)]
    text: String,
}

/// Only a main session gets the rules, because the brief of a worker has what it needs.
#[derive(PartialEq)]
pub enum Session {
    Main,
    Check, // Validate a main launch without publishing links or recording a start.
    Worker,
}

const REBUILD: &str = "Build it again with workbench --setup";

impl Account {
    pub(crate) fn root(&self) -> &Path {
        self.home.ancestors().nth(2).unwrap_or(&self.home)
    }

    fn plugin_link(&self) -> PathBuf {
        self.config.join("plugins/cache/workbench")
    }

    // Codex loads a plugin only from its own home. The link has no effect in a
    // session that Workbench did not start, because nothing turns the plugin on.
    fn link_plugin(&self, target: &Path, session: &Session) -> Result<()> {
        let link = self.plugin_link();
        match fs::read_link(&link) {
            Ok(found) if found == target => return Ok(()),
            // An install that is gone left it.
            Ok(found) if found.is_absolute() && !found.exists() => {
                if *session != Session::Check {
                    fs::remove_file(&link)?;
                }
            }
            Ok(_) => anyhow::bail!(
                "{} is a link to another place, such as a second Workbench. Move it away to load the Workbench skills",
                link.display()
            ),
            Err(err) if err.kind() == ErrorKind::NotFound => {}
            Err(_) => anyhow::bail!(
                "{} is not a link. Move it away to load the Workbench skills",
                link.display()
            ),
        }
        let folder = link.parent().context("no plugin folder")?;
        if *session == Session::Check {
            paths::writable_parent(folder)?;
            return Ok(());
        }
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(folder)?;
        match symlink(target, &link) {
            // Another session can start at the same time.
            Err(err) if err.kind() != ErrorKind::AlreadyExists => {
                Err(err).with_context(|| format!("cannot link {}", link.display()))
            }
            _ => Ok(()),
        }
    }

    // Codex loads a theme only from its own home. A file of the user with the same name
    // stays, and a missing theme only changes colors, so nothing here stops a start.
    fn link_themes(&self, themes: &[PathBuf]) {
        let folder = self.config.join("themes");
        for theme in themes {
            let Some(name) = theme.file_name() else {
                continue;
            };
            let link = folder.join(name);
            if link.exists() {
                continue;
            }
            // An install that is gone left it. Another broken link is the user's.
            if fs::read_link(&link)
                .is_ok_and(|to| to.ends_with(Path::new("themes/codex").join(name)))
            {
                let _ = fs::remove_file(&link);
            }
            let _ = paths::create(&folder);
            let _ = symlink(theme, &link);
        }
    }

    pub fn unlink_setup(&self) -> Result<()> {
        if self.tool != "codex" {
            return Ok(());
        }
        let link = self.plugin_link();
        if fs::read_link(&link).is_ok_and(|found| found == self.root().join("setup/codex")) {
            fs::remove_file(link)?;
        }
        let themes = self.root().join("themes/codex");
        for link in fs::read_dir(self.config.join("themes"))
            .into_iter()
            .flatten()
            .flatten()
        {
            if fs::read_link(link.path()).is_ok_and(|found| found.starts_with(&themes)) {
                fs::remove_file(link.path())?;
            }
        }
        Ok(())
    }

    // Adds the setup to a start of the tool, and gives it back for its options. Only a build that is not installed can start plain.
    pub fn load_setup(&self, cmd: &mut Command, session: &Session) -> Result<Start> {
        let folder = self.root().join("setup");
        // A build replaces the folder. Wait for it, and never start plain in between.
        let lock = fs::File::open(self.root().join(".setup-lock")).ok();
        if let Some(lock) = &lock {
            flock(lock, FlockOperation::LockShared)?;
        }
        if !paths::directory_exists(&folder)? {
            ensure!(
                !self.root().join("bin/workbench-setup.py").exists(),
                "no session started, because {} is missing. {REBUILD}",
                folder.display()
            );
            return Ok(Start::default());
        }
        let file = folder.join(format!("{}.json", self.tool));
        let start: Start = fs::read(&file)
            .ok()
            .and_then(|text| serde_json::from_slice(&text).ok())
            .with_context(|| {
                format!(
                    "no session started, because {} is not valid. {REBUILD}",
                    file.display()
                )
            })?;
        for path in &start.needs {
            ensure!(
                path.is_file(),
                "no session started, because {} is missing. {REBUILD}",
                path.display()
            );
        }
        if self.tool == "codex" {
            self.link_plugin(&folder.join("codex"), session)?;
        }
        if *session != Session::Check {
            self.link_themes(&start.themes);
        }
        cmd.args(&start.args).envs(&start.env);
        if *session != Session::Worker {
            cmd.args(&start.rules.args).envs(&start.rules.env);
            if !start.rules.text.is_empty() {
                let rules = self.joined_rules(&start.rules.text)?;
                // A JSON string is also a TOML string.
                let rules = serde_json::to_string(&rules)?;
                cmd.arg("-c").arg(format!("developer_instructions={rules}"));
            }
            // The worker skill finds the install with this.
            cmd.env("WORKBENCH_MAIN_CONFIG", self.root().join("config"));
        }
        // The tool has the user's own config folder, so tell hc which core runs this terminal.
        if let Some(socket) = env::var_os("HC_TERMINAL_SOCKET") {
            cmd.env("HC_SOCKET", socket);
        }
        // The skills call scratch, and a worker starts through workbench.
        let mut search = vec![self.root().join("bin")];
        search.extend(env::split_paths(&env::var_os("PATH").unwrap_or_default()));
        cmd.env("PATH", env::join_paths(search)?);
        self.record_start(session)?;
        Ok(start)
    }

    // The tool replaces this process and keeps its ID. So Sources can tell which
    // account a session has, and if it loaded this setup or an older one.
    fn record_start(&self, session: &Session) -> Result<()> {
        let folder = self.root().join("state/workbench/started");
        if *session == Session::Check {
            return paths::check_private_output(&folder);
        }
        paths::create(&folder)?;
        let role = if *session == Session::Main {
            "main"
        } else {
            "worker"
        };
        let id = self.home.file_name().context("no account name")?;
        fs::write(
            folder.join(std::process::id().to_string()),
            format!("{} {role}\n", id.to_string_lossy()),
        )?;
        Ok(())
    }

    // An option replaces the value of config.toml, so keep the text of the user.
    fn joined_rules(&self, rules: &str) -> Result<String> {
        let path = self.config.join("config.toml");
        let config = match fs::read_to_string(&path) {
            Err(err) if err.kind() == ErrorKind::NotFound => String::new(),
            other => other?,
        };
        let own = config
            .parse::<toml::Table>()
            .ok()
            .with_context(|| format!("{} is not valid TOML", path.display()))?
            .get("developer_instructions")
            .and_then(toml::Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_owned();
        Ok(if own.is_empty() || rules.contains(&own) {
            rules.to_owned()
        } else {
            format!("{own}\n\n{rules}")
        })
    }
}
