//! Remove an account: its login, and its session history on request.
//!
//! Two private files in the account folder keep the state of a removal. `.removing`
//! has the answer about the history on its first line and the email on its second.
//! `.removed` marks an account that is logged out and keeps its history, and has
//! the email. No session starts while either exists, and a removal that stopped
//! goes on with the answer it has.
//!
//! Workbench never logs Antigravity or Grok out. It removes an account of these only
//! if the first sign-in never finished and its folder has no login and no session.

use super::{
    Account, Accounts, PENDING, READY, REMOVED, REMOVING, handoffs, parse, private_file,
    remove_marker, template,
};
use crate::{child, cli, paths};
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{FlockOperation, flock};
use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
use signal_hook::flag;
use std::ffi::OsStr;
use std::io::{self, ErrorKind, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::{ExitCode, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::{env, fs};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum History {
    Keep,
    Delete,
}

impl History {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "keep" => Some(Self::Keep),
            "delete" => Some(Self::Delete),
            _ => None,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Keep => "keep",
            Self::Delete => "delete",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum State {
    Ready,
    Pending,
    Removing(History),
    Removed,
}

impl State {
    fn name(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::Pending => "pending",
            Self::Removing(_) => "removing",
            Self::Removed => "removed",
        }
    }
}

// The window that reads the output can close. The removal goes on without it.
pub(super) fn say(text: &str) {
    let _ = writeln!(io::stdout(), "{text}");
}

fn warn(text: &str) {
    let _ = writeln!(io::stderr(), "workbench: {text}");
}

fn count(folder: &Path, depth: u8, matches: &dyn Fn(&str) -> bool) -> usize {
    let Ok(entries) = fs::read_dir(folder) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() && depth > 0 => count(&entry.path(), depth - 1, matches),
            Ok(kind) if kind.is_file() && depth == 0 => {
                usize::from(entry.file_name().to_str().is_some_and(matches))
            }
            _ => 0,
        })
        .sum()
}

