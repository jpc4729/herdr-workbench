# Install, update and remove

## Install on macOS

Install [Herdr Desktop and its core](https://herdr.dev/) first. The installer looks for `herdr-app`, `hc`, Git, zsh, jq, ripgrep (`rg`), [fzf 0.71 or later](https://github.com/junegunn/fzf), Python 3.9 or later, Rust 1.88 or later, Cargo and a C compiler (`cc`). Run it with Bash. Only install the provider CLIs you plan to use.

On a new Mac, these commands install what is missing. The first one gives Git, Python and the C compiler: wait until its dialog is done. macOS already has zsh. The second one needs [Homebrew](https://brew.sh). Then follow the [installer of Rust](https://rustup.rs). `herdr-app` and `hc` must be on your PATH too.

```sh
xcode-select --install
brew install jq ripgrep fzf
```

For worktree actions, install [Worktrunk](setup/projects.md#create-a-worktree). For GitHub pull requests and remote branch checks, sign in to `gh`. Session recovery uses `hc` and `lsof`. Insights uses `zstd` to read compressed history. Artifacts and Checks use WebKit and `sips` of macOS to prepare pages and pictures. Voice needs macOS 27 and its developer tools.

Clone this repository anywhere. The preview lists the files relative to the future root. It skips builds, dependency checks and installation.

```sh
git clone https://github.com/jpc4729/herdr-workbench.git
cd herdr-workbench
./install.sh -n
```

Read the list, then install:

```sh
./install.sh
```

Run the `--desktop` command printed by the installer. Use that command each time you want the Workbench window. The first launch creates a separate Herdr app home and selects the Workbench layout. No shell edits, system links or changes to your usual Herdr settings are needed.

By default on macOS, the command is

```sh
workbench="$HOME/Library/Application Support/herdr-workbench/bin/workbench"
"$workbench" --desktop
```

These pages call the installed folder `<root>`. `"$workbench" --root` prints it. If you set `XDG_DATA_HOME`, the installer uses its `herdr-workbench` subfolder. To choose another location, prefix the install command with `WORKBENCH_ROOT="/absolute/path/to/a/new/folder"`. Keep the same setting for updates. Use a dedicated folder. The [storage note](setup/storage.md) explains the defaults and credential stores.

Spaces and the picker list the checkouts in `<root>/projects/<owner>/<repo>/<folder>`. If you keep yours in another folder with the same three levels, name it once with `./install.sh --projects ~/code`. Workbench reads that folder and does not move it. It creates a worktree there only when you ask for one.

You can [reopen Workbench at macOS login](sessions.md#reopen-at-macos-login) and [recover sessions in Zsh](sessions.md#recover-after-a-restart). Both are optional. The installed launcher’s `--login-plist` option prints a LaunchAgent without saving or enabling it.

## Update

To update, run `git pull` and `./install.sh` in the checkout. An update stops before it replaces an unrecognized or locally edited file, so it keeps no old versions. `"$workbench" --version` prints the installed version: only the commit, such as `b430eee`, until the first release. Later it is `v0.2.0`, or `v0.2.0-3-gb430eee` for the third commit after it. `-dirty` at the end means that the checkout had other changes, and “commit unknown” means that the installer could not ask Git, as in a downloaded archive. To go back, check out an earlier commit, or the tag of an earlier [release](https://github.com/jpc4729/herdr-workbench/releases) when there is one, and install it. `git checkout main` returns to the newest code. An update removes the files that an earlier version installed and this one does not have. It keeps a file that you edited or that is behind a link, and names it. An older version may not remove any. If the installer then refuses to replace a file, in either direction, move that file out of the folder and run it again. The launcher regenerates `workbench.json` from the private Herdr layout and saves a backup when it changes.

## Files

Run `"$workbench" --root` to check the installed folder. Each launcher stays with its own installation. The installer builds from the lockfile under `workbench-cli/target/` in the checkout. Its install record is `bin/.workbench-install`. `"$workbench" --help` lists the options.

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
  cache/workbench-search/    history and work indexes
  cache/ tmp/             cache and working files
  run/                    sockets of Herdr Core
  pins                    pinned repositories
  projects/               optional local clones and worktrees
```

The picker can contact providers for usage. Saved sessions can start Codex or Antigravity. Keep account folders, Git output and backups private. Without curl, the picker shows new usage the next time you open it. For long paths, the picker can show cached usage if its refresh socket cannot fit. Use Accounts to refresh it.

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

## Uninstall

1. Copy what you want to keep out of the folder that `"$workbench" --root` prints, such as notes, plans, projects and the history of accounts that you connected.
2. Run `"$workbench" --list accounts` to see the account IDs, and `"$workbench" --list not-ready` for those whose sign-in did not finish, because they can have a login too. Then run `"$workbench" --remove-account ID` for each Claude Code and Codex account. For Antigravity and Grok, sign out in their CLI as [Accounts](accounts.md#remove-an-account) says. For an account that you added with `--use`, this only removes the record and the links of Workbench in a Codex folder.
3. If you added them, remove the [login agent](sessions.md#reopen-at-macos-login), the Zsh startup line and the [rule for the phone app](#use-the-herdr-phone-app) in `~/.zshenv`.
4. Close the Workbench window. Stop its core, which ends the sessions in it:

   ```sh
   root=$("$workbench" --root)
   XDG_CONFIG_HOME="$root/config" XDG_STATE_HOME="$root/state" hc server stop
   ```

5. Delete that folder and the checkout. Its links lead to your own settings: delete the links, not what they point at. Leave other Herdr folders alone.

Browser sessions, OS Keychain entries, the independent Herdr core, changes you made in Git repositories, the microphone permission of Herdr and the speech models of macOS can survive removal. The source checkout and its build files are separate.
