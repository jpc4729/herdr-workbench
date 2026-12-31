//! Build provider commands without inheriting another account's credentials or Workbench paths.

use crate::accounts::Account;
use crate::paths;
use std::env;
use std::path::Path;
use std::process::Command;

impl Account {
    // The tool runs as the user would start it, with the user's Git, SSH and shell
    // settings. Only the login, and what is private to Workbench, is different.
    pub(in crate::accounts) fn command(&self, program: &str) -> Command {
        let mut cmd = Command::new(program);
        // The separate Workbench window has the XDG folders in its root, and keeps
        // the user's own values beside them. A shell profile can derive more paths
        // from them, such as GNUPGHOME.
        let root = self.root();
        let window = ["cache", "config", "data", "state"].map(|name| root.join(name));
        for (key, value) in env::vars_os() {
            let Some(name) = key.to_str().filter(|name| !provider_variable(name)) else {
                cmd.env_remove(key);
                continue;
            };
            let value = Path::new(&value);
            let folder = name.starts_with("XDG_") || matches!(name, "TMPDIR" | "TMP" | "TEMP");
            let derived =
                !name.starts_with("HC_") && window.iter().any(|path| value.starts_with(path));
            if derived || folder && value.starts_with(root) {
                match env::var_os(format!("WORKBENCH_USER_{name}")) {
                    Some(value) => cmd.env(name, value),
                    None => cmd.env_remove(name),
                };
            }
        }
        if self.linked
            && let Some(home) = self.config.parent()
        {
            cmd.env("HOME", home);
        }
        match self.tool {
            "claude" if self.tool_default() => &mut cmd,
            "claude" => cmd.env("CLAUDE_CONFIG_DIR", &self.config),
            "codex" => cmd.env("CODEX_HOME", &self.config),
            "agy" => {
                cmd.env("GEMINI_HOME", &self.config);
                // Only a private HOME separates a second Antigravity login.
                if !self.linked {
                    paths::temp(&mut cmd, &self.home);
                    cmd.env("HOME", &self.home)
                        .env("XDG_CONFIG_HOME", self.home.join(".config"))
                        .env("XDG_CACHE_HOME", self.home.join(".cache"))
                        .env("XDG_DATA_HOME", self.home.join(".local/share"))
                        .env("XDG_STATE_HOME", self.home.join(".local/state"))
                        .env("AGY_CLI_FORCE_FILE_TOKEN_STORAGE", "1");
                }
                &mut cmd
            }
            "grok" => cmd.env("GROK_HOME", &self.config),
            _ => &mut cmd,
        };
        cmd
    }
}

// A login in the environment would win over the login of the account.
fn provider_variable(name: &str) -> bool {
    [
        "AGY_",
        "ANTHROPIC_",
        "ANTIGRAVITY_",
        "CLAUDE",
        "CODEX_",
        "GEMINI_",
        "GROK_",
        "HERD_",
        "OPENAI_",
        "WORKBENCH_",
        "XAI_",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
        || matches!(name, "GOOGLE_API_KEY" | "GOOGLE_APPLICATION_CREDENTIALS")
}
