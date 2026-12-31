//! Who has the account open, so that a removal deletes nothing under a program that runs.

use super::say;
use crate::accounts::Account;
use crate::child;
use anyhow::{Context, Result, ensure};
use rustix::process::{Pid, Signal, geteuid, kill_process, test_kill_process};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use std::{env, fs, thread};

// What has the account open: its own Codex background server, which a removal
// stops, and the programs that the user must close.
#[derive(Default)]
pub(super) struct InUse {
    pub(super) daemons: Vec<Pid>,
    pub(super) users: Vec<String>,
}

impl InUse {
    pub(super) fn check(&self, id: &str) -> Result<()> {
        ensure!(
            self.users.is_empty(),
            "{id} is open in {}. Close it, then try again",
            self.users.join(", ")
        );
        Ok(())
    }
}

impl Account {
    // One list of all open files takes a fraction of a second at any size of the
    // account. Claude Code keeps no file open: it names its process in sessions/,
    // but only after the questions of a first start, so its CLAUDE_CONFIG_DIR
    // counts too.
    pub(super) fn in_use(&self) -> Result<InUse> {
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
        let mut in_use = InUse::default();
        if pids.is_empty() {
            return Ok(in_use);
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
                in_use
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
                in_use.users.push(format!("{name} (pid {pid})"));
            }
        }
        Ok(in_use)
    }

    // Leaves no program in the account, or says which one is there.
    pub(super) fn release(&self, id: &str) -> Result<()> {
        let in_use = self.in_use()?;
        in_use.check(id)?;
        if !in_use.daemons.is_empty() {
            self.stop_daemon(id, &in_use.daemons)?;
        }
        // A session that started just before the marker needs a moment to show.
        thread::sleep(Duration::from_secs(1));
        let in_use = self.in_use()?;
        in_use.check(id)?;
        ensure!(
            in_use.daemons.is_empty(),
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
    let (programs, open) = parse_listing(homes, &String::from_utf8_lossy(&listing.stdout));
    ensure!(
        programs.contains_key(&std::process::id().to_string()),
        "{unknown}"
    );
    Ok((programs, open))
}

fn parse_listing(homes: &[PathBuf], listing: &str) -> (HashMap<String, String>, BTreeSet<String>) {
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
    for line in listing.lines() {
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
    (programs, open)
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

#[cfg(test)]
mod tests {
    use super::parse_listing;

    #[test]
    fn lsof_matches_literal_and_escaped_paths_only_in_the_account() {
        let listing = "p1\nftxt\nn/bin/editor\nf3\nn/h/Søren b/a\np2\nf4\nn/h/S\\xc3\\xb8ren b/b\np3\nf4\nn/h/Søren backup/log\n";
        let (programs, open) = parse_listing(&["/h/Søren b".into()], listing);
        assert_eq!(programs["1"], "/bin/editor");
        assert_eq!(open.into_iter().collect::<Vec<_>>(), ["1", "2"]);
    }
}
