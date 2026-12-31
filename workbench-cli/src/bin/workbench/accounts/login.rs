//! Sign in to an account, and check who is signed in.

use super::{
    Account, Accounts, PENDING, READY, REMOVED, REMOVING, TOOLS, private_file, remove_marker,
    template::Template, valid_name,
};
use crate::{cli, paths, wait_for_enter};
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{FlockOperation, flock};
use std::io::{self, ErrorKind, Read, Seek, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::path::Path;
use std::process::{ExitCode, Stdio};
use std::time::{Duration, Instant};
use std::{fs, thread};

pub(super) const AGY_STATUS_LIMIT: u64 = 16 * 1024;

pub(super) fn agy_email(value: &str) -> bool {
    value.split_once('@').is_some_and(|(user, domain)| {
        !user.is_empty() && !domain.is_empty() && !domain.contains('@')
    }) && !value.contains(|c: char| c.is_whitespace() || c.is_control())
}

impl Accounts {
    pub(crate) fn relogin(&self, dir: &Path, id: &str) -> Result<ExitCode> {
        let account = self.validated(id)?;
        let _login = account.lock_login()?;
        let pending = account.home.join(PENDING);
        let removed = account.home.join(REMOVED);
        if account.home.join(REMOVING).symlink_metadata().is_ok() {
            account.check_not_removed(id)?;
        }
        let ready = account.home.join(READY);
        let was_removed = paths::private_record(&removed)?.is_some();
        // An earlier Workbench left no marker after a first sign-in that did not finish.
        if (was_removed || !ready.try_exists()?) && !pending.try_exists()? {
            private_file(&pending)?;
        }
        // The account stays removed until its tool is logged in again.
        if was_removed {
            remove_marker(&ready)?;
        }
        if let Some(info) = paths::private_record(&pending)? {
            ensure!(info.len() == 0, "invalid pending login marker for {id}");
        }
        let first = !ready.try_exists()?;
        if !first {
            self.registered(id)?.relogin(dir, id)?;
        } else {
            confirm_login(account.tool)?;
            account.first_login(dir)?;
        }
        // Search keeps the hidden history while the account has a removal marker.
        fs::remove_file(pending)?;
        remove_marker(&removed)?;
        let complete = !first || account.install_plugins();
        println!("Connected {id}.");
        if !complete {
            wait_for_enter()?;
        }
        Ok(ExitCode::SUCCESS)
    }

    // The first account without a name whose sign-in did not finish. It keeps its ID, because
    // workers need the default one. An import stays out: its history can be of another login.
    fn unfinished(&self, tool: &str) -> Option<String> {
        (0..=u32::MAX)
            .map(|number| numbered(tool, number))
            .take_while(|id| {
                let home = self.root.join("accounts").join(id);
                home.symlink_metadata().is_ok()
            })
            .find(|id| {
                self.validated(id).is_ok_and(|account| {
                    // The lock is taken while another sign-in is open.
                    account.never_used() && account.lock_login().is_ok()
                })
            })
    }

    pub(crate) fn connect(&self, dir: &Path, tool: &str, name: Option<&str>) -> Result<ExitCode> {
        let tool = TOOLS
            .into_iter()
            .find(|name| *name == tool)
            .context("--connect takes claude, codex, agy or grok")?;
        if let Some(name) = name {
            ensure!(valid_name(tool, name), "invalid {tool} account name");
        } else if let Some(id) = self.unfinished(tool) {
            println!(
                "The sign-in of {id} did not finish, so this goes on with it. Its settings are in {}",
                self.validated(&id)?.config.display()
            );
            return self
                .relogin(dir, &id)
                .with_context(|| format!("retry with workbench --relogin {id}"));
        }
        confirm_login(tool)?;
        let folder = self.root.join("accounts");
        paths::create(&folder)?;
        if let Some(name) = name {
            let id = format!("{tool}-{name}");
            for entry in fs::read_dir(&folder)? {
                let entry = entry?;
                let used = entry.file_name().eq_ignore_ascii_case(&id);
                ensure!(
                    !used || !entry.path().join(REMOVED).try_exists()?,
                    "{id} was removed. Connect it again with workbench --relogin {id}"
                );
                ensure!(
                    !used || !entry.path().join(REMOVING).try_exists()?,
                    "the removal of {id} is not finished. Finish it with workbench --remove-account {id}"
                );
                ensure!(!used, "{id} already exists");
            }
        }
        let template = Template::choose(&self.root, tool)?;
        // The new directory reserves this ID even if a second login starts
        // concurrently. A cancelled provider can leave credentials behind.
        for number in 0..=u32::MAX {
            let id = if let Some(name) = name {
                format!("{tool}-{name}")
            } else {
                numbered(tool, number)
            };
            let home = folder.join(&id);
            if let Err(err) = fs::DirBuilder::new().mode(0o700).create(&home) {
                if err.kind() == ErrorKind::AlreadyExists {
                    // Another command took the name while the question was open.
                    ensure!(name.is_none(), "{id} already exists");
                    continue;
                }
                return Err(err.into());
            }
            let account = Account::at(tool, home)?;
            let _login = account.lock_login()?;
            if let Err(err) = account.create_home(template.as_ref()) {
                // No login ran, so the folder has only what this command put in it.
                let _ = fs::remove_dir_all(&account.home);
                return Err(err);
            }
            let pending = account.home.join(PENDING);
            private_file(&pending)?;
            account
                .first_login(dir)
                .with_context(|| format!("retry with workbench --relogin {id}"))?;
            fs::remove_file(pending)?;
            let complete = account.install_plugins();
            println!("Connected {id}.");
            if !complete {
                wait_for_enter()?;
            }
            return Ok(ExitCode::SUCCESS);
        }
        bail!("no account ID available")
    }
}

fn numbered(tool: &str, number: u32) -> String {
    if number == 0 {
        format!("{tool}-default")
    } else {
        format!("{tool}-{number}")
    }
}

fn confirm_login(tool: &str) -> Result<()> {
    ensure!(
        cli::on_path(tool),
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

impl Account {
    // The directory stays in place while the provider replaces credential files.
    pub(super) fn lock_login(&self) -> Result<fs::File> {
        let directory = fs::File::open(&self.home)?;
        match flock(&directory, FlockOperation::NonBlockingLockExclusive) {
            Ok(()) => Ok(directory),
            Err(rustix::io::Errno::WOULDBLOCK) => bail!(
                "a login or a removal of this account is still open. Close it, then try again"
            ),
            Err(err) => Err(err).context("cannot lock the account"),
        }
    }

    fn first_login(&self, dir: &Path) -> Result<()> {
        // A sign-in that stopped after the login leaves it here, and that one can go on. A login
        // that an empty profile has too is the one of the system keyring.
        if self.tool == "agy" && !matches!(self.agy_status(), Ok(None)) {
            let folder = self.home.parent().context("no accounts folder")?;
            let id = self.home.file_name().context("no account name")?;
            // The lock of the login covers this name too, so a folder there is from a check that was killed.
            let name = format!(".empty-{}", id.to_string_lossy());
            let _ = fs::remove_dir_all(folder.join(&name));
            let empty = tempfile::Builder::new()
                .prefix(&name)
                .rand_bytes(0)
                .permissions(fs::Permissions::from_mode(0o700))
                .tempdir_in(folder)?;
            let profile = Self::at(self.tool, empty.path().to_owned())?;
            profile.create_home(None)?;
            ensure!(
                profile.agy_status()?.is_none(),
                "agy found an existing login in a new profile. Check your system keyring."
            );
        }
        let identity = self.login(dir)?;
        let mut ready = private_file(&self.home.join(READY))?;
        if let Some(identity) = identity {
            ready.write_all(identity.as_bytes())?;
        }
        Ok(())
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
        let pending = self.home.join(PENDING);
        if !pending.try_exists()? {
            private_file(&pending)?;
        }
        if let Some(identity) = self.login(dir)? {
            self.check_identity(&identity)?;
        }
        self.clear_usage(dir, id)
    }

    // The next refresh must not show the usage of the previous login.
    pub(super) fn clear_usage(&self, dir: &Path, id: &str) -> Result<()> {
        if self.tool == "claude" {
            remove_marker(&self.home.join(".cache/workbench").join(id))?;
        } else {
            ensure!(
                self.limits(dir, "clear").status()?.success(),
                "could not clear previous usage for {id}"
            );
        }
        Ok(())
    }

    // Some versions can reuse the system keyring despite a private home.
    // A successful status alone cannot identify which account would run.
    pub(super) fn agy_status(&self) -> Result<Option<String>> {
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

    pub(super) fn agy_identity(&self) -> Result<String> {
        self.agy_status()?.context("agy is not signed in")
    }

    pub(crate) fn verify_identity(&self) -> Result<()> {
        if self.tool == "agy" {
            self.check_identity(&self.agy_identity()?)?;
        }
        Ok(())
    }

    pub(super) fn check_identity(&self, identity: &str) -> Result<()> {
        ensure!(
            identity == fs::read_to_string(self.home.join(READY))?,
            "agy is signed in to a different account. Check the login before continuing."
        );
        Ok(())
    }

    pub(super) fn login_status(&self, dir: &Path) -> Result<ExitCode> {
        if self.tool == "agy" {
            self.verify_identity()?;
            return Ok(ExitCode::SUCCESS);
        }
        let code = self
            .limits(dir, "login")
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
}
