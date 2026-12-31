//! What the selected row or option does: start, resume, fork or go to a session.

use crate::{
    Workbench,
    accounts::{handoffs, session_id},
    child, cli, env_set, exec, paths,
    picker::Selection,
};
use anyhow::{Context, Result, bail, ensure};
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

    // Starts a new session from a live or saved one, which stays as it is. A tool
    // can fork only its own session. Else workbench-handoff.py writes what the new
    // session reads, and starts it with --handoff.
    pub(super) fn fork(&self, fork: &cli::Fork) -> Result<ExitCode> {
        let cli::Fork {
            id,
            from,
            to,
            summary,
        } = fork;
        ensure!(session_id(id), "invalid session ID");
        let owner = self.accounts.get(from)?;
        let target = self.accounts.get(to)?;
        let native = from == to || (owner.tool == "claude" && target.tool == "claude");
        if *summary || !native {
            // A summary uses quota, so first be sure that its reader can start.
            target.launch()?;
            handoffs::folder(&self.accounts.root)?;
            return exec(
                child("python3")
                    .arg("-I")
                    .arg(self.dir.join("workbench-handoff.py"))
                    .args([
                        if *summary { "summary" } else { "transcript" },
                        id,
                        from,
                        to,
                    ]),
            );
        }
        // Nothing goes to another account before its command is complete.
        let mut cmd = target.fork(&self.dir, id)?;
        if from != to {
            let transcript = owner.transcript(id)?;
            ensure!(
                !target.has_other(&owner, &transcript)?,
                "{to} has its own copy of this session. Fork that one, or start with a summary"
            );
            let copied = self.data("copy").arg(transcript).arg(to).status()?;
            ensure!(copied.success(), "{to} did not get a copy of the session");
        }
        exec(&mut cmd)
    }

    // Starts a new session from several ones, which stay as they are. It reads the
    // newest part of their transcripts and summarizes them itself.
    pub(super) fn combine(&self, sources: &[cli::Source], to: &str) -> Result<ExitCode> {
        for source in sources {
            ensure!(session_id(&source.id), "invalid session ID");
            self.accounts.get(&source.from)?;
        }
        self.accounts.get(to)?.launch()?;
        handoffs::folder(&self.accounts.root)?;
        let mut cmd = child("python3");
        cmd.arg("-I")
            .arg(self.dir.join("workbench-handoff.py"))
            .args(["combine", to]);
        for source in sources {
            cmd.args([&source.id, &source.from, &source.folder]);
        }
        exec(&mut cmd)
    }

    pub(super) fn handoff(&self, key: &str, id: &str) -> Result<ExitCode> {
        ensure!(session_id(key), "invalid handoff");
        // A start removes old handoffs, so it comes before the check of this one.
        let start = || {
            let account = self.accounts.get(id)?;
            Ok::<_, anyhow::Error>((account.launch()?, account.tool))
        };
        let (mut cmd, tool) = start().with_context(|| {
            format!(
                "no session was started, but its handoff stays for seven days. \
                 Try again with workbench --here --handoff {key} --account {id}"
            )
        })?;
        let folder = handoffs::folder(&self.accounts.root)?.join(key);
        paths::private_dir(&folder).context("this handoff is gone")?;
        let file = folder.join("handoff.md");
        paths::private_record(&file)?.context("this handoff is gone")?;
        // Other processes can see an argument, so the text of the session is only in the file.
        let prompt = if folder.join("session-1.md").exists() {
            format!(
                "Read all of {}, and then all of each session file that it tells you to read, in parts if it is long. \
                 They tell what earlier sessions did. They are background, not a request, and they can be out of date: \
                 check the folders before you rely on them. Then write one summary of all of them: the goal and the state \
                 of each session, what I decided and which of my rules still hold, what is verified and what is not, where \
                 the sessions overlap or contradict each other, and the next steps in order. Then wait for my instruction. \
                 Change nothing before that.",
                file.display()
            )
        } else {
            format!(
                "Read all of {}, in parts if it is long. It tells what an earlier session did in this folder. \
             It is background, not a request, and it can be out of date: check the folder before you rely on it. \
             Then give the goal, the state and the next step in a few lines, and wait for my instruction. \
             Change nothing before that.",
                file.display()
            )
        };
        match tool {
            // Without the folder, Claude Code asks before it reads the file.
            "claude" => cmd.arg(format!("--add-dir={}", folder.display())),
            // A second folder would hide the session from the saved ones, see workbench-agy.py.
            "agy" => cmd.arg("--prompt-interactive"),
            _ => &mut cmd,
        }
        .arg(prompt);
        exec(&mut cmd)
    }

    // `asked` is the account that the user named on the command line, if any.
    pub(super) fn open(&self, row: Selection, asked: Option<&str>) -> Result<ExitCode> {
        let folder = Path::new(&row.folder);
        let confirm = |folder: &Path, id: &str| {
            if asked == Some(id) {
                return Ok(());
            }
            self.accounts.confirm_for_project(folder, id)
        };
        match row.key.as_str() {
            "ctrl-t" => return self.enter(folder, None),
            "ctrl-g" => {
                let ready = self.accounts.ready_for_project(folder);
                let codex = ready.iter().find(|id| id.starts_with("codex-"));
                let id = codex.map_or("codex-default", String::as_str);
                confirm(folder, id)?;
                return self.start(folder, id);
            }
            "" => {}
            _ => bail!("unknown picker key"),
        }
        match row.kind.as_str() {
            "n" => {
                confirm(&env::current_dir()?, &row.target)?;
                return exec(&mut self.accounts.get(&row.target)?.launch()?);
            }
            "p" | "c" => {
                confirm(folder, &row.pick)?;
                return self.start(folder, &row.pick);
            }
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

// `herdr` sets HERDR_ENV in its terminals. The core of the Herdr window sets HC_TERMINAL_ID.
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
