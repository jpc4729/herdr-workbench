// Remove an account: its login, and its session history on request.
//
// Two private files in the account folder keep the state of a removal. `.removing`
// has the answer about the history on its first line and the email on its second.
// `.removed` marks an account that is logged out and keeps its history, and has
// the email. No session starts while either exists, and a removal that stopped
// goes on with the answer it has.

use super::{Account, Accounts, handoffs, parse, private_file, remove_marker};
use crate::{child, cli, paths};
use anyhow::{Context, Result, bail, ensure};
use rustix::fs::{FlockOperation, flock};
use rustix::process::{Pid, Signal, geteuid, kill_process, test_kill_process};
use signal_hook::consts::{SIGHUP, SIGINT, SIGTERM};
use signal_hook::flag;
use std::collections::{BTreeSet, HashMap};
use std::io::{self, IsTerminal, Write};
use std::path::{Path, PathBuf};
use std::process::{ExitCode, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use std::{env, fs, thread};

pub const REMOVING: &str = ".removing";
pub const REMOVED: &str = ".removed";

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

// What has the account open: its own Codex background server, which a removal
// stops, and the programs that the user must close.
#[derive(Default)]
struct Usage {
    daemons: Vec<Pid>,
    users: Vec<String>,
}

// The window that reads the output can close. The removal goes on without it.
fn say(text: &str) {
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
            // A first login without a name leaves no marker, and has no retry.
            let Ok(state) = account.state() else {
                continue;
            };
            if state == State::Ready
                || state == State::Pending && !account.home.join(".pending").try_exists()?
            {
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
        ensure!(
            matches!(account.tool, "claude" | "codex"),
            "Workbench can remove only Claude Code and Codex accounts"
        );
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
        let usage = account.usage()?;
        say(&format!(
            "{id}\t{}\t{}\t{}\t{}\t{}\t{}",
            state.name(),
            account.email(dir),
            account.sessions(),
            account.size(),
            answers(state)
                .into_iter()
                .map(History::name)
                .collect::<Vec<_>>()
                .join(","),
            usage.users.join(", "),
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
            && !account.home.join(".ready").try_exists()?
        {
            say(&format!(
                "{id} is already removed, and its history is kept."
            ));
            return Ok(ExitCode::SUCCESS);
        }
        account.usage()?.check(id)?;
        let history = if let State::Removing(saved) = state {
            ensure!(
                history.is_none_or(|answer| answer == saved),
                "its removal already started with --history {}. Finish that with workbench --remove-account {id}",
                saved.name()
            );
            say(match saved {
                History::Keep => "Finishing its removal. The history stays on this computer.",
                History::Delete => "Finishing its removal. The history goes to the Trash.",
            });
            saved
        } else if let Some(answer) = history {
            answer
        } else {
            ensure!(
                io::stdin().is_terminal(),
                "nothing was removed. Say what to do with the history: --history keep or --history delete"
            );
            ask(id, state)?.context("canceled. Nothing was removed")?
        };
        ensure!(
            history == History::Keep || cli::installed("trash"),
            "its history cannot be deleted here, because this system has no trash command"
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
            Ok(())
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

fn answers(state: State) -> Vec<History> {
    let trash = cli::installed("trash").then_some(History::Delete);
    match state {
        State::Removing(saved) => vec![saved],
        State::Removed => trash.into_iter().collect(),
        State::Ready | State::Pending => [History::Keep].into_iter().chain(trash).collect(),
    }
}

// None on Cancel and at the end of the input.
fn ask(id: &str, state: State) -> Result<Option<History>> {
    let answers = answers(state);
    let keep = answers.contains(&History::Keep);
    if keep {
        say("Keep the session history, so that you can reconnect this account later?");
        say("  k  Keep history (default)");
    } else {
        say(&format!("Delete the session history of {id}?"));
    }
    if answers.contains(&History::Delete) {
        say("  d  Delete history: it goes to the Trash");
    } else {
        say("  Its history cannot be deleted here, because this system has no trash command.");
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

impl Usage {
    fn check(&self, id: &str) -> Result<()> {
        ensure!(
            self.users.is_empty(),
            "{id} is open in {}. Close it, then try again",
            self.users.join(", ")
        );
        Ok(())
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
        if self.home.join(".pending").try_exists()? && !self.home.join(".ready").try_exists()? {
            return Ok(State::Pending);
        }
        if paths::private_record(&self.home.join(REMOVED))?.is_some() {
            return Ok(State::Removed);
        }
        Ok(if self.home.join(".ready").try_exists()? {
            State::Ready
        } else {
            State::Pending
        })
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

    // One list of all open files takes a fraction of a second at any size of the
    // account. Claude Code keeps no file open: it names its process in sessions/,
    // but only after the questions of a first start, so its CLAUDE_CONFIG_DIR
    // counts too.
    fn usage(&self) -> Result<Usage> {
        let own = std::process::id().to_string();
        let homes = [self.home.clone(), self.home.canonicalize()?];
        let (programs, open) = open_files(&homes)?;
        let (mut claude, mut sessions) = (BTreeSet::new(), BTreeSet::new());
        if self.tool == "claude" {
            claude.extend(
                programs
                    .iter()
                    .filter(|(_, program)| program.contains("claude"))
                    .map(|(pid, _)| pid.clone()),
            );
            // A number that no process has makes ps show nothing at all.
            sessions.extend(
                fs::read_dir(self.config.join("sessions"))
                    .into_iter()
                    .flatten()
                    .filter_map(|entry| {
                        let name = entry.ok()?.file_name().into_string().ok()?;
                        let pid = name.strip_suffix(".json")?;
                        programs.contains_key(pid).then(|| pid.to_owned())
                    }),
            );
        }
        let mut pids: BTreeSet<_> = &open | &claude;
        pids.extend(sessions.iter().cloned());
        pids.remove(&own);
        let mut usage = Usage::default();
        if pids.is_empty() {
            return Ok(usage);
        }
        let list: Vec<_> = pids.into_iter().collect();
        let processes = child("ps")
            .args(["eww", "-o", "pid=,command=", "-p", &list.join(",")])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .context("cannot tell if the account is in use, because ps failed")?;
        let user = env::var("HOME").unwrap_or_default();
        let packages = self.config.join("packages");
        for line in String::from_utf8_lossy(&processes.stdout).lines() {
            let Some((pid, command)) = line.trim().split_once(' ') else {
                continue;
            };
            // Only the start of a program's path, one of these folders, can have a space.
            let mut command = command.trim();
            for folder in homes
                .iter()
                .filter_map(|home| home.to_str())
                .chain([&*user])
            {
                command = command.strip_prefix(folder).unwrap_or(command);
            }
            let (program, rest) = command.split_once(' ').unwrap_or((command, ""));
            let path = programs.get(pid).map_or("", String::as_str);
            let own_package = [&packages, &homes[1].join(".codex/packages")]
                .iter()
                .any(|folder| Path::new(path).starts_with(folder));
            if self.tool == "codex" && own_package && rest.starts_with("app-server ") {
                usage
                    .daemons
                    .extend(pid.parse().ok().and_then(Pid::from_raw));
                continue;
            }
            let configured = homes.iter().any(|home| {
                format!("{command} ")
                    .contains(&format!(" CLAUDE_CONFIG_DIR={}/.claude ", home.display()))
            });
            if open.contains(pid)
                || sessions.contains(pid) && (claude.contains(pid) || program.contains("claude"))
                || claude.contains(pid) && configured
            {
                let name = program.rsplit('/').next().unwrap_or(program);
                usage.users.push(format!("{name} (pid {pid})"));
            }
        }
        Ok(usage)
    }

    // Leaves no program in the account, or says which one is there.
    fn release(&self, id: &str) -> Result<()> {
        let usage = self.usage()?;
        usage.check(id)?;
        if !usage.daemons.is_empty() {
            self.stop_daemon(id, &usage.daemons)?;
        }
        // A session that started just before the marker needs a moment to show.
        thread::sleep(Duration::from_secs(1));
        let usage = self.usage()?;
        usage.check(id)?;
        ensure!(
            usage.daemons.is_empty(),
            "{id} is open in its background server. Close it, then try again"
        );
        Ok(())
    }

    // `daemon stop` ends the server and leaves its updater, which ends on a plain
    // kill. The updater can take a few seconds to cancel an update.
    fn stop_daemon(&self, id: &str, pids: &[Pid]) -> Result<()> {
        say(&format!("Stopping the background server of {id}…"));
        let out = self
            .command("codex")
            .args(["app-server", "daemon", "stop"])
            .stdin(Stdio::null())
            .output()?;
        ensure!(
            out.status.success(),
            "could not stop the background server of {id}: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        );
        for pid in pids {
            let _ = kill_process(*pid, Signal::TERM);
        }
        for _ in 0..50 {
            if pids.iter().all(|pid| test_kill_process(*pid).is_err()) {
                break;
            }
            thread::sleep(Duration::from_millis(200));
        }
        Ok(())
    }

    // The names of the Keychain items that Claude Code has for its config folder.
    fn keychain_items(&self) -> Result<Vec<String>> {
        if self.tool != "claude" || !cli::installed("security") {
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
        Ok(!cli::installed(self.tool) || self.login_status(dir)? == ExitCode::from(3))
    }

    fn log_out(&self, dir: &Path, id: &str) -> Result<()> {
        if self.logged_out(dir)? {
            return Ok(());
        }
        say(&format!("Logging {id} out…"));
        if cli::installed(self.tool) {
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
        self.log_out(dir, id)?;
        if let Err(err) = self.clear_usage(dir, id) {
            warn(&format!("{err:#}"));
        }
        accounts.forget(dir, id);

        let removing = self.home.join(REMOVING);
        if history == History::Keep {
            for name in [".ready", ".pending"] {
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
        let usage = self.usage()?;
        usage.check(id)?;
        ensure!(
            usage.daemons.is_empty(),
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
        say(&format!("{id} is removed."));
        Ok(())
    }
}

// The program of each process of the user, and the processes with an open file
// in one of the folders.
fn open_files(homes: &[PathBuf]) -> Result<(HashMap<String, String>, BTreeSet<String>)> {
    let uid = geteuid().as_raw().to_string();
    let unknown = "cannot tell if the account is in use, because lsof is missing or failed";
    let listing = child("lsof")
        .args(["-nPw", "-u", &uid, "-Ffn"])
        .current_dir("/")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .context(unknown)?;
    // lsof can escape a letter outside ASCII, depending on the locale.
    let folders: Vec<_> = homes
        .iter()
        .filter_map(|home| home.to_str())
        .flat_map(|home| [format!("{home}/"), escaped(home) + "/"])
        .collect();
    let inside = |path: &str| {
        let path = format!("{path}/");
        folders.iter().any(|folder| path.starts_with(folder))
    };
    let (mut pid, mut descriptor) = (String::new(), String::new());
    let mut programs = HashMap::new();
    let mut open = BTreeSet::new();
    for line in String::from_utf8_lossy(&listing.stdout).lines() {
        let Some((kind, value)) = line.split_at_checked(1) else {
            continue;
        };
        match kind {
            "p" => value.clone_into(&mut pid),
            "f" => value.clone_into(&mut descriptor),
            "n" => {
                if descriptor == "txt" {
                    programs
                        .entry(pid.clone())
                        .or_insert_with(|| value.to_owned());
                }
                if inside(value) {
                    open.insert(pid.clone());
                }
            }
            _ => {}
        }
    }
    ensure!(
        programs.contains_key(&std::process::id().to_string()),
        "{unknown}"
    );
    Ok((programs, open))
}

fn escaped(path: &str) -> String {
    path.bytes()
        .map(|byte| {
            if byte.is_ascii() {
                char::from(byte).to_string()
            } else {
                format!("\\x{byte:02x}")
            }
        })
        .collect()
}

#[test]
fn lsof_can_escape_letters_outside_ascii() {
    assert_eq!(escaped("/h/Søren b"), "/h/S\\xc3\\xb8ren b");
}
