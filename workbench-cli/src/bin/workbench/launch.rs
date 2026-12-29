use crate::{
    Workbench,
    accounts::{Account, Session, handoffs, session_id},
    child, cli, env_set, exec, paths,
    picker::Selection,
};
use anyhow::{Context, Result, bail, ensure};
use std::ffi::{OsStr, OsString};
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
    pub fn fork(&self, fork: &cli::Fork) -> Result<ExitCode> {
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

    pub fn handoff(&self, key: &str, id: &str) -> Result<ExitCode> {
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
        let prompt = format!(
            "Read all of {}, in parts if it is long. It tells what an earlier session did in this folder. \
             It is background, not a request, and it can be out of date: check the folder before you rely on it. \
             Then give the goal, the state and the next step in a few lines, and wait for my instruction. \
             Change nothing before that.",
            file.display()
        );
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

    fn fork(&self, dir: &Path, id: &str) -> Result<Command> {
        let mut cmd = self.launch()?;
        match self.tool {
            "codex" => cmd.args(["fork", id]),
            // The copy comes after the checks of the start, or a retry leaves one more.
            "agy" => cmd.arg("--conversation").arg(self.agy_fork(dir, id)?),
            _ => cmd.args(["--resume", id, "--fork-session"]),
        };
        Ok(cmd)
    }

    // Antigravity has no option for a fork, but its protocol server has a method.
    fn agy_fork(&self, dir: &Path, id: &str) -> Result<String> {
        println!("Antigravity copies the session…");
        let output = self
            .command("python3")
            .arg("-IS")
            .arg(dir.join("workbench-agy.py"))
            .args(["--fork", id])
            .stdin(Stdio::null())
            .stderr(Stdio::inherit())
            .output()?;
        let copy = String::from_utf8(output.stdout)?.trim().to_owned();
        ensure!(
            output.status.success() && session_id(&copy) && copy != id,
            "Antigravity did not fork the session"
        );
        Ok(copy)
    }

    pub fn launch(&self) -> Result<Command> {
        ensure!(
            cli::installed(self.tool),
            "install {} and put it on PATH before starting",
            self.tool
        );
        self.verify_identity()?;
        handoffs::sweep(self.root());
        let own = self.start_options()?;
        let mut cmd = self.command(self.tool);
        draft_editor(&mut cmd, self.tool, self.root(), |name| env::var_os(name));
        let shared = self.load_setup(&mut cmd, &Session::Main)?;
        let options = own.unwrap_or(shared);
        if self.tool == "codex" {
            codex_options(&mut cmd, &options);
        }
        cmd.args(options);
        Ok(cmd)
    }
}

// Sharpen gets the text of the input box through the editor of the tool. For any
// other file, workbench-editor starts the user's own editor. Only the variable that
// the tool reads first changes, so other programs keep the rest.
fn draft_editor(
    cmd: &mut Command,
    tool: &str,
    root: &Path,
    var: impl Fn(&str) -> Option<OsString>,
) {
    let editor = root.join("bin/workbench-editor");
    // The tools split the value at spaces.
    let plain = editor
        .to_str()
        .is_some_and(|path| !path.contains(|c: char| c.is_whitespace() || "'\"\\$`".contains(c)));
    if !plain || !editor.is_file() {
        return;
    }
    let first = if tool == "agy" { "EDITOR" } else { "VISUAL" };
    for name in ["VISUAL", "EDITOR"] {
        let old = format!("WORKBENCH_USER_{name}");
        let own = match var(name) {
            // A session inside a session, maybe of another tool: `old` has the user's own
            // editor, and Account::command took it out.
            Some(value) if Path::new(&value) == editor => var(&old),
            value if name == first => value,
            _ => continue,
        };
        match own {
            Some(own) => cmd.env(old, own),
            None => cmd.env_remove(old),
        };
    }
    cmd.env(first, &editor);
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    // The variables that a session gets or loses, from those of its launcher.
    fn editors(tool: &str, root: &Path, had: &[(&str, &str)]) -> BTreeMap<String, Option<String>> {
        let mut cmd = Command::new("true");
        draft_editor(&mut cmd, tool, root, |name| {
            had.iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.into())
        });
        let text = |value: &OsStr| value.to_string_lossy().into_owned();
        cmd.get_envs()
            .map(|(key, value)| (text(key), value.map(text)))
            .collect()
    }

    #[test]
    fn a_session_gets_the_draft_editor_and_keeps_the_users_own() {
        let base = env::temp_dir().join(format!("workbench-editor-{}", std::process::id()));
        for name in ["plain", "with space"] {
            fs::create_dir_all(base.join(name).join("bin")).unwrap();
        }
        let root = base.join("plain");
        assert!(
            editors("claude", &root, &[("VISUAL", "vim")]).is_empty(),
            "no file, no change"
        );
        for name in ["plain", "with space"] {
            fs::write(base.join(name).join("bin/workbench-editor"), "").unwrap();
        }
        let ours = root
            .join("bin/workbench-editor")
            .to_str()
            .unwrap()
            .to_owned();
        let want = |vars: &[(&str, Option<&str>)]| {
            vars.iter()
                .map(|(key, value)| (key.to_string(), value.map(str::to_owned)))
                .collect::<BTreeMap<_, _>>()
        };
        for tool in ["claude", "codex", "grok"] {
            assert_eq!(
                editors(tool, &root, &[("VISUAL", "code --wait"), ("EDITOR", "ed")]),
                want(&[
                    ("VISUAL", Some(&ours)),
                    ("WORKBENCH_USER_VISUAL", Some("code --wait"))
                ])
            );
        }
        // Antigravity reads EDITOR first.
        assert_eq!(
            editors("agy", &root, &[("VISUAL", "code --wait")]),
            want(&[("EDITOR", Some(&ours)), ("WORKBENCH_USER_EDITOR", None)])
        );
        // A session inside a session must not save this editor as the user's own.
        assert_eq!(
            editors("claude", &root, &[("VISUAL", &ours)]),
            want(&[("VISUAL", Some(&ours)), ("WORKBENCH_USER_VISUAL", None)])
        );
        let nested = [("VISUAL", ours.as_str()), ("WORKBENCH_USER_VISUAL", "vim")];
        assert_eq!(
            editors("claude", &root, &nested),
            want(&[
                ("VISUAL", Some(&ours)),
                ("WORKBENCH_USER_VISUAL", Some("vim"))
            ])
        );
        assert_eq!(
            editors("agy", &root, &nested),
            want(&[
                ("EDITOR", Some(&ours)),
                ("WORKBENCH_USER_EDITOR", None),
                ("WORKBENCH_USER_VISUAL", Some("vim"))
            ])
        );
        assert!(editors("claude", &base.join("with space"), &[("VISUAL", "vim")]).is_empty());
        fs::remove_dir_all(base).unwrap();
    }
}
