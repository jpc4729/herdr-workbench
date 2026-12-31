//! The picker: the list of repositories and sessions in fzf, and the row that the user selects.

mod bindings;
pub(super) mod logos;

use crate::Workbench;
use anyhow::{Context, Result, bail, ensure};
use rustix::process::{Pid, Signal, kill_process, kill_process_group};
use signal_hook::consts::{SIGCHLD, SIGHUP, SIGINT, SIGTERM};
use signal_hook::flag::register_conditional_default;
use signal_hook::iterator::Signals;
use std::ffi::OsString;
use std::io::{self, IsTerminal};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, ExitCode, Stdio};
use std::sync::atomic::AtomicBool;
use std::time::Duration;
use std::{env, fs, thread};

#[derive(Debug)]
pub(super) struct Selection {
    pub(super) key: String,
    pub(super) kind: String,
    pub(super) target: String,
    pub(super) folder: String,
    pub(super) owner: String,
    pub(super) pick: String,
    pub(super) fixed: bool,
}

impl Workbench {
    pub(super) fn pick(&self, query: Option<&str>, chosen: Option<&str>) -> Result<ExitCode> {
        let (layout, info) = match query {
            None => ("here".to_owned(), String::new()),
            Some("") if !has_checkout(&self.accounts.projects, 3) => {
                ("here".to_owned(), String::new())
            }
            Some(_) => layout()?,
        };
        ensure!(
            !self.accounts.ids.is_empty(),
            "connect an account with workbench --connect claude, codex, agy or grok"
        );
        let Some(row) = pick(self, &layout, query.unwrap_or_default(), &info, chosen)? else {
            return Ok(ExitCode::FAILURE);
        };
        self.open(row, chosen)
    }
}

// The row of workbench --here for the saved session target, from the lines of
// workbench --list sessions: kind, target, tool, profile, age, folder and title.
// The folder of the line keeps the logical path of the shell.
pub(super) fn saved(sessions: &[u8], target: &str, chosen: &str, tool: &str) -> Option<Selection> {
    sessions.split(|b| *b == b'\n').find_map(|line| {
        let fields: Vec<_> = std::str::from_utf8(line).ok()?.split('\t').collect();
        let [kind, found, _, owner, _, folder, _] = fields[..] else {
            return None;
        };
        // Claude can transfer a session. Other providers require its owner.
        let account = if tool == "claude" {
            kind == "r"
        } else {
            owner == chosen
        };
        (found == target && account).then(|| Selection {
            key: String::new(),
            kind: kind.to_owned(),
            target: found.to_owned(),
            folder: folder.to_owned(),
            owner: owner.to_owned(),
            pick: chosen.to_owned(),
            fixed: true,
        })
    })
}

fn has_checkout(root: &Path, depth: u8) -> bool {
    !root.is_symlink()
        && root.read_dir().is_ok_and(|entries| {
            entries.flatten().any(|entry| {
                !entry.file_name().as_encoded_bytes().starts_with(b".")
                    && entry.file_type().is_ok_and(|kind| kind.is_dir())
                    && (depth == 1 || has_checkout(&entry.path(), depth - 1))
            })
        })
}

fn pick(
    workbench: &Workbench,
    layout: &str,
    query: &str,
    info: &str,
    chosen: Option<&str>,
) -> Result<Option<Selection>> {
    let interrupts = [SIGINT, SIGHUP, SIGTERM];
    let mut signals = Signals::new(interrupts.into_iter().chain([SIGCHLD]))?;
    // The snapshot can include private prompts and account data.
    let workspace = tempfile::Builder::new()
        .prefix("workbench.")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(workbench.accounts.root.join("tmp"))?;
    let tmp = workspace.path();
    if let Some(id) = chosen {
        ensure!(
            workbench.accounts.ids.lines().any(|name| name == id),
            "unavailable account {id}"
        );
        fs::write(tmp.join("fixed"), id)?;
    }
    let result = run(workbench, tmp, layout, query, info, &mut signals);
    if tmp.join("job").try_exists()? {
        let status = workbench
            .command("zsh")
            .arg("-f")
            .arg(tmp.join("ctl"))
            .arg("cleanup")
            .status()?;
        ensure!(status.success(), "cannot stop the limits refresh");
    }
    workspace
        .close()
        .context("cannot remove the picker directory")?;
    // Dropping Signals leaves the handlers installed. Let an interrupt stop
    // workbench during the transcript copy or any other work before exec.
    static ALWAYS: AtomicBool = AtomicBool::new(true);
    for signal in interrupts {
        register_conditional_default(signal, &ALWAYS)?;
    }
    if signals.pending().any(|sig| sig != SIGCHLD) {
        return Ok(None);
    }
    result
}

