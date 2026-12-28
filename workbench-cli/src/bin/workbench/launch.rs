use crate::{
    Workbench,
    accounts::{Account, Session},
    child, cli, env_set, exec, paths,
    picker::Selection,
};
use anyhow::{Context, Result, bail, ensure};
use std::ffi::OsStr;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::{env, fs};

impl Workbench {
    fn enter(&self, folder: &Path, cmd: Option<Command>) -> Result<ExitCode> {
        env::set_current_dir(folder)
            .with_context(|| format!("cannot enter {}", folder.display()))?;
        // Only the opt-in shell wrapper has a private return directory.
        if let Some(output) = env::var_os("WORKBENCH_CD_FILE") {
            let path = Path::new(&output);
            let dir = path.parent().context("invalid folder destination")?;
            ensure!(
                dir.parent() == Some(&self.accounts.root)
                    && dir
                        .file_name()
                        .is_some_and(|s| s.as_encoded_bytes().starts_with(b".workbench-cd."))
                    && path.ends_with("folder"),
                "invalid folder destination"
            );
            paths::private_dir(dir)?;
            fs::OpenOptions::new()
                .mode(0o600)
                .create_new(true)
                .write(true)
                .open(path)
                .and_then(|mut file| file.write_all(folder.as_os_str().as_encoded_bytes()))
                .map_err(|_| anyhow::anyhow!("cannot save the selected folder"))?;
            if cmd.is_none() {
                return Ok(ExitCode::SUCCESS);
            }
        }
        let mut cmd = cmd.unwrap_or_else(|| {
            let shell = env::var_os("SHELL")
                .filter(|v| !v.is_empty())
                .unwrap_or_else(|| "zsh".into());
            child(shell)
        });
        exec(cmd.env("PWD", folder))
    }

    fn start(&self, folder: &Path, profile: &str) -> Result<ExitCode> {
        self.enter(folder, Some(self.accounts.get(profile)?.launch()?))
    }

    pub fn open(&self, row: Selection) -> Result<ExitCode> {
        let folder = Path::new(&row.folder);
        match row.key.as_str() {
            "ctrl-t" => return self.enter(folder, None),
            "ctrl-g" => return self.start(folder, "codex-default"),
            "" => {}
            _ => bail!("unknown picker key"),
        }
        match row.kind.as_str() {
            "n" => return exec(&mut self.accounts.get(&row.target)?.launch()?),
            "p" | "c" => return self.start(folder, &row.pick),
            "s" => return focus(self, &row.target),
            _ => {}
        }
        let owner = self.accounts.get(&row.owner)?;
        let cmd = match (row.kind.as_str(), owner.tool) {
            ("x", "codex") | ("a", "agy") => owner.resume(&row.target)?,
            ("r", "claude") => {
                let id = Path::new(&row.target)
                    .file_stem()
                    .context("missing transcript id")?;
                if row.fixed && row.pick.starts_with("claude-") && row.pick != row.owner {
                    let cmd = self.accounts.get(&row.pick)?.resume(id)?;
                    if !self
                        .data("copy")
                        .args([&row.target, &row.pick])
                        .status()?
                        .success()
                    {
                        return Ok(ExitCode::FAILURE);
                    }
                    cmd
                } else {
                    owner.resume(id)?
                }
            }
            _ => bail!("session owner does not match the provider"),
        };
        self.enter(folder, Some(cmd))
    }
}

impl Account {
    pub fn resume(&self, id: impl AsRef<OsStr>) -> Result<Command> {
        let flag = match self.tool {
            "claude" | "grok" => "--resume",
            "codex" => "resume",
            "agy" => "--conversation",
            _ => bail!("unsupported recovery provider"),
        };
        let mut cmd = self.launch()?;
        cmd.arg(flag).arg(id);
        Ok(cmd)
    }

    pub fn launch(&self) -> Result<Command> {
        ensure!(
            cli::installed(self.tool),
            "install {} and put it on PATH before starting",
            self.tool
        );
        self.verify_identity()?;
        let own = self.start_options()?;
        let mut cmd = self.command(self.tool);
        let shared = self.load_setup(&mut cmd, &Session::Main)?;
        let options = own.unwrap_or(shared);
        if self.tool == "codex" {
            codex_options(&mut cmd, &options);
        }
        cmd.args(options);
        Ok(cmd)
    }
}

fn codex_options(cmd: &mut Command, options: &[String]) {
    if env_set("HERDR_ENV") || env_set("HC_TERMINAL_ID") {
        cmd.arg("--no-daemon");
    }
    // A saved session can override the approval setting in config.toml. The
    // options of the user replace this one, because they can set it too.
    if options.is_empty() {
        cmd.arg("--ask-for-approval=on-request");
    }
}

fn focus(workbench: &Workbench, target: &str) -> Result<ExitCode> {
    let mut cmd = if env_set("HERDR_ENV") {
        let mut cmd = child("herdr");
        cmd.args(["agent", "focus", target]);
        cmd
    } else if env_set("HC_TERMINAL_ID") {
        let mut cmd = workbench.command("herdr-app");
        cmd.args(["do", "pane.focus", "--terminal", target]);
        cmd
    } else {
        bail!("go to an open session from inside herdr");
    };
    exec(cmd.stdout(Stdio::null()))
}
