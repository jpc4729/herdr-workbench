//! Log out and verify that the account no longer has a login.

use super::say;
use crate::accounts::Account;
use crate::cli;
use anyhow::{Result, ensure};
use std::path::{Path, PathBuf};
use std::process::{ExitCode, Stdio};

impl Account {
    // The names of the Keychain items that Claude Code has for its config folder.
    fn keychain_items(&self) -> Result<Vec<String>> {
        if self.tool != "claude" || !cli::on_path("security") {
            return Ok(Vec::new());
        }
        let out = self
            .command("python3")
            .args(["-IS", "-c"])
            .arg("import hashlib, os, sys; print(hashlib.sha256(os.fsencode(sys.argv[1])).hexdigest()[:8])")
            .arg(&self.config)
            .output()?;
        let key = String::from_utf8(out.stdout)?.trim().to_owned();
        ensure!(
            key.len() == 8,
            "cannot name the Keychain items of the login"
        );
        Ok(vec![
            format!("Claude Code-credentials-{key}"),
            format!("Claude Code-credentials-{key}-overflow-a"),
            format!("Claude Code-credentials-{key}-overflow-b"),
            format!("Claude Code-{key}"),
        ])
    }

    // It asks only if the item exists and never reads a login. 44 means no such
    // item, and 37 and 50 that the private home has no keychain.
    fn has_item(&self, item: &str) -> Result<bool> {
        let status = self
            .command("security")
            .args(["find-generic-password", "-s", item])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()?;
        Ok(!matches!(status.code(), Some(37 | 44 | 50)))
    }

    fn login_file(&self) -> PathBuf {
        self.config.join(if self.tool == "claude" {
            ".credentials.json"
        } else {
            "auth.json"
        })
    }

    fn logged_out(&self, dir: &Path) -> Result<bool> {
        if self.login_file().symlink_metadata().is_ok() {
            return Ok(false);
        }
        for item in self.keychain_items()? {
            if self.has_item(&item)? {
                return Ok(false);
            }
        }
        Ok(!cli::on_path(self.tool) || self.login_status(dir)? == ExitCode::from(3))
    }

    pub(super) fn log_out(&self, dir: &Path, id: &str) -> Result<()> {
        if self.logged_out(dir)? {
            return Ok(());
        }
        say(&format!("Logging {id} out…"));
        if cli::on_path(self.tool) {
            let mut cmd = self.command(self.tool);
            if self.tool == "claude" {
                cmd.arg("auth");
            }
            // The check below decides, not the exit code.
            cmd.arg("logout")
                .current_dir(&self.home)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .status()?;
        }
        // Claude Code can leave the parts of a large login. With the main item,
        // which is first, its logout failed.
        let items = self.keychain_items()?;
        if let Some(main) = items.first()
            && !self.has_item(main)?
        {
            for item in &items {
                self.command("security")
                    .args(["delete-generic-password", "-s", item])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()?;
            }
        }
        ensure!(
            self.logged_out(dir)?,
            "the login of {id} is still there, and its folder is as it was"
        );
        Ok(())
    }
}
