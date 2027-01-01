# Accounts

## Connect an account

1. Click `+` in the sidebar header. Choose “Connect account” and select a provider.
2. If your profile has [settings for this tool](#start-with-your-own-settings), type `1` in the terminal to start with them, or `2` for the defaults of the tool.
3. Complete the provider's sign-in in the terminal or browser it opens. Enter credentials only with the provider. If it stops halfway, do these steps again: Workbench goes on with the same account.
4. Open `+` again. Enter an existing folder such as `~/code/my-app` or an absolute path. Press Enter and choose the new account.

If you already use a tool, Workbench can use its folder where it is, with the login and history that it has. Open [Accounts](#names-usage-and-sign-in) and choose “Use a folder that I have…” at the end of the list. It lists the folders that it finds in your home folder, such as `~/.claude` as `claude-default` and `~/.codex-work` as `codex-work`.

Workbench adds a small record under `<root>/accounts/`, and changes nothing in the folder. The tool still writes there, as when you start it yourself. Codex and Grok must keep their login in `auth.json`. To stop, [remove the account](#remove-an-account): that logs nothing out and leaves the folder as it is.

### Without a window

On a computer without the window, or in a script, use the program behind Accounts. It needs only Python 3.9:

```sh
accounts() { /usr/bin/python3 -ISB ~/.config/herdr-app/mods/workbench-accounts/scripts/accounts.py "$@"; }
accounts list
accounts connect codex team
accounts use claude-default
```

`accounts sign-in ID`, `import SOURCE`, `project FOLDER use ID` and the others are in the first lines of that file. Lists are JSON.

## Names, usage and sign-in

Repeat the same steps for another account. The first Claude account is `claude-default`, followed by `claude-1`, `claude-2` and so on. Codex, Antigravity (`agy`) and Grok each have their own sequence. If a sign-in does not finish, Accounts shows the account with “Try again”. Connecting the tool again without a name goes on with that account and keeps its ID and settings, unless it has imported sessions.

For a named Claude or Codex account, click the people button at the bottom of the bar at the left edge or choose “Accounts: Show usage…” in the command palette. Select the provider's connect row and enter a name such as `team`. Start with a lowercase letter or digit. Use up to 32 lowercase letters, digits, hyphens or underscores. Workbench reserves `default` for the first automatic login. The resulting account is `claude-team` or `codex-team`. That is its ID for commands. The window calls it “Claude Code · team” or “Codex · team”, and the ID is in the tooltip. If the first sign-in failed, choose “Try again” on the account in Accounts.

Accounts shows the plan, usage, reset times and age of the data when the provider reports them. In a narrow dialog, usage appears below each account or pool. Opening the dialog or pressing Ctrl-R requests updates for accounts that are due. Workbench waits at least five minutes between usage checks for an account. If the list cannot load, Accounts says why and has a “Try again” button. If Workbench cannot use an account, because its folder is gone or not safe, the list shows it with the reason. If the account uses a folder of yours, you can remove it from the list, and your folder stays as it is. Workbench does not remove an account folder of its own that is not safe.

If Antigravity lost its login in the shared Keychain, point at its account and choose “Log in again”. The button shows all the time only if the login expired.

Workbench keeps the settings, login and history of each account that you connect in a private folder under `<root>/accounts/`. The tool runs with your own `HOME`, so Git, SSH and your other programs work as in your terminal. Only Antigravity gets a private `HOME`, because it has no other way to separate two logins. If a repeat sign-in fails or stops partway through, Workbench offers that account for no session. Open Accounts and choose “Log in”. Workbench checks the new login before it allows another session.

- [Claude Code](https://code.claude.com/docs/en/authentication) uses a separate configuration directory and a directory-specific Keychain entry on macOS.
- [Codex](https://learn.chatgpt.com/docs/auth) must use `cli_auth_credentials_store = "file"`. Workbench creates this setting for each new Codex home.
- [Grok Build](https://docs.grok.com/build/settings/reference) needs a CLI that reports the session with `grok whoami --format json`. Both Grok and Codex must write a private `auth.json` file on login.
- [Antigravity](https://antigravity.google/docs/cli/troubleshooting/) can use the shared Keychain. Workbench asks before login, requests file storage and checks the identity before use. If you need guaranteed file-only storage, skip Antigravity.

## Start with your own settings

A new account starts with the defaults of its tool. A Claude Code account also gets a [status line](#the-status-line-of-claude-code). To offer your own settings too, put them in `accounts/<tool>/` of your [profile](setup/profile.md), with the names that they have in the folder of the tool:

```text
~/my-workbench/accounts/
  claude/    settings.json, CLAUDE.md
  codex/     config.toml, AGENTS.md
  agy/       antigravity-cli/settings.json, config/mcp_config.json, AGENTS.md
  grok/      config.toml, AGENTS.md
```

Workbench then asks at each new account and each import which of the two the account gets. Your settings are copied before the sign-in. A later edit of the profile does not change an account that exists, also if its sign-in did not finish. To change one, edit the files in its tool folder, `<root>/accounts/<id>/.claude` for Claude Code. Put no links there, because Workbench refuses them.

- A file can be a link, for example to your dotfiles. The account gets a copy of what it points at. A link to a folder is refused.
- `@HOME@` in a file becomes the path of your home folder.
- A login, such as `auth.json` or `.credentials.json`, is refused, because each account needs its own. So is a `.claude.json` with an `oauthAccount` or a `primaryApiKey`, and a Claude Code `settings.json` that sets `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `CLAUDE_CODE_OAUTH_TOKEN` in `env`.
- For Claude Code, Workbench installs the plugins that `enabledPlugins` turns on after the sign-in. If one fails, the account still works. The terminal names the plugin and waits for Enter.
- For Codex, Workbench adds `cli_auth_credentials_store = "file"`. It refuses a file with another value.

An account that uses a folder that you have keeps the settings of that folder, so Workbench does not ask.

### The status line of Claude Code

Claude Code has no status line until its settings name one. So a new account gets a `settings.json` that starts `scripts/statusline.sh` of the Accounts mod. It shows the account, folder, branch, model and effort, running subagents, context tokens, usage limits with the time to their reset, prompt cache, changed lines and age of the session.

If you start with your own settings and they have a `settings.json`, Workbench leaves that file as it is. An account that you connected before Workbench had this status line, or that uses a folder that you have, does not change either. If its `settings.json` names `bin/workbench-statusline`, that is the program of an earlier Workbench, which is gone after the update. To add the status line there, put this in the `settings.json` of its tool folder, with your own path:

```json
{
  "statusLine": {
    "type": "command",
    "command": "bash /Users/me/.config/herdr-app/mods/workbench-accounts/scripts/statusline.sh",
    "refreshInterval": 60
  }
}
```

To turn it off, take `statusLine` out of the `settings.json` of the account.

## Choose the account of a project

Workbench preselects the account with the lowest usage. For a project that one account must pay for, such as the work of a client, choose the account. In Herdr Desktop, click `+` on a checkout in Spaces, go to the account and press Ctrl-S, or click its pin. Ctrl-S again clears it.

- All worktrees of a repository share the setting. Without Git, it counts for that folder only. If you move the repository, set it again.
- A repository inside another one, such as a submodule, is a project of its own. It does not take the account of the repository around it, and each worktree has its own submodules.
- A project can have one account for each tool. Workbench then preselects the one with the lowest usage.
- The `+` menu of the tab row lists the account first in its tool, for the folder of the focused terminal.
- Workbench workers of the same tool use it too, else the account of the session that starts them. If Workbench cannot tell that account or it cannot start, they do not start. A resumed worker keeps its account, and does not start either if that is the account of the project and another person signed in to it.
- It is a default. You can still select another account.
- Workbench also remembers who is signed in: the user and organization of Claude Code, the workspace of Codex, the user and team of Grok and the email of Antigravity. If another person or team signs in to `claude-team`, choose the account again. Codex with an API key does not tell this, so it cannot be the account of a project.
- While Spaces checks the project account, wait for the account rows to become available. In a narrow popup, the rows show account IDs such as `claude-team`. Before it starts a session or copies one to the project account, Spaces checks the choice again. If the account changed, check the warning and choose the account you intend to use.
- If the account cannot start or Workbench cannot read the setting, it says why and asks before another account starts. The popup of Spaces shows the reason, and Enter starts nothing until you move to an account.

The setting is in `<root>/project-accounts.json`, and not in the repository. Delete that file to clear all of them.

## Set start options

An account can have options that Workbench passes to the tool before its own each time it starts or resumes a session. Put them in `<root>/accounts/<id>/options.json` as a list of strings. Only your user can have access to the file, so set its mode to `0600`.

```json
["--permission-mode", "auto"]
```

To give each account of a tool the same options, put them in the `options.json` of your [profile](setup/profile.md). An account with its own file uses only that one, so `[]` gives it none.

For Codex, your options replace `--ask-for-approval=on-request`. If the file of an account is invalid or other users can access it, no session starts in the account and the error names the file. Workbench workers do not use these options.

## Use the colors of VS Code

Workbench has the VS Code themes “Dark 2026” and “Light 2026” for the tools that it starts. Without a choice, each tool keeps its own theme. To choose one for all accounts, put a `theme.json` in your [profile](setup/profile.md):

```json
{ "theme": "dark-2026" }
```

The other name is `light-2026`. New and resumed sessions then start with it, and so do workers. This choice wins over the one that you make with `/theme`, which lasts until the next start. It does not follow a terminal that changes between dark and light.

| Tool        | What gets the colors                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| Claude Code | The interface and the lines of a diff. The code in it keeps the syntax colors of Claude Code. Without `theme.json`, both themes are still in `/theme`. |
| Codex       | Code, diffs and the accent. The rest uses the colors of the terminal. Workbench puts no file in the account, so the theme is not in `/theme`. |
| Grok        | It has no themes of its own to add, so it uses the colors of the terminal, which you set in Herdr.      |
| Antigravity | Nothing from `theme.json`. Add the theme once in each account, as below.                                |

Antigravity accepts such a theme only from its own settings. In a session of the account, run this with the path of your home folder. It needs Antigravity 1.6.1 or later:

```text
/theme import /Users/me/.config/herdr-app/mods/workbench-sources/themes/agy/dark-2026.json
```

This copies the theme and chooses it. If you delete that copy later, first choose another theme: Antigravity 1.6.6 ignores all of its settings when it cannot find the chosen one.

An account can still differ. For Claude Code, put `"--settings", "{\"theme\": \"dark\"}"` in its [start options](#set-start-options), and for Codex `"-c", "tui.theme=\"nord\""`. Workbench adds its theme to a `--settings` with JSON text. If yours names a file, set `theme` in that file.

## Bring in an existing profile

To copy the history of a folder to a new account, open Accounts and choose “Import a history…”. Choose a folder in the list. The import runs in a terminal, because it can ask for the settings. When it is done, choose “Log in” on the new account. If two folders have the same account name, the first import takes the name.

Import creates a new profile. It copies Claude conversation files, or Codex rollout files with the archived ones, when present. Claude Code deletes old transcripts, so the new profile also gets the `cleanupPeriodDays` of your settings. For Antigravity and Grok it preserves only the profile ID. Settings, credentials and links stay behind, but the new profile can [start with your own settings](#start-with-your-own-settings). The source remains unchanged. No session can start in an imported account until you sign in.

## Remove an account

Workbench can remove Claude Code and Codex accounts, including the `default` ones, and [some others](#antigravity-and-grok). Close the sessions of the account first. In Accounts, select the account and choose “Remove…” or press Delete.

Workbench shows the email, the number of sessions and the size of the folder, then asks about the session history. Both answers log the account out on this computer and clear its saved usage and, in an open Workbench window, its recently closed sessions.

An account that uses a folder that you have is different. Workbench only removes its own record. It logs nothing out, and your folder and its history stay. Workbench puts nothing in a Codex folder of yours. An earlier version could leave the link `plugins/cache/workbench` and the two `-2026.tmTheme` links in `themes/`. You can delete them.

- “Keep history” leaves the account folder in place. Accounts lists it under “Kept history” with “Reconnect” and “Delete history…”.
- “Delete history” moves the account folder to the Trash and deletes the handoffs that new sessions got from that account. If you use Insights, it first counts the tokens of the last sessions. A transcript that a fork copied to another Claude account stays there. This needs a `trash` command on your PATH, such as `/usr/bin/trash` on macOS. Without it, only “Keep history” is available.

The removal stops an idle Codex background server of the account. It refuses an account that a program has open, names the programs and changes nothing. A session that Workbench started also counts as open while it waits at its first questions. Claude Code runs a background service, shown as `claude daemon`, for some time after its last background session. To end it and the background sessions of the account at once, run `claude daemon stop --any` in a session of that account. If something could not be deleted, the note after the removal says what is still there. If it stops after the logout starts, no session can start in the account. Choose “Finish” in Accounts to finish it with your first answer. If you close Accounts, the removal goes on.

In a script, `accounts removal ID` says what a removal would do and which answers are possible, and `accounts remove ID keep` or `delete` does it. See [without a window](#without-a-window).

### Antigravity and Grok

For Antigravity and Grok, sign out in the provider's CLI. The logout of Antigravity can also affect a personal login in the shared Keychain. The logout of Grok is not verified. So Workbench never logs these out, and it removes only an account whose first sign-in did not finish. That moves the folder of the account to the Trash. If the folder has a file that can be a login or session history, Workbench names the file and removes nothing. If you do not need that file, move the folder `<root>/accounts/<id>` to the Trash yourself.
