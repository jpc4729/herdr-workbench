//! The command that starts, resumes or forks a session of an account, with its options.

use super::Session;
use crate::accounts::{Account, handoffs, session_id};
use crate::paths;
use crate::{cli, env_set};
use anyhow::{Context, Result, bail, ensure};
use std::ffi::{OsStr, OsString};
use std::path::Path;
use std::process::{Command, Stdio};
use std::{env, fs};

const EDITOR: &str = "workbench-editor";

impl Account {
    // The options that the user wants for each session of this account, as a JSON
    // list in options.json. A file that is not valid starts no session.
    fn start_options(&self) -> Result<Option<Vec<String>>> {
        let path = self.home.join("options.json");
        if paths::private_record(&path)?.is_none() {
            return Ok(None);
        }
        serde_json::from_slice::<Vec<String>>(&fs::read(&path)?)
            .ok()
            .filter(|options| {
                options
                    .iter()
                    .all(|option| !option.is_empty() && !option.contains(char::is_control))
            })
            .with_context(|| {
                format!(
                    "no session started, because {} is not a JSON list of options",
                    path.display()
                )
            })
            .map(Some)
    }

    pub(crate) fn resume(&self, id: impl AsRef<OsStr>) -> Result<Command> {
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

    pub(crate) fn fork(&self, dir: &Path, id: &str) -> Result<Command> {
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

    pub(crate) fn launch(&self) -> Result<Command> {
        self.prepare_launch(Session::Main)
    }

    pub(super) fn prepare_launch(&self, session: Session) -> Result<Command> {
        ensure!(
            cli::on_path(self.tool),
            "install {} and put it on PATH before starting",
            self.tool
        );
        self.verify_identity()?;
        if session == Session::Main {
            handoffs::sweep(self.root());
        }
        let own = self.start_options()?;
        let mut cmd = self.command(self.tool);
        draft_editor(&mut cmd, self.tool, self.root(), |name| env::var_os(name));
        let setup = self.load_setup(&mut cmd, &session)?;
        let options = setup.with_settings(own.as_deref().unwrap_or(&setup.options))?;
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
    let program = root.join("bin").join(EDITOR);
    if !program.is_file() {
        return;
    }
    // The tools split the value at spaces, and the default root on macOS has one. Then the name
    // is enough, because load_setup puts this folder first on the PATH of the session.
    let plain = program
        .to_str()
        .is_some_and(|path| !path.contains(|c: char| c.is_whitespace() || "'\"\\$`".contains(c)));
    let editor = if plain {
        program.as_os_str()
    } else {
        OsStr::new(EDITOR)
    };
    let first = if tool == "agy" { "EDITOR" } else { "VISUAL" };
    for name in ["VISUAL", "EDITOR"] {
        let old = format!("WORKBENCH_USER_{name}");
        let own = match var(name) {
            // A session inside a session, maybe of another tool: `old` has the user's own
            // editor, and Account::command took it out.
            Some(value) if value == program || value == EDITOR => var(&old),
            value if name == first => value,
            _ => continue,
        };
        match own {
            Some(own) => cmd.env(old, own),
            None => cmd.env_remove(old),
        };
    }
    cmd.env(first, editor);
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

#[cfg(test)]
mod tests {
    use super::{EDITOR, draft_editor};
    use std::collections::BTreeMap;
    use std::ffi::OsStr;
    use std::fs;
    use std::path::Path;
    use std::process::Command;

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
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path();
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
        // The tools split a path with a space, so there they get only the name.
        let spaced = base.join("with space");
        for had in [
            &[("VISUAL", "vim")][..],
            &[("VISUAL", EDITOR), ("WORKBENCH_USER_VISUAL", "vim")],
        ] {
            assert_eq!(
                editors("claude", &spaced, had),
                want(&[
                    ("VISUAL", Some(EDITOR)),
                    ("WORKBENCH_USER_VISUAL", Some("vim"))
                ])
            );
        }
    }
}
