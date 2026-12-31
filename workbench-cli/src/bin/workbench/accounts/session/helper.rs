//! `workbench --account-helper <account> <action>`: what the other parts of Workbench run
//! with the login of one account. The actions and who calls them:
//!
//! - `check-start` checks launch prerequisites before Start changes a worktree.
//! - `recover ID` resumes a session: workbench-recovery.py, workbench-search and
//!   herdr-app/shared/sessions/search.js.
//! - `export ID` prints a Grok session: workbench-search and workbench-handoff.py.
//! - `sharpen ARGS` rewrites a prompt: workbench-sharpen.py.
//! - `mcp ARGS` and `app-server` read and change the MCP servers: workbench-mcp.py.
//! - `herd ARGS` starts a worker or a reviewer: herdr-core/templates, for the skill's herd.py.
//! - `sessions FOLDERS` lists the sessions of Codex and Antigravity: workbench-sessions.zsh.
//! - `status` tells if the account is signed in: herdr-app/mods/accounts/model.js.
//! - `read` prints the saved limits, and `refresh` gets new ones: workbench-usage.zsh.
//! - `accounts` prints the email and the plan: workbench-accounts.zsh.

use super::Session;
use crate::accounts::{Account, session_id};
use crate::{exec, paths};
use anyhow::{Result, bail, ensure};
use std::os::unix::fs::DirBuilderExt;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::{env, fs};

// Claude Code answers this itself and asks no model. The limits hold if that changes,
// and no MCP server starts.
pub(in crate::accounts) const CLAUDE_USAGE: [&str; 12] = [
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

pub(in crate::accounts) fn checks_start(args: &[String]) -> bool {
    args == ["check-start"]
}

impl Account {
    // A request to workbench-limits.py for this account.
    pub(in crate::accounts) fn limits(&self, dir: &Path, action: &str) -> Command {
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

    pub(crate) fn helper(&self, dir: &Path, args: &[String]) -> Result<ExitCode> {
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
                let config = self.root().join("config");
                paths::directory_exists(&config.join("herdr-core/templates"))?;
                cmd.env("WORKBENCH_HERD_CONFIG", config);
                if self.tool == "claude" {
                    cmd.env("HERD_WORKER", "1");
                }
                // Codex takes these options before and after its resume command.
                let setup = self.load_setup(&mut cmd, &Session::Worker)?;
                exec(cmd.args(setup.with_settings(args)?))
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
            _ if checks_start(args) => {
                self.prepare_launch(Session::Check)?;
                Ok(ExitCode::SUCCESS)
            }
            // For herd.py, before it opens the session of a worker again.
            Some((action, [])) if action == "ready" => {
                self.verify_identity()?;
                Ok(ExitCode::SUCCESS)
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
