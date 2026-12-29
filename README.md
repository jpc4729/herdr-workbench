# Herdr Workbench

Start and resume agent sessions in [Herdr Desktop](https://herdr.dev). Browse terminals by folder in Spaces or [filter live agents by status](docs/sessions.md#find-a-live-session) in Sessions. Connect Claude Code, Codex, Antigravity or Grok accounts and choose one each time you start a session. Keep your projects where they are.

```text
Spaces   Sessions                   +
× 1  ✓ 1 waiting
▾ api
  ▾ main
    ◐ Codex   Add search        ×1 ✓1
      ├─ × Claude   Check permissions
      └─ ✓ Codex    Test queries
    ↺ Claude  Review index changes
  ▸ feat/oauth-refresh
```

## Quick start on macOS

Install [Herdr Desktop and its core](https://herdr.dev/) first. The installer looks for `herdr-app`, `hc`, Git, zsh, jq, ripgrep (`rg`), [fzf 0.71 or later](https://github.com/junegunn/fzf), Python 3.9 or later, Rust 1.88 or later and Cargo. Run it with Bash. Only install the provider CLIs you plan to use.

For worktree actions, install [Worktrunk](docs/local-src.md#create-a-worktree). For GitHub pull requests and remote branch checks, sign in to `gh`. Session recovery uses `hc` and `lsof`. Insights uses `zstd` to read compressed history. Visuals uses macOS `sips` to prepare pictures.

Clone this repository anywhere. The preview lists the files relative to the future root. It skips builds, dependency checks and installation.

```sh
git clone https://github.com/jpc4729/herdr-workbench.git
cd herdr-workbench
./install.sh -n
./install.sh
```

Run the `--desktop` command printed by the installer. Use that command each time you want the Workbench window. The first launch creates a separate Herdr app home and selects the Workbench layout. No shell edits, system links or changes to your usual Herdr settings are needed.

By default on macOS, the command is

```sh
workbench="$HOME/Library/Application Support/herdr-workbench/bin/workbench"
"$workbench" --desktop
```

If you set `XDG_DATA_HOME`, the installer uses its `herdr-workbench` subfolder. To choose another location, prefix the install command with `WORKBENCH_ROOT="/absolute/path/to/a/new/folder"`. Keep the same setting for updates. Use a dedicated folder. The [storage note](docs/storage.md) explains the defaults and credential stores.

Spaces and the picker list the checkouts in `<root>/projects/<owner>/<repo>/<folder>`. If you keep yours in another folder with the same three levels, name it once with `./install.sh --projects ~/code`. Workbench reads that folder and does not move it. It creates a worktree there only when you ask for one.

You can [reopen Workbench at macOS login](docs/sessions.md#reopen-at-macos-login) and [recover sessions in Zsh](docs/sessions.md#recover-after-a-restart). Both are optional. The installed launcher’s `--login-plist` option prints a LaunchAgent without saving or enabling it.

## Connect an account

1. Click `+` in the sidebar header. Choose “Connect account” and select a provider.
2. If your profile has [settings for this tool](#start-with-your-own-settings), type `1` in the terminal to start with them, or `2` for the defaults of the tool.
3. Complete the provider's sign-in in the terminal or browser it opens. Enter credentials only with the provider.
4. Open `+` again. Enter an existing folder such as `~/code/my-app` or an absolute path. Press Enter and choose the new account.

If you already use a tool, Workbench can use its folder where it is, with the login and history that it has:

```sh
"$workbench" --list imports
"$workbench" --use claude-default
```

The first command lists the folders that it finds, such as `~/.claude` as `claude-default` and `~/.codex-work` as `codex-work`. The second one adds a small record under `<root>/accounts/`, and changes nothing in the folder. The tool still writes there, as when you start it yourself. Codex and Grok must keep their login in `auth.json`. To stop, use `--remove-account claude-default`, which logs nothing out and leaves the folder as it is.

Repeat the same steps for another account. The first Claude account is `claude-default`, followed by `claude-1`, `claude-2` and so on. Codex, Antigravity (`agy`) and Grok each have their own sequence. Failed sign-ins stay out of the list. A retry can skip a number.

For a named Claude or Codex account, click the people button in the sidebar header or choose “Accounts: Show usage…” in the command palette. Select the provider's connect row and enter a name such as `team`. Start with a lowercase letter or digit. Use up to 32 lowercase letters, digits, hyphens or underscores. Workbench reserves `default` for the first automatic login. The resulting account is `claude-team` or `codex-team`. If the first sign-in failed, choose “Retry” on the account in Accounts or use the `--relogin` command shown in the terminal.

Accounts shows the plan, usage, reset times and age of the data when the provider reports them. In a narrow dialog, usage appears below each account or pool. Opening the dialog or pressing Ctrl-R requests updates for accounts that are due. Workbench waits at least five minutes between usage checks for an account.

Workbench keeps the settings, login and history of each account that you connect in a private folder under `<root>/accounts/`. The tool runs with your own `HOME`, so Git, SSH and your other programs work as in your terminal. Only Antigravity gets a private `HOME`, because it has no other way to separate two logins. If a repeat sign-in fails or stops partway through, Workbench hides that account from the session picker. Open Accounts and choose “Log in” or use `--relogin` with the same ID. Workbench checks the new login before it allows another session.

- [Claude Code](https://code.claude.com/docs/en/authentication) uses a separate configuration directory and a directory-specific Keychain entry on macOS.
- [Codex](https://learn.chatgpt.com/docs/auth) must use `cli_auth_credentials_store = "file"`. Workbench creates this setting for each new Codex home.
- [Grok Build](https://docs.grok.com/build/settings/reference) needs a CLI that reports the session with `grok whoami --format json`. Both Grok and Codex must write a private `auth.json` file on login.
- [Antigravity](https://antigravity.google/docs/cli/troubleshooting/) can use the shared Keychain. Workbench asks before login, requests file storage and checks the identity before use. If you need guaranteed file-only storage, skip Antigravity.

### Start with your own settings

A new account starts with the defaults of its tool. To offer your own settings too, put them in `accounts/<tool>/` of your [profile](#rules-skills-and-roles), with the names that they have in the folder of the tool:

```text
~/my-workbench/accounts/
  claude/    settings.json, CLAUDE.md
  codex/     config.toml, AGENTS.md
  agy/       antigravity-cli/settings.json, config/mcp_config.json, AGENTS.md
  grok/      config.toml, AGENTS.md
```

Workbench then asks at each `--connect` and `--import` which of the two the account gets. Your settings are copied before the sign-in. A later edit of the profile does not change an account that exists. To change one, edit the files in its tool folder, `<root>/accounts/<id>/.claude` for Claude Code. Put no links there, because Workbench refuses them.

- A file can be a link, for example to your dotfiles. The account gets a copy of what it points at. A link to a folder is refused.
- `@HOME@` in a file becomes the path of your home folder.
- A login, such as `auth.json` or `.credentials.json`, is refused, because each account needs its own. So is a `.claude.json` with an `oauthAccount` or a `primaryApiKey`, and a Claude Code `settings.json` that sets `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `CLAUDE_CODE_OAUTH_TOKEN` in `env`.
- For Claude Code, Workbench installs the plugins that `enabledPlugins` turns on after the sign-in. If one fails, the account still works. The terminal names the plugin and waits for Enter.
- For Codex, Workbench adds `cli_auth_credentials_store = "file"`. It refuses a file with another value.

An account that you add with `--use` keeps the settings of its folder, so Workbench does not ask.

### Remove an account

Workbench can remove Claude Code and Codex accounts, including the `default` ones. Close the sessions of the account first. In Accounts, select the account and choose “Remove” or press Delete. You can also use its ID in this command.

```sh
"$workbench" --remove-account claude-team
```

Workbench shows the email, the number of sessions and the size of the folder, then asks about the session history. Both answers log the account out on this computer and clear its saved usage, its recovery records and, in an open Workbench window, its recently closed sessions.

An account that you added with `--use` is different. Workbench only removes its own record and its link in the Codex folder. It logs nothing out, and your folder and its history stay.

- “Keep history” leaves the account folder in place. Accounts lists it under “Kept history” with “Reconnect” and “Delete history”. `--relogin` with the same ID also connects it again.
- “Delete history” moves the account folder to the Trash and deletes the handoffs that new sessions got from that account. A transcript that a fork copied to another Claude account stays there. This needs a `trash` command on your PATH, such as `/usr/bin/trash` on macOS. Without it, only “Keep history” is available.

The removal stops an idle Codex background server of the account. It refuses an account that a program has open and then changes nothing. If it stops after the logout starts, no session can start in the account. Choose “Finish” in Accounts or run the same command to finish it with your first answer. If you close Accounts, the removal goes on.

Scripts can add `--history keep` or `--history delete`. `--show` changes nothing. It prints the ID, status, email, number of sessions, size, possible answers and the programs that have the account open, separated by tabs. `"$workbench" --list not-ready` prints the first four fields for each account with an unfinished setup, an unfinished removal or kept history.

For Antigravity and Grok, sign out in the provider's CLI. The logout of Antigravity can also affect a personal login in the shared Keychain. The logout of Grok is not verified.

### Set start options

An account can have options that Workbench passes to the tool before its own each time it starts or resumes a session. Put them in `<root>/accounts/<id>/options.json` as a list of strings. Only your user can have access to the file, so set its mode to `0600`.

```json
["--permission-mode", "auto"]
```

To give each account of a tool the same options, put them in the `options.json` of your [profile](#rules-skills-and-roles). An account with its own file uses only that one, so `[]` gives it none.

For Codex, your options replace `--ask-for-approval=on-request`. If the file of an account is invalid or other users can access it, no session starts in the account and the error names the file. Workbench workers do not use these options.

### Bring in an existing profile

The desktop command prints optional imports in the terminal. Discovery checks directory names. It does not move or sign in to anything. To import, use the launcher path printed at installation as `workbench`. Replace the sample source with one from the list and use the account ID that the import prints.

```sh
"$workbench" --list imports
"$workbench" --import claude-team
"$workbench" --relogin claude-team
```

When two folders map to the same account, the list includes the source folder in each choice. Use the full value shown, such as `.claude-default/claude-default`. Importing one reserves that account ID.

Import creates a new profile. It copies Claude conversation files or Codex rollout files when present. For Antigravity and Grok it preserves only the profile ID. Settings, credentials and links stay behind, but the new profile can [start with your own settings](#start-with-your-own-settings). The source remains unchanged. An imported account stays out of the picker until you sign in.

## Use the sidebar

Click `+` in the sidebar header to start in any accessible folder, including one without Git. Use the [optional repository tree](docs/local-src.md) to discover projects and branches automatically. In Spaces, open `…` on a row for its actions.

- [Start or resume sessions](docs/sessions.md). Pin repositories, reopen recently closed sessions and group Agents by checkout. Right-click a session to [fork it or start a new one from a summary](docs/sessions.md#start-from-another-session), in the same tool or another. Click a folded row’s count to see who is waiting.
- [Find a live session](docs/sessions.md#find-a-live-session). Choose Sessions to see blocked, running and completed agents across projects, including sub-agents in folded groups.
- [Search conversations](docs/sessions.md#search-conversations). Use “Search or run” for commands, saved prompts and replies. Search sends the query to connected machines and stores a private index on each one.
- [Work with Git and worktrees](docs/git.md). Click the branch beside Changes to review files, commit staged files, commit and push or move changes to a new worktree for a pull request.

Press `Cmd Shift P` to open the command palette. The line above the sidebar footer shows CPU use, RAM use and free disk space. It updates every 15 seconds while the window is visible. A narrow sidebar uses shorter labels or three bars. Click it, or choose “Processes: Show or end…” in the palette, to see the top processes and end one. “End process” asks first. It is not there for the processes of Herdr and of other users, or for the one that keeps you signed in.

## Use the tabs and right panel

Open [Files](docs/files.md) or Changes beside the tabs. Click a file to see it in a tab. The `+` menu opens other files, shells and agent sessions. Right-click a tab, a terminal, a file or an agent for its actions. See [Tabs, search and keys](docs/tabs.md). Each space remembers its open panels. If the buttons are hidden, choose “Workbench: Show Files and Changes buttons” in the command palette. Use the bar on the right for these tools.

- [Notes and Stickies](docs/notes.md) save Markdown files and one stack of cards.
- [Checks](docs/checks.md) shows test results, changes since each test and pull request status. [Visuals](docs/visuals.md) links diagrams, pictures and claims to the work in a Claude or Codex session.
- [Sources](docs/sources.md) shows which rules, skills, roles and plugins a session loads, and from which folder each one comes. You can turn the ones of Workbench on or off.
- [Connections](docs/connections.md) shows each MCP server once, with the accounts that have it, its sign-in and what needs you. It also shows the servers of the repository, and the project and account of services such as Vercel. You can add, remove, turn on or off, and sign in or out where the tool allows it.
- [Sharpen](docs/sharpen.md) sends a draft to a model using a connected account. You can inspect the result before you paste it. It can also rewrite the text in the input box of an agent in place, and never presses Enter.
- [Insights](docs/sessions.md#insights) shows usage, sessions, prompt patterns and suggestions. The review preview stays local.

Sharpen, a new session from a summary or a transcript, and buttons that send prompts to an agent can use provider quota. The skills that Checks and Visuals ask for, and those to [size a task and plan large work](docs/workflows.md), load in each session that you start from Workbench.

## Use the picker

Set `workbench` to your installed launcher path as in the quick start. In a project folder, run these commands to connect another account and choose a session.

```sh
"$workbench" --connect codex
"$workbench" --list accounts
"$workbench" --list profiles
"$workbench" --here
```

Use `"$workbench" --connect codex team` to create `codex-team` or `"$workbench" --relogin codex-team` to sign in again. Use `"$workbench" --list accounts --refresh` to update usage for accounts that are due.

With the optional repository tree, run `"$workbench"` to search by repository, branch, tool or title. A single match for `"$workbench" <query>` opens directly. Use `--account ID` to preselect a connected account. For example, after connecting `codex-team`, run one of these commands.

```sh
"$workbench" --account codex-team
"$workbench" api --account codex-team
"$workbench" --here --account codex-team
```

The picker shows tool logos in Herdr Desktop on macOS. Use `WORKBENCH_LOGOS=text` for text symbols. Set `WORKBENCH_LAYOUT` to `tree` (default) or `flat` and `WORKBENCH_BRANCH_INFO` to a space-separated selection of `base`, `merged` and `pr`.

- Right expands a row. Left closes it. Ctrl-S changes its pin. Ctrl-/ toggles the preview. Clear the search and press Ctrl-O to select the next waiting agent.
- On a repository or checkout, press Enter to start the selected account or Ctrl-G for `codex-default`. In `--here`, select an account and press Enter.
- On other rows, Enter starts the selected profile, resumes a saved session or focuses a live Herdr pane. Ctrl-T opens a shell in the folder. Run `exit` to return. With the [Zsh integration](docs/sessions.md#use-the-zsh-integration), Ctrl-T changes your current folder. Esc cancels.
- Tab and Shift-Tab cycle profiles. For a saved Claude session, they select only Claude profiles. Switching profiles copies the transcript, subagents and tool results to the other home. The original stays. A newer copy wins and conflicting histories stop the resume. If another transfer to the same account is in progress, Workbench waits up to two seconds for it to finish.

To resume a session, use its folder and copy the target from column 2 and the account ID from column 4 of the same row. Different accounts can have a session with the same target. Saved history is available for Claude, Codex and Antigravity.

```sh
"$workbench" --list repos
"$workbench" --list sessions
"$workbench" --here --session '<target>' --account '<account-id>'
```

Codex starts and resumes with `--ask-for-approval=on-request`, unless you set [start options](#set-start-options), and adds `--no-daemon` inside Herdr. Focusing a live pane keeps its current settings.

## Use the Herdr phone app

Workbench has its own Herdr Core. The phone app connects over SSH and reaches the core of plain Herdr, so it does not show the spaces of Workbench. If your login shell is Zsh, add this to `~/.zshenv` on the computer that runs Workbench:

```sh
if [[ -n "${SSH_CONNECTION:-}" && -z "${HC_SOCKET:-}" ]]; then
  () {
    local REPLY sock="$HOME/.local/share/herdr-workbench/run/hc.sock"
    [[ -S "$sock" ]] && zmodload zsh/net/socket 2> /dev/null &&
      zsocket "$sock" 2> /dev/null || return 0
    exec {REPLY}>&-
    export HC_SOCKET="$sock"
  }
fi
```

Then close and reopen the app on the phone. All `hc` commands in an SSH login reach Workbench while it runs, and plain Herdr when it does not. If `"$workbench" --root` prints another folder, change the path.

## Files and removal

Run `"$workbench" --root` to check the installed folder. Each launcher stays with its own installation. The installer builds from the lockfile under `workbench-cli/target/` in the checkout. Its install record is `bin/.workbench-install`. `"$workbench" --help` lists the options.

To update, run `git pull` and `./install.sh` in the checkout. An update stops before it replaces an unrecognized or locally edited file, so it keeps no old versions. To go back, check out the earlier commit and install it. The installer never deletes a file that a version no longer has. If it then refuses to replace one, in either direction, move that file out of the folder and run it again. The launcher regenerates `workbench.json` from the private Herdr layout and saves a backup when it changes.

```text
<root>/
  bin/                    launcher, Rust programs, helpers and layout filter
  accounts/               private tool folders, credentials, history and usage
    claude-default/
    codex-1/
  herdr-app/              settings, 22 mods, layouts, notes, drafts and git.log
  setup.json              your projects and profile folders, and what is off
  setup/                  what each session loads, built from the next two and your profile
  roles/                  worker and reviewer
  skills/                 demo, plan-work, sharpen-prompt, ship-check, triage,
                          verify-app, verify-recipe and workbench
  config/ data/ state/    private XDG paths for the desktop, with links to your own entries
  state/plans/            plans of large work
  state/workbench/recovery/  records for local session recovery
  state/workbench/insights/  daily totals and session details
  state/workbench/sharpen/   prompts and results
  state/workbench/handoffs/  what a new session got from another one
  cache/workbench-search/    history, reviews and work indexes
  cache/ tmp/             cache and working files
  run/                    sockets of Herdr Core
  pins                    pinned repositories
  projects/               optional local clones and worktrees
```

The picker can contact providers for usage. Saved sessions can start Codex or Antigravity. Keep account folders, Git output and backups private. Without curl, the picker shows new usage the next time you open it. For long paths, the picker can show cached usage if its refresh socket cannot fit. Use Accounts to refresh it.

### Uninstall

1. Copy what you want to keep out of the folder that `"$workbench" --root` prints, such as notes, plans, projects and the history of accounts that you connected.
2. Run `"$workbench" --list accounts` to see the account IDs, then `"$workbench" --remove-account ID` for each Claude Code and Codex account. For Antigravity and Grok, sign out in their CLI as [above](#remove-an-account). For an account that you added with `--use`, this only removes the record and the link `plugins/cache/workbench` in a Codex folder.
3. If you added them, remove the [login agent](docs/sessions.md#reopen-at-macos-login), the Zsh startup line and the [rule for the phone app](#use-the-herdr-phone-app) in `~/.zshenv`.
4. Close the Workbench window. Stop its core, which ends the sessions in it:

   ```sh
   root=$("$workbench" --root)
   XDG_CONFIG_HOME="$root/config" XDG_STATE_HOME="$root/state" hc server stop
   ```

5. Delete that folder and the checkout. Its links lead to your own settings: delete the links, not what they point at. Leave other Herdr folders alone.

Browser sessions, OS Keychain entries, the independent Herdr core and changes you made in Git repositories can survive removal. The source checkout and its build files are separate.

## Rules, skills and roles

Each session that you start from Workbench loads the skills of this repo and its `worker` and `reviewer` roles. A `claude` or `codex` that you start yourself does not. Workbench gives them as start options, so your own `CLAUDE.md`, `AGENTS.md` and skills stay as they are and still load.

To add your own, make a folder and name it once with `./install.sh --profile ~/my-workbench`. Each file is optional:

| File               | Effect                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| `rules.md`         | Rules for each main session. A worker does not get them.                                       |
| `rules.<tool>.md`  | More rules for `claude`, `codex`, `agy` or `grok`                                              |
| `roles.md`         | More limits for the worker and the reviewer                                                    |
| `roles.json`       | `{"claude": {"worker": {"model": "opus", "effort": "medium"}}}`, for each tool                 |
| `options.json`     | `{"claude": ["--permission-mode", "auto"]}`, [start options](#set-start-options) for each tool |
| `skills/<name>/`   | More skills. One with the name of a Workbench skill replaces it.                               |
| `accounts/<tool>/` | [Settings that a new account can start with](#start-with-your-own-settings)                    |

Claude Code and Codex show these skills as `workbench:<name>`. An edit of a skill counts at once, except the `SKILL.md` for Antigravity, which needs a copy. After such an edit or any other one, run `"$workbench" --setup`. It builds `<root>/setup`, and a mistake in a file leaves the last good one. If a file is missing later, Workbench does not start the session and says which one.

| Tool        | How Workbench gives the setup                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Claude Code | `--plugin-dir` for skills, `--agents` for roles and `--append-system-prompt-file` for rules              |
| Codex       | `-c` options, and one link in the Codex home, `plugins/cache/workbench`, that other sessions do not load |
| Antigravity | `--add-dir`                                                                                              |
| Grok        | `--rules`, with a list of the skills and roles by path                                                   |

## Optional Workbench workers

The optional [Workbench skill](skills/workbench/SKILL.md) coordinates workers in Herdr terminals. Use Python 3.11 or later for Codex workers. Workers can edit files and spend provider quota.

1. Connect or add the `<tool>-default` account of each tool that you want as a worker.
2. Start a session from Workbench and invoke the skill, with `/workbench:workbench` in Claude Code or `$workbench:workbench` in Codex. Only this main session starts agents. It can run three workers or reviewers at once across all runs. Idle and blocked terminals still count. Give each editing worker one `--owns <path>` for each file or folder that it can change.

The installer adds the skill, the roles, the [templates](herdr-core/templates) and the `scratch` command. If Herdr Core already runs, it needs `<root>/bin` on its PATH.

The skill checks that Core and the templates use the same install. It keeps each run in a temporary folder and records each report separately. Keep the [recovery reference](skills/workbench/references/recovery.md) with the skill. Cleanup refuses to delete a folder if a worker may still be active or the folder contains unexpected files or links.

Worker commands leave the prompt history alone. Only `python3 -I <root>/skills/workbench/scripts/herd.py clean-history` replaces recognized worker prompts with spaces in the prompt history of the Claude and Codex accounts in Workbench, also in a folder of yours that you added with `--use`. An exact copy of a worker notice can match too. The transcripts stay intact.

## Checks

Run these from the repo root with Node.js 24 and Python 3.11 or later:

```sh
(cd workbench-cli && env -u CARGO_BUILD_TARGET cargo build --locked --release --target-dir target)
cargo fmt --check --manifest-path workbench-cli/Cargo.toml
cargo clippy --locked --all-targets --manifest-path workbench-cli/Cargo.toml -- -D warnings
tests/run
```

`tests/run` runs all test files, or only those whose path contains one of the words that you give it, such as `tests/run mods/repo-git accounts`. On macOS it tests the helpers with `/usr/bin/python3`, the oldest Python that the app can start them with. The tests use fake tools, a fake Herdr window and temporary homes, and the release build from the first command. If `herdr-app` is installed, `tests/herdr-app.sh` also loads each mod in it. Install `wt` ([Worktrunk](docs/local-src.md#create-a-worktree)) to run the worktree cases. Without it, the mod tests skip them. See [Contributing](CONTRIBUTING.md).

`python3 -I tests/skills/workbench-hc.py` is not part of this. It starts, restarts and stops a temporary Herdr Core.

## License

[MIT](LICENSE). The tool logos and font use [LobeHub assets](workbench-cli/assets/LICENSE-LobeHub.txt). The Lucide icons use the [ISC license](herdr-app/mods/repo-spaces/icons/LICENSE). The [file icons](herdr-app/mods/repo-files/icons/LICENSE) and the [logos of services](herdr-app/mods/repo-connections/logos/LICENSES.md) have separate licenses. The mods that adapt Herdr code include their own Apache License 2.0 files.
