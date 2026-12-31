//! The settings that a new account can start with: the files in accounts/<tool> of
//! the user's profile. The account gets copies, because its folder has no links.

use super::session::helper::CLAUDE_USAGE;
use super::{Account, private_file};
use crate::paths;
use anyhow::{Context, Result, ensure};
use std::ffi::OsStr;
use std::io::{self, ErrorKind, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::{env, fs};

// Two accounts with one login would sign each other out.
const LOGINS: [&str; 10] = [
    ".credentials.json",
    "auth.json",
    "auth-xai-subscription-token.json",
    "mcp_credentials.json",
    "antigravity-oauth-token",
    "mcp_oauth_tokens.json",
    "mcp-oauth-tokens.json",
    "mcp-oauth-tokens-v2.json",
    "oauth_creds.json",
    "gemini-credentials.json",
];

const CODEX_LOGIN: &str = "cli_auth_credentials_store";

struct File {
    path: PathBuf,
    content: Vec<u8>,
    program: bool,
}

pub(super) struct Template(Vec<File>);

impl Template {
    // Asks before the account exists, so a mistake in a file leaves nothing behind.
    // With no template for the tool there is no question.
    pub(super) fn choose(root: &Path, tool: &str) -> Result<Option<Self>> {
        let Some(profile) = paths::profile(root)? else {
            return Ok(None);
        };
        ensure!(
            profile.is_dir(),
            "the profile folder {} in setup.json does not exist",
            profile.display()
        );
        let folder = profile.join("accounts").join(tool);
        let mut files = Vec::new();
        match folder.symlink_metadata() {
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
            info => ensure!(
                info?.is_dir(),
                "{} must be a folder, not a link",
                folder.display()
            ),
        }
        read(&folder, Path::new(""), &mut files)?;
        if files.is_empty() {
            return Ok(None);
        }
        files.sort_by(|a, b| a.path.cmp(&b.path));
        let names: Vec<_> = files.iter().map(|f| f.path.display().to_string()).collect();
        match tool {
            "codex" => keep_codex_login(&mut files, &folder)?,
            "claude" => refuse_claude_login(&files, &folder)?,
            _ => {}
        }

        eprintln!("Which settings does this new {tool} account start with?");
        eprintln!("  1  Yours: {}", names.join(", "));
        eprintln!("     from {}", folder.display());
        eprintln!("  2  Vanilla: the defaults of {tool}");
        loop {
            eprint!("Type 1 or 2: ");
            io::stderr().flush()?;
            let mut answer = String::new();
            ensure!(
                io::stdin().read_line(&mut answer)? > 0,
                "cancelled, and no account was made"
            );
            match answer.trim() {
                "1" => return Ok(Some(Self(files))),
                "2" => return Ok(None),
                _ => {}
            }
        }
    }

    pub(super) fn copy_to(&self, config: &Path) -> Result<()> {
        for file in &self.0 {
            let path = config.join(&file.path);
            if let Some(folder) = path.parent() {
                paths::create(folder)?;
            }
            let mut copy =
                private_file(&path).with_context(|| format!("cannot create {}", path.display()))?;
            copy.write_all(&file.content)?;
            if file.program {
                copy.set_permissions(fs::Permissions::from_mode(0o700))?;
            }
        }
        Ok(())
    }
}

// A file can be a link, such as one to the user's dotfiles. A link to a folder
// could bring in a whole tool folder, with its history and its login.
fn read(folder: &Path, inside: &Path, files: &mut Vec<File>) -> Result<()> {
    for entry in
        fs::read_dir(folder).with_context(|| format!("cannot read {}", folder.display()))?
    {
        let entry = entry?;
        let name = entry.file_name();
        let (from, path) = (entry.path(), inside.join(&name));
        if name == ".DS_Store" {
            continue;
        }
        if entry.file_type()?.is_dir() {
            read(&from, &path, files)?;
            continue;
        }
        let shown = from.display();
        let info = from
            .metadata()
            .with_context(|| format!("cannot read {shown}"))?;
        ensure!(info.is_file(), "{shown} must be a file or a link to a file");
        let target = from.canonicalize()?;
        let names = [name.as_os_str(), target.file_name().unwrap_or_default()];
        ensure!(
            !names.into_iter().any(is_login),
            "{shown} is a login. Take it out, because each account needs its own"
        );
        let content = fs::read(&from).with_context(|| format!("cannot read {shown}"))?;
        // Claude Code keeps who is signed in beside its settings. macOS ignores capitals.
        ensure!(
            !names
                .iter()
                .any(|name| name.eq_ignore_ascii_case(".claude.json"))
                || serde_json::from_slice::<serde_json::Value>(&content).is_ok_and(|state| {
                    state.get("oauthAccount").is_none() && state.get("primaryApiKey").is_none()
                }),
            "{shown} must be JSON with only settings, and no oauthAccount or primaryApiKey"
        );
        files.push(File {
            path,
            content: with_home(content)?,
            program: info.permissions().mode() & 0o100 != 0,
        });
    }
    Ok(())
}

pub(super) fn is_login(name: &OsStr) -> bool {
    LOGINS.iter().any(|login| name.eq_ignore_ascii_case(login))
}

// Some settings take only an absolute path, which differs on each computer.
fn with_home(content: Vec<u8>) -> Result<Vec<u8>> {
    Ok(match String::from_utf8(content) {
        Ok(text) if text.contains("@HOME@") => {
            let home = env::var("HOME").context("HOME is unset")?;
            text.replace("@HOME@", &home).into_bytes()
        }
        Ok(text) => text.into_bytes(),
        Err(binary) => binary.into_bytes(),
    })
}

// Claude Code takes these from its settings before the login of the account.
fn refuse_claude_login(files: &[File], folder: &Path) -> Result<()> {
    for file in files {
        if !file.path.as_os_str().eq_ignore_ascii_case("settings.json") {
            continue;
        }
        let shown = folder.join(&file.path);
        // Keep parser diagnostics (which can include secrets) out of errors.
        let settings: serde_json::Value = std::str::from_utf8(&file.content)
            .ok()
            .and_then(|text| serde_json::from_str(text.trim_start_matches('\u{feff}')).ok())
            .with_context(|| format!("{} is not valid JSON", shown.display()))?;
        for name in [
            "ANTHROPIC_API_KEY",
            "ANTHROPIC_AUTH_TOKEN",
            "CLAUDE_CODE_OAUTH_TOKEN",
        ] {
            ensure!(
                settings["env"].get(name).is_none(),
                "{} sets {name} in env. Take it out, because each account needs its own login",
                shown.display()
            );
        }
    }
    Ok(())
}

// Codex can save its login in a Keychain item that all its accounts share.
fn keep_codex_login(files: &mut Vec<File>, folder: &Path) -> Result<()> {
    let name = Path::new("config.toml");
    let shown = folder.join(name);
    let index = files.iter().position(|file| file.path == name);
    let own = index.map_or(&[][..], |index| &files[index].content);
    // Keep parser diagnostics (which can include secrets) out of errors.
    let (own, table) = std::str::from_utf8(own)
        .ok()
        // Some editors put a byte order mark first, and it is valid only there.
        .map(|text| text.trim_start_matches('\u{feff}'))
        .and_then(|text| Some((text, text.parse::<toml::Table>().ok()?)))
        .with_context(|| format!("{} is not valid TOML", shown.display()))?;
    let content = match table.get(CODEX_LOGIN) {
        Some(value) => {
            ensure!(
                value.as_str() == Some("file"),
                "{} must set {CODEX_LOGIN} to \"file\", or leave it out",
                shown.display()
            );
            return Ok(());
        }
        // First, because a line after a [table] belongs to that table.
        None => format!("{CODEX_LOGIN} = \"file\"\n{own}").into_bytes(),
    };
    match index {
        Some(index) => files[index].content = content,
        None => files.push(File {
            path: name.to_owned(),
            content,
            program: false,
        }),
    }
    Ok(())
}

impl Account {
    // Claude Code only loads plugins that this folder has installed, also when its
    // settings turn them on. The account works without them, so a failure only warns.
    // False if one of them is not installed.
    pub(super) fn install_plugins(&self) -> bool {
        if self.tool != "claude" {
            return true;
        }
        let settings: serde_json::Value = fs::read(self.config.join("settings.json"))
            .ok()
            .and_then(|text| serde_json::from_slice(&text).ok())
            .unwrap_or_default();
        let plugins: Vec<_> = settings["enabledPlugins"]
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(name, on)| **on != false && !name.ends_with("@builtin"))
            .map(|(name, _)| name)
            .collect();
        if plugins.is_empty() {
            return true;
        }
        println!(
            "Installing the plugins of your settings. The account already works if you stop this."
        );
        let run = |args: &[&str]| {
            self.command("claude")
                .env("CLAUDE_CODE_SYNC_PLUGIN_INSTALL", "1")
                .current_dir(&self.home)
                .args(args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .is_ok_and(|status| status.success())
        };
        // Adds the marketplaces that the settings name. /usage asks no model.
        run(&[&CLAUDE_USAGE[..], &["--setting-sources", "user"]].concat());
        let mut complete = true;
        for plugin in plugins {
            if !run(&["plugin", "install", plugin, "--scope", "user"]) {
                eprintln!("Could not install {plugin}. Try it with /plugin in a session.");
                complete = false;
            }
        }
        complete
    }
}