// The first file at or below `path` that `matches`. A folder that cannot be read is an
// error, because it can have anything.
fn find(path: &Path, matches: &dyn Fn(&OsStr) -> bool) -> Result<Option<PathBuf>> {
    let info = match path.symlink_metadata() {
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        info => info.with_context(|| format!("cannot read {}", path.display()))?,
    };
    if !info.is_dir() {
        let found = path.file_name().is_some_and(matches);
        return Ok(found.then(|| path.to_owned()));
    }
    for entry in fs::read_dir(path).with_context(|| format!("cannot read {}", path.display()))? {
        if let Some(found) = find(&entry?.path(), matches)? {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

impl Accounts {
    // Each account that is not ready: its ID, status, email and number of sessions.
    pub fn list_not_ready(&self, dir: &Path) -> Result<ExitCode> {
        let folder = self.root.join("accounts");
        if !paths::directory_exists(&folder)? {
            return Ok(ExitCode::SUCCESS);
        }
        let mut ids: Vec<_> = fs::read_dir(folder)?
            .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
            .filter(|id| parse(id).is_some())
            .collect();
        ids.sort_by(|a, b| parse(a).cmp(&parse(b)));
        for id in ids {
            let Ok(account) = self.validated(&id) else {
                continue;
            };
            let Ok(state) = account.state() else {
                continue;
            };
            if state == State::Ready {
                continue;
            }
            say(&format!(
                "{id}\t{}\t{}\t{}",
                state.name(),
                account.email(dir),
                account.sessions()
            ));
        }
        Ok(ExitCode::SUCCESS)
    }

    // Accounts waits on this lock to show a removal that an earlier window started.
    // It is outside the account folder, where the wait would show as a program that
    // has the account open.
    fn lock_removal(&self, id: &str) -> Result<fs::File> {
        let path = paths::state(&self.root, "removals")?.join(format!("{id}.lock"));
        if paths::private_record(&path)?.is_none() {
            private_file(&path)?;
        }
        let file = fs::File::open(&path)?;
        flock(&file, FlockOperation::LockExclusive).context("cannot lock the removal")?;
        Ok(file)
    }

    fn removable(&self, id: &str) -> Result<Account> {
        let account = self.validated(id)?;
        if account.linked {
            return Ok(account);
        }
        // agy can only log out of the keyring that it shares with your personal
        // login, and Workbench has not verified how Grok logs out.
        if !account.logs_out() {
            ensure!(
                account.home.join(READY).symlink_metadata().is_err()
                    && matches!(
                        account.state()?,
                        State::Pending | State::Removing(History::Delete)
                    ),
                "Workbench can remove only Claude Code and Codex accounts, and others whose first sign-in did not finish"
            );
            account.check_nothing_to_lose(id)?;
        }
        Ok(account)
    }

    // One line: the ID, status, email, number of sessions, size, the answers it
    // takes (or the one that a stopped removal has) and the programs to close.
    pub fn show_removal(&self, dir: &Path, id: &str) -> Result<ExitCode> {
        let account = self.removable(id)?;
        let state = account.state()?;
        if account.linked {
            // The folder is the user's, so there is nothing to delete or to close.
            say(&format!(
                "{id}\t{}\t{}\t{}\t\tunlink\t",
                state.name(),
                account.email(dir),
                account.sessions(),
            ));
            return Ok(ExitCode::SUCCESS);
        }
        let in_use = account.in_use()?;
        say(&format!(
            "{id}\t{}\t{}\t{}\t{}\t{}\t{}",
            state.name(),
            account.email(dir),
            account.sessions(),
            account.size(),
            account
                .answers(state)
                .into_iter()
                .map(History::name)
                .collect::<Vec<_>>()
                .join(","),
            in_use.users.join(", "),
        ));
        Ok(ExitCode::SUCCESS)
    }

    pub fn remove(&self, dir: &Path, id: &str, history: Option<History>) -> Result<ExitCode> {
        let account = self.removable(id)?;
        if account.linked {
            ensure!(
                history != Some(History::Delete),
                "Workbench does not delete {}, because it is your own folder",
                account.config.display()
            );
            return self.unlink(dir, id, &account);
        }
        let state = account.state()?;
        let email = account.email(dir);
        let mut facts = vec![format!("sessions: {}", account.sessions()), account.size()];
        if !email.is_empty() {
            facts.insert(0, email.clone());
        }
        facts.retain(|fact| !fact.is_empty());
        say(&format!("{id} ({})", facts.join(", ")));
        // A reconnect that stopped at its very end can leave a login.
        if (state, history) == (State::Removed, Some(History::Keep))
            && !account.home.join(READY).try_exists()?
        {
            say(&format!(
                "{id} is already removed, and its history is kept."
            ));
            return Ok(ExitCode::SUCCESS);
        }
        ensure!(
            history != Some(History::Keep) || account.logs_out(),
            "{id} has no history to keep. Remove it with --history delete"
        );
        account.in_use()?.check(id)?;
        let what = account.deletes();
        let history = if let State::Removing(saved) = state {
            ensure!(
                history.is_none_or(|answer| answer == saved),
                "its removal already started with --history {}. Finish that with workbench --remove-account {id}",
                saved.name()
            );
            say(&match saved {
                History::Keep => {
                    "Finishing its removal. The history stays on this computer.".to_owned()
                }
                History::Delete => {
                    format!("Finishing its removal. The {what} goes to the Trash.")
                }
            });
            saved
        } else if let Some(answer) = history {
            answer
        } else {
            ensure!(
                io::stdin().is_terminal() || account.logs_out(),
                "nothing was removed. Confirm it with --history delete"
            );
            ensure!(
                io::stdin().is_terminal(),
                "nothing was removed. Say what to do with the history: --history keep or --history delete"
            );
            ask(&account, id, state)?.context("canceled. Nothing was removed")?
        };
        ensure!(
            history == History::Keep || cli::on_path("trash"),
            "its {what} cannot be deleted here, because this system has no trash command"
        );

        let _lock = account.lock_login()?;
        ensure!(
            account.state()? == state,
            "{id} changed in the meantime. Try again"
        );
        let _running = self.lock_removal(id)?;
        // A program that starts here must not run in the account's folder.
        env::set_current_dir("/")?;
        let stopped = Arc::new(AtomicBool::new(false));
        for signal in [SIGINT, SIGHUP, SIGTERM] {
            flag::register(signal, Arc::clone(&stopped))?;
        }
        // The marker comes before the checks, so that no session can start between
        // them. Until the provider's logout starts, a removal that cannot go on
        // takes it back.
        account.write_marker(REMOVING, &format!("{}\n{email}\n", history.name()))?;
        let again =
            format!("the removal is not finished. Try again with workbench --remove-account {id}");
        let checked = account.release(id).and_then(|()| {
            ensure!(!stopped.load(Ordering::Relaxed), "stopped");
            // A sign-in can have ended since the first check.
            account.check_nothing_to_lose(id)
        });
        if let Err(err) = checked {
            if matches!(state, State::Removing(_)) {
                return Err(err.context(again));
            }
            fs::remove_file(account.home.join(REMOVING))?;
            return Err(err.context("nothing was removed"));
        }
        account
            .finish_removal(self, dir, id, history, &email)
            .context(again)?;
        Ok(ExitCode::SUCCESS)
    }

    // Workbench stops using a folder of the user. The login and history stay there.
    // What Workbench kept for the account moves aside, with the user's options.
    fn unlink(&self, dir: &Path, id: &str, account: &Account) -> Result<ExitCode> {
        let _login = account.lock_login()?;
        let _running = self.lock_removal(id)?;
        self.forget(dir, id);
        account.unlink_plugin()?;
        let folder = self.root.join("state/workbench/removals");
        let mut kept = folder.join(id);
        let mut number = 0;
        while kept.symlink_metadata().is_ok() {
            number += 1;
            kept = folder.join(format!("{id}.{number}"));
        }
        fs::rename(&account.home, &kept)?;
        say(&format!(
            "Workbench no longer uses {}. Its login and history are unchanged.",
            account.config.display()
        ));
        Ok(ExitCode::SUCCESS)
    }

    // No window can resume a session of an account that is gone.
    fn forget(&self, dir: &Path, id: &str) {
        let forgotten = child("python3")
            .arg("-IS")
            .arg(dir.join("workbench-recovery.py"))
            .args(["forget", id])
            .stdin(Stdio::null())
            .status();
        if !forgotten.is_ok_and(|status| status.success()) {
            warn(&format!("could not clear the recovery records of {id}"));
        }
        // Spaces keeps the recently closed sessions, and only an open window can clear them.
        let _ = child("herdr-app")
            .env("HERDR_APP_HOME", self.root.join("herdr-app"))
            .arg("do")
            .arg(format!("workbench-spaces.forget:{id}"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

// None on Cancel and at the end of the input.
fn ask(account: &Account, id: &str, state: State) -> Result<Option<History>> {
    let answers = account.answers(state);
    let what = account.deletes();
    let keep = answers.contains(&History::Keep);
    if keep {
        say("Keep the session history, so that you can reconnect this account later?");
        say("  k  Keep history (default)");
    } else if account.logs_out() {
        say(&format!("Delete the session history of {id}?"));
    } else {
        say(&format!(
            "Remove {id}? Its sign-in did not finish. Workbench logs nothing out."
        ));
    }
    if answers.contains(&History::Delete) {
        say(&format!("  d  Delete {what}: it goes to the Trash"));
    } else {
        say(&format!(
            "  Its {what} cannot be deleted here, because this system has no trash command."
        ));
    }
    say("  c  Cancel");
    loop {
        print!("> ");
        io::stdout().flush()?;
        let mut line = String::new();
        if io::stdin().read_line(&mut line)? == 0 {
            return Ok(None);
        }
        let answer = match line.trim().to_ascii_lowercase().as_str() {
            "" | "k" | "keep" => Some(History::Keep),
            "d" | "delete" => Some(History::Delete),
            "c" | "cancel" => return Ok(None),
            _ => None,
        };
        if let Some(answer) = answer.filter(|answer| answers.contains(answer)) {
            return Ok(Some(answer));
        }
        if !keep && line.trim().is_empty() {
            return Ok(None);
        }
    }
}

impl Account {
    fn state(&self) -> Result<State> {
        let removing = self.home.join(REMOVING);
        if paths::private_record(&removing)?.is_some() {
            let text = fs::read_to_string(&removing)?;
            let saved = text.lines().next().and_then(History::parse);
            return Ok(State::Removing(saved.with_context(|| {
                format!("invalid record {}", removing.display())
            })?));
        }
        if self.home.join(PENDING).try_exists()? && !self.home.join(READY).try_exists()? {
            return Ok(State::Pending);
        }
        if paths::private_record(&self.home.join(REMOVED))?.is_some() {
            return Ok(State::Removed);
        }
        Ok(if self.home.join(READY).try_exists()? {
            State::Ready
        } else {
            State::Pending
        })
    }

    fn answers(&self, state: State) -> Vec<History> {
        let trash = cli::on_path("trash").then_some(History::Delete);
        match state {
            State::Removing(saved) => vec![saved],
            State::Ready | State::Pending if self.logs_out() => {
                [History::Keep].into_iter().chain(trash).collect()
            }
            _ => trash.into_iter().collect(),
        }
    }

    fn logs_out(&self) -> bool {
        matches!(self.tool, "claude" | "codex")
    }

    // What a removal can move to the Trash, as the user sees it.
    fn deletes(&self) -> &'static str {
        if self.logs_out() { "history" } else { "folder" }
    }

    // A login can be there when only the check after it failed, and a session of an
    // earlier use. The tools write other files, such as logs, at any start.
    fn check_nothing_to_lose(&self, id: &str) -> Result<()> {
        let sessions: &[&str] = match self.tool {
            "agy" => &[
                "antigravity-cli/conversations",
                "antigravity-cli/brain",
                "antigravity-cli/implicit",
                "antigravity-cli/conversation_summaries.db",
                "antigravity-cli/history.jsonl",
            ],
            "grok" => &[
                "sessions",
                "agent-host/sessions",
                "agent-host-daemon/sessions",
            ],
            _ => return Ok(()),
        };
        let mut found = find(&self.home, &template::is_login)?;
        for place in sessions {
            found = found.or(find(&self.config.join(place), &|_| true)?);
        }
        if let Some(found) = found {
            bail!(
                "{id} stays, because {} can be a login or session history. If you do not need it, move {} to the Trash yourself",
                found.display(),
                self.home.display()
            );
        }
        Ok(())
    }

    // Its first sign-in did not finish, and it has no session, as an import can have.
    pub(super) fn never_used(&self) -> bool {
        matches!(self.state(), Ok(State::Pending))
            && self.home.join(REMOVED).symlink_metadata().is_err()
            && self.sessions() == 0
    }

    pub(super) fn check_not_removed(&self, id: &str) -> Result<()> {
        // A link or a file of another owner also stops here.
        ensure!(
            self.home.join(REMOVING).symlink_metadata().is_err(),
            "the removal of {id} is not finished. Finish it with workbench --remove-account {id}"
        );
        ensure!(
            self.home.join(REMOVED).symlink_metadata().is_err(),
            "{id} was removed, and its history is kept. Connect it again with workbench --relogin {id}"
        );
        Ok(())
    }

    fn write_marker(&self, name: &str, text: &str) -> Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(self.home.join("tmp"))?;
        file.write_all(text.as_bytes())?;
        file.persist(self.home.join(name))?;
        Ok(())
    }

    // A logout can delete the email, so a removal keeps it for the list.
    fn email(&self, dir: &Path) -> String {
        let current = if self.tool == "claude" {
            fs::read(self.claude_state())
                .ok()
                .and_then(|text| serde_json::from_slice::<serde_json::Value>(&text).ok())
                .and_then(|value| Some(value["oauthAccount"]["emailAddress"].as_str()?.to_owned()))
        } else {
            self.limits(dir, "accounts")
                .stderr(Stdio::null())
                .output()
                .ok()
                .and_then(|out| {
                    let text = String::from_utf8(out.stdout).ok()?;
                    Some(text.lines().next()?.split('\t').nth(3)?.to_owned())
                })
        };
        let line = |name: &str, line| {
            let text = fs::read_to_string(self.home.join(name)).ok()?;
            Some(text.lines().nth(line)?.to_owned())
        };
        let known = |email: &String| !email.trim().is_empty();
        current
            .filter(known)
            .or_else(|| line(REMOVING, 1).filter(known))
            .or_else(|| line(REMOVED, 1).filter(known))
            .unwrap_or_default()
            .chars()
            .filter(|c| !c.is_control())
            .collect()
    }

    fn sessions(&self) -> usize {
        let config = &self.config;
        if self.tool == "claude" {
            return count(&config.join("projects"), 1, &|name| {
                name.ends_with(".jsonl")
            });
        }
        let rollout = |name: &str| name.starts_with("rollout-") && name.ends_with(".jsonl");
        // Codex files a session under its year, month and day, and an archived one in one folder.
        count(&config.join("sessions"), 3, &rollout)
            + count(&config.join("archived_sessions"), 0, &rollout)
    }

    fn size(&self) -> String {
        let kilobytes = child("du")
            .arg("-sk")
            .arg(&self.home)
            .stderr(Stdio::null())
            .output()
            .ok()
            .and_then(|out| {
                let text = String::from_utf8_lossy(&out.stdout).into_owned();
                text.split_whitespace().next()?.parse::<u32>().ok()
            });
        match kilobytes.map(|size| (size, f64::from(size))) {
            None => String::new(),
            Some((size, kb)) if size >= 1 << 20 => format!("{:.1} GB", kb / f64::from(1 << 20)),
            Some((size, kb)) if size >= 1 << 10 => format!("{:.0} MB", kb / 1024.0),
            Some((size, _)) => format!("{size} KB"),
        }
    }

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

    fn log_out(&self, dir: &Path, id: &str) -> Result<()> {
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

    fn finish_removal(
        &self,
        accounts: &Accounts,
        dir: &Path,
        id: &str,
        history: History,
        email: &str,
    ) -> Result<()> {
        if self.logs_out() {
            self.log_out(dir, id)?;
        }
        if let Err(err) = self.clear_usage(dir, id) {
            warn(&format!("{err:#}"));
        }
        accounts.forget(dir, id);

        let removing = self.home.join(REMOVING);
        if history == History::Keep {
            for name in [READY, PENDING] {
                remove_marker(&self.home.join(name))?;
            }
            // The answer goes last, so a removal that stops here can go on.
            self.write_marker(REMOVED, &format!("removed\n{email}\n"))?;
            fs::remove_file(removing)?;
            say(&format!(
                "{id} is removed, and its history is kept. Connect it again with workbench --relogin {id}"
            ));
            return Ok(());
        }
        // A program that still runs there could make the folder again.
        let in_use = self.in_use()?;
        in_use.check(id)?;
        ensure!(
            in_use.daemons.is_empty(),
            "{id} is open in its background server"
        );
        self.validate()?;
        if let Err(err) = handoffs::forget(&accounts.root, id) {
            warn(&format!("could not delete the handoffs of {id}: {err:#}"));
        }
        say(&format!("Moving {} to the Trash…", self.home.display()));
        child("trash")
            .arg(&self.home)
            .stdin(Stdio::null())
            .status()?;
        if self.home.symlink_metadata().is_ok() {
            bail!("could not move {} to the Trash", self.home.display());
        }
        say(&if self.logs_out() {
            format!("{id} is removed.")
        } else {
            format!("{id} is removed. Nothing was logged out.")
        });
        Ok(())
    }
}