// The view of the list and the facts of each branch, from the environment.
fn layout() -> Result<(String, String)> {
    let layout = env::var("WORKBENCH_LAYOUT")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "tree".to_owned());
    ensure!(
        matches!(layout.as_str(), "tree" | "flat"),
        "WORKBENCH_LAYOUT is tree or flat, not {layout}"
    );
    let info = env::var("WORKBENCH_BRANCH_INFO").unwrap_or_default();
    let fields: Vec<_> = info.split_ascii_whitespace().collect();
    let bad: Vec<_> = fields
        .iter()
        .copied()
        .filter(|v| !matches!(*v, "base" | "merged" | "pr"))
        .collect();
    ensure!(
        bad.is_empty(),
        "WORKBENCH_BRANCH_INFO takes base, merged and pr, not {}",
        bad.join(" ")
    );
    Ok((layout, fields.join(" ")))
}

enum Stage {
    Prepare,
    Fzf,
}

fn run_child(cmd: &mut Command, signals: &mut Signals, stage: Stage) -> io::Result<Option<i32>> {
    // A supervisor may signal only workbench. Isolate the readers so we can stop
    // them together, but keep fzf in the terminal's foreground group.
    if matches!(stage, Stage::Prepare) {
        cmd.process_group(0).stdin(Stdio::null());
    }
    let mut child = cmd.spawn()?;
    while !signals.wait().any(|sig| sig != SIGCHLD) {
        if let Some(status) = child.try_wait()? {
            return Ok(status.code());
        }
    }

    // Give fzf time to restore the tty. Keep the PID reserved until we
    // have also stopped readers that ignored TERM or were suspended.
    let pid = Pid::from_child(&child);
    let send = |signal| match stage {
        Stage::Prepare => kill_process_group(pid, signal).is_ok(),
        Stage::Fzf => kill_process(pid, signal).is_ok(),
    };
    if send(Signal::TERM) {
        thread::sleep(Duration::from_millis(200));
    }
    if !send(Signal::KILL) {
        child.kill()?;
    }
    child.wait()?;
    Ok(None)
}

