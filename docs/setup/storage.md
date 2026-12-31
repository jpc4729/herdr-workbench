# Workbench storage and sign-in

The installer and CLI use [one resolver](../../workbench-cli/src/bin/workbench/paths.rs). Use `--root` to print the path without creating it. The installer uses the first applicable choice.

1. `WORKBENCH_ROOT` gives the exact absolute directory. Use a new folder dedicated to Workbench. An unsafe override fails.
2. An absolute `XDG_DATA_HOME` gives `$XDG_DATA_HOME/herdr-workbench`.
3. The fallback is `~/Library/Application Support/herdr-workbench` on macOS and `~/.local/share/herdr-workbench` on other Unix systems.

The [XDG Base Directory Specification](https://specifications.freedesktop.org/basedir/latest/) defines separate locations for configuration, persistent data, state and disposable caches. We use the data home for the whole tree because accounts and history must survive a cache cleanup. We keep config, state and cache directories inside that tree so that one removal clears Workbench. This is a deliberate departure from using four independent XDG homes. [Apple recommends Application Support](https://developer.apple.com/documentation/foundation/url/applicationsupportdirectory) for private support files. We found no IETF RFC that sets a desktop application's per-user directory.

Herdr Core listens on `<root>/run/hc.sock`, because macOS allows only 103 bytes for the path of a socket. The installer writes this `socket` line at the top of `<root>/config/herdr-core/config.toml` if the file has none, and leaves the rest of the file. Session recovery needs this path. The installer stops if `<root>` is too long for it.

The installed launcher uses the folder that contains `bin/`. This keeps a terminal started by an existing core on the same install, even if that core inherited different environment variables. The launcher sets [`HERDR_APP_HOME`](https://github.com/herdrdev/herdr-app/blob/master/docs/security.md) to `<root>/herdr-app`. The sidebar derives the launcher path from that app home. The root and each account directory have mode `0700`. Workbench rejects provider homes and unrelated nonempty folders. It recognizes a previous installation by its private marker or receipt.

At each start, the window links the entries of your own config, data and state folders into its `config`, `data` and `state` folders. Shells and mods in the window then use your own settings and logins, such as those of `gh` and `mise`. The window keeps an entry that it already has and does not link the folders of Herdr and Workbench.

## Local history

Keep this directory and its backups private. Workbench stores the following data as plain files or SQLite databases. File permissions restrict access to your operating system account.

- [Search](../sessions.md#history-and-privacy) stores messages, titles and feedback in `<root>/cache/workbench-search/`. Each connected machine builds its own index. Search sends the query to the selected machines.
- [Insights](../sessions.md#insights) keeps daily counts and session details in `<root>/state/workbench/insights/`. A disconnected account can still contribute to historical counts. Workbench hides the linked sessions until all accounts that supplied their details are available. This includes a removed account.
- [Connections](../connections.md#logos) keeps the icons of websites in `<root>/herdr-app/data/workbench-connections/`.
- [Checks](../checks.md#saved-data-and-privacy), [Artifacts](../artifacts.md#saved-data-and-privacy) and the [Explorer](../files.md#see-which-agent-changes-a-file) use `work.sqlite3` in the search cache. The reports of Checks with their pictures go in `<root>/herdr-app/data/checks/`, and [artifacts](../artifacts.md#saved-data-and-privacy) in `<root>/herdr-app/data/artifacts/`. An earlier version kept claims in `<root>/herdr-app/data/session-visuals/`, and questions about visuals, with their answers, in `<root>/state/workbench/visuals/`. Nothing uses or removes them now, so you can move these folders to the Trash.
- [A new session from another one](../sessions.md#start-from-another-session) can read a transcript or a summary in `<root>/state/workbench/handoffs/`. The start of any session from Workbench removes those older than seven days. Deleting the history of an account removes those from it, but not a transcript that a fork copied to another Claude account.
- [Sharpen](../sharpen.md#history-and-privacy) keeps about 200 prompts and results in `<root>/state/workbench/sharpen/`. “Sharpen what I typed” passes your text through `<root>/state/workbench/drafts/` and deletes it there within seconds. After a crash, a copy can stay there. Sharpen deletes one that is older than 60 seconds the next time that you open the panel or use it.
- [Voice](../guides/voice.md#privacy) keeps no sound. Your words pass through `<root>/cache/voice/` and are deleted there when the card closes. The program that listens stays there. After a crash, a copy can stay there until you talk again, at least an hour later.
- [Plans](../guides/workflows.md#plan-files) of large work are in `<root>/state/plans/`. They hold your request, your approvals and the results.
- [Notes](../notes.md) are in `<root>/herdr-app/notes/`. The [editor](../files.md#edit-and-save) keeps unsaved drafts in the app’s data folder.

## Accounts of projects

`<root>/project-accounts.json` has the [account of each project](../accounts.md#choose-the-account-of-a-project): the path of its shared Git folder, the account ID, and the ID or email of the login. It has no credentials, and only your user can read it.

## Rules, skills and roles

`<root>/setup.json` keeps your choices: the `--projects` folder, the `--profile` folder and what you switched off. `workbench --setup` builds `<root>/setup` from them, and each start reads it. The build never writes in your profile. [What each session loads](profile.md) lists the files.

The setup changes only a Codex account outside `<root>`, one that you added with `--use`. It gets the link `plugins/cache/workbench` in its own folder. It points at `<root>/setup/codex`, and Codex reads it only when Workbench starts it. If something else has that name, Workbench stops and leaves it. With a [`theme.json`](../accounts.md#use-the-colors-of-vs-code), it also gets the links `themes/dark-2026.tmTheme` and `themes/light-2026.tmTheme`, and a file of yours with such a name stays. `--remove-account` removes the links.

## Provider credentials

Each connected account has its tool folder below `accounts/<id>`, and Workbench points the tool at it with the variable of that tool. The tool gets your own `HOME` and environment, without the variables that could change the login: those that start with `ANTHROPIC_`, `CLAUDE`, `OPENAI_`, `CODEX_`, `GEMINI_`, `AGY_`, `ANTIGRAVITY_`, `GROK_` or `XAI_`, and `GOOGLE_API_KEY` and `GOOGLE_APPLICATION_CREDENTIALS`. A connected Antigravity account also gets a private `HOME` and XDG paths in `accounts/<id>`. The separate Workbench window sets XDG paths in its root for Herdr. Workbench gives the tools your own values again and removes other variables that point into those folders. In a main session, it also sets `VISUAL`, or `EDITOR` for Antigravity, for [Sharpen what I typed](../sharpen.md#sharpen-what-you-typed). Your own editor still opens when you ask for one.

If you choose [your own settings](../accounts.md#start-with-your-own-settings) for a new account, Workbench copies them from your profile into its tool folder, as private files. It never copies a login.

An account that you add with `--use` has a private `.linked` file with the path of your existing folder in place of a tool folder. Workbench never copies, moves, logs out or deletes that folder. For `~/.claude` it leaves `CLAUDE_CONFIG_DIR` unset, because Claude Code names its login for the value of that variable.

A main session receives `WORKBENCH_MAIN_CONFIG` and a [worker](../guides/workers.md) receives `WORKBENCH_HERD_CONFIG`. The launcher sets both to `<root>/config`. The worker script uses that directory for Core configuration and `<root>/state` for Core state when starting a child.

Each account has a private `.ready` file after its first verified sign-in. It stores the expected identity for Antigravity. A `.pending` file blocks new sessions during the first login of an account and during a repeat login. If both markers exist after an interruption, `--relogin` checks the saved identity and completes the retry. If a first Antigravity login stopped, the retry looks for a login in a temporary empty profile, `accounts/.empty-<id>`. One there comes from the system keyring and not from the account, so Workbench refuses it. Codex and Grok also need a private `auth.json` before a session can start.

A [removal](../accounts.md#remove-an-account) writes a private `.removing` file with your answer about the history and the email of the account. It stays until the removal ends, so that a removal that stopped can go on. An account with kept history then has a `.removed` file with the email in place of `.ready`. Both files block new sessions. A removal holds the same lock on the account folder as a login, and a lock file in `<root>/state/workbench/removals/` on which Accounts waits. An optional private `options.json` holds the [start options](../accounts.md#set-start-options) of the account.

- [Claude Code](https://code.claude.com/docs/en/authentication) uses `CLAUDE_CONFIG_DIR`. Its macOS Keychain entry is scoped to this directory. On Linux and when the macOS write fails, it uses `.credentials.json` there.
- [Codex](https://learn.chatgpt.com/docs/auth) uses `CODEX_HOME`. Workbench sets `cli_auth_credentials_store = "file"` for `auth.json`. A managed policy can override this preference.
- [Grok Build](https://docs.grok.com/build/settings/reference) uses `GROK_HOME` for configuration and login. Its [login code](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-login/src/storage.rs) uses `auth.json`. Workbench does not pass `GROK_AUTH_PATH`, `GROK_AUTH` or `XAI_API_KEY`.
- [Antigravity](https://antigravity.google/docs/cli/troubleshooting/) can store login data in the OS credential store. Google's [CLI reference](https://antigravity.google/docs/cli/reference/) does not guarantee a separate credentials directory. Workbench sets a private `HOME`, points `GEMINI_HOME` at its `.gemini` folder and requests file storage with `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`. Support is [version dependent](https://github.com/pingdotgg/t3code/issues/41973). Workbench checks for an existing login before a new sign-in and checks the saved identity before use. Skip this provider if shared Keychain access is unacceptable.

Providers retain your operating system permissions. They can read the project you open and call OS services. Deleting the root does not revoke logins, remove Keychain items, or remove an independent Herdr core's terminals and history. [Remove each account](../accounts.md#remove-an-account) or sign out with its provider first if you need to log it out.
