# Herdr Workbench

Start and resume agent sessions in [Herdr Desktop](https://herdr.dev). Browse terminals by folder in Spaces or [filter live agents by status](docs/sessions.md#find-a-live-session) in Sessions. Connect Claude Code, Codex, Antigravity or Grok accounts and choose one each time you start a session. Keep your projects where they are.

```text
Spaces                              +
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

Install [Herdr Desktop and its core](https://herdr.dev/) first. The installer looks for `herdr-app`, `hc`, Git, zsh, jq, ripgrep (`rg`), [fzf 0.71 or later](https://github.com/junegunn/fzf), Python 3.9 or later, Rust 1.88 or later, Cargo and a C compiler (`cc`). Run it with Bash. Only install the provider CLIs you plan to use.

On a new Mac, these commands install what is missing. The first one gives Git, Python and the C compiler, and macOS already has zsh. The second one needs [Homebrew](https://brew.sh). Then follow the [installer of Rust](https://rustup.rs). `herdr-app` and `hc` must be on your PATH too.

```sh
xcode-select --install
brew install jq ripgrep fzf
```

For worktree actions, install [Worktrunk](docs/projects.md#create-a-worktree). For GitHub pull requests and remote branch checks, sign in to `gh`. Session recovery uses `hc` and `lsof`. Insights uses `zstd` to read compressed history. Artifacts and Checks use WebKit and `sips` of macOS to prepare pages and pictures. Voice needs macOS 27 and its developer tools.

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
2. If your profile has [settings for this tool](docs/accounts.md#start-with-your-own-settings), type `1` in the terminal to start with them, or `2` for the defaults of the tool.
3. Complete the provider's sign-in in the terminal or browser it opens. Enter credentials only with the provider. If it stops halfway, do these steps again: Workbench goes on with the same account.
4. Open `+` again. Enter an existing folder such as `~/code/my-app` or an absolute path. Press Enter and choose the new account.

If you already use a tool, Workbench can use its folder where it is, with the login and history that it has:

```sh
"$workbench" --list imports
"$workbench" --use claude-default
```

The first command lists the folders that it finds, such as `~/.claude` as `claude-default` and `~/.codex-work` as `codex-work`. The second one adds a small record under `<root>/accounts/`, and changes nothing in the folder. The tool still writes there, as when you start it yourself. Codex and Grok must keep their login in `auth.json`. To stop, use `--remove-account claude-default`, which logs nothing out and leaves the folder as it is.

[Accounts](docs/accounts.md) explains how to name and import accounts, give them your own [settings](docs/accounts.md#start-with-your-own-settings) and [start options](docs/accounts.md#set-start-options), and [remove](docs/accounts.md#remove-an-account) them.

## Use the sidebar

The [bar at the left edge](docs/sessions.md#use-the-bar) opens Spaces, Sessions, the [Explorer](docs/files.md) and “Go to file, tab or text”, and closes the sidebar. While the sidebar is closed, the bar shows the agents that work or need you.

Click `+` in the sidebar header to start in any accessible folder, including one without Git. Use the [optional repository tree](docs/projects.md) to discover projects and branches automatically. In Spaces, open `…` on a row for its actions.

- [Start or resume sessions](docs/sessions.md). Pin repositories, reopen recently closed sessions, [find an earlier one of any repository](docs/sessions.md#find-a-session-to-resume) and group Agents by checkout. Right-click a session to [fork it or start a new one from a summary](docs/sessions.md#start-from-another-session), in the same tool or another. [Check several](docs/sessions.md#select-several-sessions) to close them, copy their IDs or start one session from all of them. Click a folded row’s count to see who is waiting.
- [Find a live session](docs/sessions.md#find-a-live-session). Choose Sessions to see the agents of all projects by state, such as “Needs you” or “Done”, including sub-agents in folded groups.
- [See the files of all your repositories](docs/files.md) in the Explorer, in the colors of Git. “Changing now” shows which files the agents edit, and warns if two sessions edit the same one.
- [Search conversations](docs/sessions.md#search-conversations). Use “Search sessions or go to a view” for commands, saved prompts and replies. Search sends the query to connected machines and stores a private index on each one.
- [Work with Git and worktrees](docs/git.md). In the Git panel, stage files, commit and push, and see the open pull request with its CI. “Commit and push…” there reviews the files and can also move changes to a new worktree for a pull request.

Press `Cmd Shift P` to open the command palette. The bar also shows CPU use, RAM use and free disk space. They update every 15 seconds while the window is visible. Click them, or choose “Processes: Show or end…” in the palette, to see the top processes and end one. “End process” asks first. It is not there for the processes of Herdr and of other users, or for the one that keeps you signed in.

## Use the tabs and right panel

Open [Git](docs/git.md) beside the tabs. Click a file in the Explorer to see it in a tab. The `+` menu opens other files, shells and agent sessions. Right-click a tab, a terminal, a file or an agent for its actions. Files and agents also have a `…` button on the row under the pointer. See [Tabs, search and keys](docs/tabs.md). Each space remembers its open panels. If the Git button is hidden, choose “Workbench: Show the Git button” in the command palette. Use the rail at the right edge of the window for these tools.

- [Notes and Stickies](docs/notes.md) save Markdown files and one stack of cards.
- [Artifacts](docs/artifacts.md) shows a document that the agent wrote, with diagrams, screenshots and video, beside its Claude Code or Codex session and in the look of the terminal.
- [Checks](docs/checks.md) says if the work of a session can be released: a rate out of 10, what is missing, and what the agent checked, each with its proof.
- [Rules & skills](docs/sources.md) shows which rules, skills, roles and plugins a session loads, and from which folder each one comes. You can turn the ones of Workbench on or off, and write how agents try a change in the repository.
- [Connections](docs/connections.md) shows each MCP server once, with the accounts that have it, its sign-in and what needs you. It also shows the servers of the repository, and the project and account of services such as Vercel. You can add, remove, turn on or off, and sign in or out where the tool allows it.
- [Sharpen](docs/sharpen.md) sends a draft to a model using a connected account. You can inspect the result before you paste it. It can also rewrite the text in the input box of an agent in place, and never presses Enter.
- [Voice](docs/voice.md) writes what you say into the input box of any agent while you hold a key. It works on your Mac, without quota, and never presses Enter. It needs macOS 27, and you [turn on the key](docs/voice.md) first.
- [Insights](docs/sessions.md#insights) shows usage, sessions, prompt patterns and suggestions.

Sharpen and a new session from a summary or a transcript can use provider quota. The skills that Checks and Artifacts need, and those to [size a task and plan large work](docs/workflows.md), load in each session that you start from Workbench.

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

To put one account first in a project, run `"$workbench" --project-account codex-team` in its folder. See [the account of a project](docs/accounts.md#choose-the-account-of-a-project).

The picker shows tool logos in Herdr Desktop on macOS. In another terminal it shows symbols, or the logos of the font [HerdrTools](workbench-cli/assets/HerdrTools.ttf) if you install it. Use `WORKBENCH_LOGOS=text` for text symbols. Set `WORKBENCH_LAYOUT` to `tree` (default) or `flat` and `WORKBENCH_BRANCH_INFO` to a space-separated selection of `base`, `merged` and `pr`.

- Right expands a row. Left closes it. Ctrl-S changes its pin. Ctrl-/ toggles the preview. Clear the search and press Ctrl-O to select the next waiting agent.
- On a repository or checkout, press Enter to start the selected account or Ctrl-G for the Codex account of the project, else `codex-default`. In `--here`, select an account and press Enter.
- On other rows, Enter starts the selected profile, resumes a saved session or focuses a live Herdr pane. Ctrl-T opens a shell in the folder. Run `exit` to return. With the [Zsh integration](docs/sessions.md#use-the-zsh-integration), Ctrl-T changes your current folder. Esc cancels.
- Tab and Shift-Tab cycle profiles. For a saved Claude session, they select only Claude profiles. Switching profiles copies the transcript, subagents and tool results to the other home. The original stays. A newer copy wins and conflicting histories stop the resume. If another transfer to the same account is in progress, Workbench waits up to two seconds for it to finish.

To resume a session, use its folder and copy the target from column 2 and the account ID from column 4 of the same row. Different accounts can have a session with the same target. Saved history is available for Claude, Codex and Antigravity.

```sh
"$workbench" --list repos
"$workbench" --list sessions
"$workbench" --here --session '<target>' --account '<account-id>'
```

Codex starts and resumes with `--ask-for-approval=on-request`, unless you set [start options](docs/accounts.md#set-start-options), and adds `--no-daemon` inside Herdr. Focusing a live pane keeps its current settings.

## Use the Herdr phone app

Workbench has its own Herdr Core. The phone app connects over SSH and reaches the core of plain Herdr, so it does not show the spaces of Workbench. If your login shell is Zsh, add this to `~/.zshenv` on the computer that runs Workbench:

```sh
if [[ -n "${SSH_CONNECTION:-}" && -z "${HC_SOCKET:-}" ]]; then
  () {
    local REPLY sock="$HOME/Library/Application Support/herdr-workbench/run/hc.sock"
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

To update, run `git pull` and `./install.sh` in the checkout. An update stops before it replaces an unrecognized or locally edited file, so it keeps no old versions. `"$workbench" --version` prints the installed version: only the commit, such as `b430eee`, until the first release. Later it is `v0.2.0`, or `v0.2.0-3-gb430eee` for the third commit after it. `-dirty` at the end means that the checkout had other changes, and “commit unknown” means that the installer could not ask Git, as in a downloaded archive. To go back, check out an earlier commit, or the tag of an earlier [release](https://github.com/jpc4729/herdr-workbench/releases) when there is one, and install it. `git checkout main` returns to the newest code. An update removes the files that an earlier version installed and this one does not have. It keeps a file that you edited or that is behind a link, and names it. An older version may not remove any. If the installer then refuses to replace a file, in either direction, move that file out of the folder and run it again. The launcher regenerates `workbench.json` from the private Herdr layout and saves a backup when it changes.

```text
<root>/
  bin/                    launcher, Rust programs, helpers and layout filter
  accounts/               private tool folders, credentials, history and usage
    claude-default/
    codex-1/
  herdr-app/              settings, 23 mods, layouts, notes, drafts and git.log
  setup.json              your projects and profile folders, and what is off
  setup/                  what each session loads, built from the next three and your profile
  roles/                  worker and reviewer
  rules/                  the flow of a main session
  skills/                 artifact, dev-sandbox, plan-work, report-checks, sharpen-prompt,
                          ship-check, triage, verify-app, verify-recipe and workbench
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
2. Run `"$workbench" --list accounts` to see the account IDs, and `"$workbench" --list not-ready` for those whose sign-in did not finish, because they can have a login too. Then run `"$workbench" --remove-account ID` for each Claude Code and Codex account. For Antigravity and Grok, sign out in their CLI as [above](docs/accounts.md#remove-an-account). For an account that you added with `--use`, this only removes the record and the links of Workbench in a Codex folder.
3. If you added them, remove the [login agent](docs/sessions.md#reopen-at-macos-login), the Zsh startup line and the [rule for the phone app](#use-the-herdr-phone-app) in `~/.zshenv`.
4. Close the Workbench window. Stop its core, which ends the sessions in it:

   ```sh
   root=$("$workbench" --root)
   XDG_CONFIG_HOME="$root/config" XDG_STATE_HOME="$root/state" hc server stop
   ```

5. Delete that folder and the checkout. Its links lead to your own settings: delete the links, not what they point at. Leave other Herdr folders alone.

Browser sessions, OS Keychain entries, the independent Herdr core, changes you made in Git repositories, the microphone permission of Herdr and the speech models of macOS can survive removal. The source checkout and its build files are separate.

## Rules, skills and roles

Each session that you start from Workbench loads the skills of this repo and its `worker` and `reviewer` roles. A main session also loads [the flow](rules/flow.md), which says how to split a task, when to use each skill and when to start a subagent. A `claude` or `codex` that you start yourself does not. Workbench gives them as start options, so your own `CLAUDE.md`, `AGENTS.md` and skills stay as they are and still load.

To add your own, make a folder and name it once with `./install.sh --profile ~/my-workbench`. Each file is optional:

| File               | Effect                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| `rules.md`         | Rules for each main session, after the flow. A worker does not get them.                       |
| `rules.<tool>.md`  | More rules for `claude`, `codex`, `agy` or `grok`                                              |
| `roles.md`         | More limits for the worker and the reviewer                                                    |
| `roles.json`       | `{"claude": {"worker": {"model": "opus", "effort": "medium"}}}`, for each tool                 |
| `options.json`     | `{"claude": ["--permission-mode", "auto"]}`, [start options](docs/accounts.md#set-start-options) for each tool |
| `theme.json`       | `{"theme": "dark-2026"}`, [the colors of VS Code](docs/accounts.md#use-the-colors-of-vs-code) for Claude Code, Codex and Grok |
| `branches.json`    | [A rule for the names of new branches](docs/git.md#a-rule-for-branch-names)                    |
| `skills/<name>/`   | More skills. One with the name of a Workbench skill replaces it.                               |
| `ui/<name>/`       | The same, to keep skills about interfaces apart. A name can be in only one of the two.         |
| `accounts/<tool>/` | [Settings that a new account can start with](docs/accounts.md#start-with-your-own-settings)                    |

If your `rules.md` has its own way of working, turn off the one of Workbench with `"$workbench" --setup off flow`.

Without a profile, a main session has no rules from Workbench about what needs your approval. Only the worker and the reviewer have [such limits](roles/limits.md). The permission mode of the tool still applies, but it can allow more than you expect, such as a push to Git. For your own limits, start with a `rules.md` such as this one:

```markdown
- Get my approval before irreversible data loss, spending money, changing production or shared systems, publishing as me, or changing credentials or access.
- Commit, push and open pull requests only when I ask for it.
```

Sessions also have the skills in `~/.agents/skills`, a folder that several tools share. Codex, Antigravity and Grok read it by themselves. Workbench adds it for Claude Code, which shows them as `agents:<name>`. A new skill there needs no build. An Antigravity account that you connected in Workbench has a home folder of its own and does not see it.

Claude Code and Codex show the skills of Workbench and your profile as `workbench:<name>`. An edit of a skill counts at once, except the `SKILL.md` for Antigravity, which needs a copy. After such an edit or any other one, run `"$workbench" --setup`. It builds `<root>/setup`, and a mistake in a file leaves the last good one. If a file is missing later, Workbench does not start the session and says which one.

| Tool        | How Workbench gives the setup                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------- |
| Claude Code | `--plugin-dir` for skills, `--agents` for roles and `--append-system-prompt-file` for rules              |
| Codex       | `-c` options, and one link in the Codex home, `plugins/cache/workbench`, that other sessions do not load. With a [`theme.json`](docs/accounts.md#use-the-colors-of-vs-code), also links in `themes/`. |
| Antigravity | `--add-dir`                                                                                              |
| Grok        | `--rules`, with a list of the skills and roles by path                                                   |

## Optional Workbench workers

The optional [Workbench skill](skills/workbench/SKILL.md) coordinates workers in Herdr terminals. Use Python 3.11 or later for Codex workers. Workers can edit files and spend provider quota.

1. Connect or add an account of each tool that you want as a worker. A worker uses [the account of the project](docs/accounts.md#choose-the-account-of-a-project) that it works in, else the account of the main session if that runs the same tool, else `<tool>-default`. If the account of the project cannot start, no worker starts. `herd.py start` and `herd.py status` name the account.
2. Start a session from Workbench and invoke the skill, with `/workbench:workbench` in Claude Code or `$workbench:workbench` in Codex. Agents can only suggest it. Only this main session starts agents. It can run three workers or reviewers at once across all runs. Idle and blocked terminals still count. Give each editing worker one `--owns <path>` for each file or folder that it can change.
3. Follow the workers in Spaces or Agents. The [row of each worker](docs/sessions.md#read-the-sidebar) says if its report is not checked, if it needs an answer or if it exited.

The installer adds the skill, the roles, the [templates](herdr-core/templates) and the `scratch` command. If Herdr Core already runs, it needs `<root>/bin` on its PATH.

The skill checks that Core and the templates use the same install. It keeps each run in a temporary folder and records each report separately. Keep its [references](skills/workbench/references) with the skill. Cleanup refuses to delete a folder if a worker may still be active or the folder contains unexpected files or links.

Worker commands leave the prompt history alone. Only `python3 -I <root>/skills/workbench/scripts/herd.py clean-history` replaces recognized worker prompts with spaces in the prompt history of the Claude and Codex accounts in Workbench, also in a folder of yours that you added with `--use`. An exact copy of a worker notice can match too. The transcripts stay intact.

## Checks

Run these from the repo root with Node.js 24 and Python 3.11 or later:

```sh
(cd workbench-cli && env -u CARGO_BUILD_TARGET cargo build --locked --release --target-dir target)
cargo fmt --check --manifest-path workbench-cli/Cargo.toml
cargo clippy --locked --all-targets --manifest-path workbench-cli/Cargo.toml -- -D warnings
tests/run
```

`tests/run` runs all test files, or only those whose path contains one of the words that you give it, such as `tests/run tests/herdr-app/mods/git`. [Contributing](CONTRIBUTING.md#tests) lists the groups. On macOS it tests the helpers with `/usr/bin/python3`, the oldest Python that the app can start them with. The tests use fake tools, a fake Herdr window and temporary homes, and the release build from the first command. If `herdr-app` is installed, `tests/install/package.sh` also loads each mod in it. Install `wt` ([Worktrunk](docs/projects.md#create-a-worktree)) to run the worktree cases. Without it, the mod tests skip them.

`python3 -I tests/skills/workbench/hc.py` is not part of this. It starts, restarts and stops a temporary Herdr Core.

## License

[MIT](LICENSE). The tool logos and font use [LobeHub assets](workbench-cli/assets/LICENSE-LobeHub.txt). The Lucide icons use the [ISC license](herdr-app/mods/spaces/icons/LICENSE). The [file icons](herdr-app/mods/files/icons/LICENSE) and the [logos of services](herdr-app/mods/connections/logos/LICENSES.md) have separate licenses. The mods that adapt Herdr code include their own Apache License 2.0 files.
