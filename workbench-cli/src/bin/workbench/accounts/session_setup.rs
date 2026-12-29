//! The rules, skills and roles of Workbench sessions. workbench-setup.py builds
//! them in <root>/setup, with the start options of each tool in <tool>.json.
//! A tool gives no error when one of its files is missing, so a start checks them.

use super::Account;
use crate::paths;
use anyhow::{Context, Result, ensure};
use rustix::fs::{FlockOperation, flock};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::os::unix::fs::{DirBuilderExt, symlink};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::{env, fs};

#[derive(Default, Deserialize)]
struct Start {
    args: Vec<String>,
    rules: Rules,
    needs: Vec<PathBuf>,
    // From options.json of the profile, for each account without its own.
    #[serde(default)]
    options: Vec<String>,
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
    fn link_plugin(&self, target: &Path) -> Result<()> {
        let link = self.plugin_link();
        match fs::read_link(&link) {
            Ok(found) if found == target => return Ok(()),
            // An install that is gone left it.
            Ok(found) if found.is_absolute() && !found.exists() => fs::remove_file(&link)?,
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

    pub fn unlink_plugin(&self) -> Result<()> {
        let link = self.plugin_link();
        if self.tool == "codex"
            && fs::read_link(&link).is_ok_and(|found| found == self.root().join("setup/codex"))
        {
            fs::remove_file(link)?;
        }
        Ok(())
    }

    // Adds the setup to a start of the tool, and gives the options of the profile. Only a build that is not installed can start plain.
    pub fn load_setup(&self, cmd: &mut Command, session: &Session) -> Result<Vec<String>> {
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
            return Ok(Vec::new());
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
            self.link_plugin(&folder.join("codex"))?;
        }
        cmd.args(&start.args);
        if *session == Session::Main {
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
        Ok(start.options)
    }

    // The tool replaces this process and keeps its ID. So Sources can tell which
    // account a session has, and if it loaded this setup or an older one.
    fn record_start(&self, session: &Session) -> Result<()> {
        let folder = self.root().join("state/workbench/started");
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