fn run(
    workbench: &Workbench,
    tmp: &Path,
    layout: &str,
    query: &str,
    info: &str,
    signals: &mut Signals,
) -> Result<Option<Selection>> {
    // With an initial query, --select-1 needs the complete list.
    let discover = layout != "here" && query.is_empty() && io::stdin().is_terminal();
    let dir = &workbench.dir;
    let mut prepare = workbench.data("prepare");
    if dir.ends_with("workbench-cli/helpers") && dir.join("../Cargo.toml").is_file() {
        prepare.env(
            "WORKBENCH_RENDERER",
            env::current_exe()?.with_file_name("workbench-render"),
        );
    }
    prepare
        .arg(tmp)
        .args([layout, info, if discover { "1" } else { "0" }, query]);
    if run_child(&mut prepare, signals, Stage::Prepare).context("cannot run zsh")? != Some(0) {
        return Ok(None);
    }

    let mut fzf = workbench.command("fzf");
    // Run callbacks directly in fzf's zsh without sourcing .zshenv on every
    // keystroke. Keep custom shells and the private path out of command syntax.
    let ctl = if env::var_os("SHELL").is_none_or(|shell| Path::new(&shell).ends_with("zsh")) {
        fzf.arg("--with-shell=zsh -fc");
        r#"source "$WORKBENCH_TMP/ctl""#
    } else {
        r#"zsh -f "$WORKBENCH_TMP/ctl""#
    };
    if env::var_os("FZF_DEFAULT_OPTS").is_none() {
        fzf.env("FZF_DEFAULT_OPTS", r#"--prompt="❯ ""#);
    }
    fzf.env("WORKBENCH_TMP", tmp).stderr(Stdio::inherit()).args([
        "--layout=reverse",
        "--no-expect",
        "--read0",
        "--ansi",
        "--highlight-line",
        "--delimiter=\t",
        "--with-nth=3",
        "--accept-nth=1,2,4,5",
        "--height=100%",
        "--border=none",
        "--gutter= ",
        "--no-hscroll",
        "--ellipsis=",
        "--color=fg:#cccccc,fg+:#e5e5e5,bg+:#264f78,hl:#dcdcaa,hl+:#fff0ac:bold,query:#e5e5e5",
        "--color=pointer:#bd93f9,prompt:#bd93f9,spinner:#bd93f9,marker:#89d185,info:#9199a6,header:#9199a6,footer:#9199a6",
        "--color=border:#404854,preview-border:#404854,list-border:#404854,header-border:#404854,separator:#404854,scrollbar:#586473",
    ]);
    fzf.arg(format!("--footer={}", read(tmp, "footer")?));
    if tmp.join("job").try_exists()? {
        let mut listen = OsString::from("--listen=");
        listen.push(tmp.join("fzf.sock"));
        fzf.arg(listen);
    }
    if layout == "here" {
        bindings::here(&mut fzf, tmp, ctl)?;
    } else {
        bindings::sessions(&mut fzf, tmp, ctl, layout, query, info)?;
    }
    if logos::write(tmp)? {
        // Append to the discovery guard. A single match can bypass start,
        // so record a successful upload before deleting any terminal images.
        fzf.arg(
            r#"--bind=start:+execute-silent(cat "$WORKBENCH_TMP/logos" >/dev/tty && : >"$WORKBENCH_TMP/logos")"#,
        );
    }
    // A pipe could fill while waiting for fzf to exit.
    let output = tmp.join("selection");
    fzf.stdout(fs::File::create(&output)?);
    let status = run_child(&mut fzf, signals, Stage::Fzf).context("cannot run fzf")?;
    logos::clear(tmp)?;
    selection(tmp, query, status, &fs::read(output)?)
}

fn read(tmp: &Path, name: &str) -> Result<String> {
    let mut value = fs::read_to_string(tmp.join(name))
        .with_context(|| format!("cannot read picker file {name}"))?;
    if value.ends_with('\n') {
        value.pop();
    }
    Ok(value)
}

// The suggested account for a row, as _workbench_chosen shows it in the prompt: the first line
// of the file, unless the folder or one above it has a line with its own.
fn picked(lines: &str, folder: &str) -> String {
    let mut lines = lines.lines();
    let first = lines.next().unwrap_or_default();
    let own: Vec<_> = lines.filter_map(|line| line.split_once('\t')).collect();
    let above = Path::new(folder).ancestors();
    above
        .filter_map(|dir| own.iter().find(|(key, _)| Path::new(key) == dir))
        .map(|(_, id)| *id)
        .next()
        .unwrap_or(first)
        .to_owned()
}

fn selection(
    tmp: &Path,
    query: &str,
    status: Option<i32>,
    output: &[u8],
) -> Result<Option<Selection>> {
    ensure!(
        !tmp.join("render-failed").try_exists()?,
        "workbench-render failed to render the list"
    );
    // Custom bindings can accept a partial stream or the row before a reload.
    if tmp.join("loading").try_exists()? || tmp.join("pending").try_exists()? {
        return Ok(None);
    }
    if status == Some(1) && !query.is_empty() {
        bail!("no match for {query}");
    }
    if status != Some(0) {
        return Ok(None);
    }
    let row = str::from_utf8(output)?.trim_end_matches('\n');
    let (key, row) = match row.split_once('\n') {
        Some((key @ ("ctrl-g" | "ctrl-t"), row)) => (key, row),
        _ => ("", row),
    };
    let fields: Vec<_> = row.split('\t').collect();
    let (kind, target, folder, owner) = match (key, fields.as_slice()) {
        ("", ["n", target]) if !target.is_empty() => ("n", *target, "", ""),
        (_, [kind @ ("c" | "p"), target, folder, owner])
        | ("" | "ctrl-t", [kind @ ("s" | "x" | "a" | "r"), target, folder, owner])
            if !target.is_empty() && !folder.is_empty() =>
        {
            (*kind, *target, *folder, *owner)
        }
        _ => return Ok(None),
    };
    let fixed = tmp.join("fixed").try_exists()?;
    let pick = if fixed {
        read(tmp, "fixed")?
    } else {
        picked(&read(tmp, "pick")?, folder)
    };
    Ok(Some(Selection {
        key: key.into(),
        kind: kind.into(),
        target: target.into(),
        folder: folder.into(),
        owner: owner.into(),
        pick,
        fixed,
    }))
}

#[cfg(test)]
mod tests {
    use super::{picked, saved, selection};
    use std::fs;

    #[test]
    fn session_finds_only_the_entire_target_with_its_owner_and_folder() {
        let sessions =
            b"r\t/h/.claude/projects/-w/abc.jsonl\tclaude\tclaude-default\t5m\t/w/link\tTidy\n\
        x\t0194\tcodex\tcodex-1\t1h\t/w/link\tAudit\n";
        let row = saved(
            sessions,
            "/h/.claude/projects/-w/abc.jsonl",
            "claude-team",
            "claude",
        )
        .unwrap();
        assert_eq!(
            (row.key.as_str(), row.kind.as_str(), row.owner.as_str()),
            ("", "r", "claude-default")
        );
        assert_eq!(
            (row.folder.as_str(), row.pick.as_str()),
            ("/w/link", "claude-team")
        );
        assert!(row.fixed);
        for absent in ["019", "abc", "codex", "", "0194\tcodex", "0194"] {
            assert!(saved(sessions, absent, "claude-team", "claude").is_none());
        }
    }

    #[test]
    fn session_of_both_codex_accounts_goes_to_the_chosen_one() {
        let sessions = b"x\t0194\tcodex\tcodex-default\t1h\t/w\tAudit\n\
        x\t0194\tcodex\tcodex-1\t2h\t/w\tAudit\n";
        for owner in ["codex-default", "codex-1"] {
            assert_eq!(
                saved(sessions, "0194", owner, "codex").unwrap().owner,
                owner
            );
        }
        assert!(saved(sessions, "0194", "codex-2", "codex").is_none());
    }

    #[test]
    fn profile_and_session_rows_keep_their_own_fields_and_actions() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path();
        fs::write(tmp.join("fixed"), "other\n").unwrap();
        let accept = |row: &[u8]| selection(tmp, "", Some(0), row).unwrap();
        let profile = accept(b"n\ttest\n").unwrap();
        assert_eq!(profile.kind, "n");
        assert_eq!(profile.target, "test");
        let saved = accept(b"x\tthread\t/my repo\tcodex-1\n").unwrap();
        assert_eq!(saved.owner, "codex-1");
        assert_eq!(saved.folder, "/my repo");
        assert_eq!(saved.pick, "other");
        assert!(saved.fixed);
        assert!(accept(b"-\t\n").is_none());
        assert!(accept(b"ctrl-g\ns\tpane\t/my repo\t\n").is_none());
        assert!(accept(b"ctrl-t\nn\ttest\n").is_none());
    }

    #[test]
    fn custom_accept_cannot_launch_an_incomplete_or_stale_row() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path();
        fs::write(tmp.join("pick"), "default\n/src/api\tteam\n").unwrap();
        assert_eq!(
            picked("default\n/src/api\tteam", "/src/api/a folder"),
            "team"
        );
        assert_eq!(picked("default\n/src/api\tteam", "/src/api-2"), "default");
        let accept = || selection(tmp, "", Some(0), b"ctrl-t\nc\t/src\t/src\t\n");
        let ready = accept().unwrap().unwrap();
        assert_eq!(ready.key, "ctrl-t");
        assert_eq!(ready.folder, "/src");
        for marker in ["loading", "pending"] {
            fs::write(tmp.join(marker), "").unwrap();
            assert!(accept().unwrap().is_none(), "{marker}");
            fs::remove_file(tmp.join(marker)).unwrap();
        }
        fs::write(tmp.join("render-failed"), "").unwrap();
        assert_eq!(
            accept().unwrap_err().to_string(),
            "workbench-render failed to render the list"
        );
    }
}
