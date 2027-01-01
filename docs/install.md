# Install, update and remove

Workbench is a layout for [Herdr Desktop](https://herdr.dev/) with its mods. There is no program to build and no other window.

## Install on macOS

You need:

- Herdr Desktop and its core, with `herdr-app` and `hc` on your PATH
- the CLI of each agent that you want to use
- Git and Python 3.9 or later. `xcode-select --install` gives both. Wait until its dialog is done.

Some features need one more program:

| Program | What needs it |
| --- | --- |
| [`rg`](https://github.com/BurntSushi/ripgrep#installation) | The search for text in files |
| `jq` | The [status line of Claude Code](accounts.md#the-status-line-of-claude-code). macOS has it since version 15. |
| [`wt`](https://worktrunk.dev/) 0.81 or later | [Worktrees](setup/projects.md#create-a-worktree) |
| `gh`, signed in | Pull requests and the checks of remote branches |
| `zstd` | Search, Sessions and Insights, for the old logs that Codex compressed |
| macOS 27 with its developer tools | [Voice](guides/voice.md) |

If you used the separate Workbench window of an earlier version, follow [Copy the data of the old window](setup/copy-herdr-data.md) in place of the next steps.

Clone this repository anywhere and pack the layout into the folder of Herdr:

```sh
git clone https://github.com/jpc4729/herdr-workbench.git
cd herdr-workbench
scripts/pack-layout ~/.config/herdr-app
```

To read all files before you do that, give a new folder in place of `~/.config/herdr-app`. The mods can run programs, read files outside the folder of Herdr and use the network.

Then open Herdr and choose the layout. `Ctrl Shift L` goes to the next layout, and so back to yours.

```sh
herdr-app do layout.switch '{"name":"workbench"}'
```

The command adds `layouts/workbench.json`, the folders `mods/workbench-*` and two themes. It changes no setting, no other mod and no other layout. If your `layouts/main.json` is based on the main layout of Herdr, the Workbench layout starts with your sizes and your order. It stops and changes nothing if a mod with the same name is not from Workbench, if a mod or the layout is a link, or if it cannot merge the layout.

Connect an account and start a session. This first start makes the [data folder](setup/storage.md) and builds the rules, skills and roles in it. It also adds a template for each worker and reviewer to `~/.config/herdr-core/templates`.

To open Herdr when you log in, add it in System Settings > General > Login Items. Your [sessions come back](sessions.md#recover-after-a-restart) too.

## Choose your own folders

Both are optional. Give them once. Workbench saves the paths in `setup.json` in its [data folder](setup/storage.md) and uses them at each update:

```sh
scripts/pack-layout ~/.config/herdr-app --projects ~/code --profile ~/my-workbench
```

- `--projects` is the folder with your checkouts as `<owner>/<repo>/<folder>`. Without it, Spaces looks in `~/.local/share/herdr-workbench/projects`. Workbench does not move your folder, and creates a worktree there only when you ask for one.
- `--profile` is the folder with [your own rules, skills and settings](setup/profile.md). The next start of a session reads it.

To go back to the default, remove the line in `setup.json` and run the command again.

## Update

```sh
git pull
scripts/pack-layout ~/.config/herdr-app
```

The command replaces the mods that changed and removes those that Workbench does not have any more. Your data, settings and sessions stay. If you edited a file in a mod, it changes nothing and names that mod. Move it out of the folder of Herdr and run the command again.

It keeps the sizes and the order in your `layouts/workbench.json`. Before it changes that file, it saves the old one as `workbench.json.bak` beside it. A theme that you changed stays. A session that runs keeps its rules, and a worker template that you changed stays too.

To go back, check out an earlier commit and run the command again. `git checkout main` returns to the newest code. A [release](https://github.com/jpc4729/herdr-workbench/releases) also has the packed layout as `herdr-workbench.zip`. That copy uses only the default `projects` folder.

## Files

These pages call the data folder `<root>`. In a normal install it is `~/.local/share/herdr-workbench`.

```text
~/.config/herdr-app/
  layouts/workbench.json  the layout
  mods/workbench-*/       the mods. workbench-sources also has the skills, roles and rules
  themes/                 dark-2026 and light-2026
  data/workbench-*/       what the window keeps, such as stickies and drafts
  notes/                  your notes
~/.config/herdr-core/
  templates/              one file for each worker and reviewer

~/.local/share/herdr-workbench/
  accounts/               private tool folders, credentials, history and usage
    claude-default/
    codex-1/
  setup.json              your projects and profile folders, and what is off
  setup/                  what each session loads, built from the mod and your profile
  project-accounts.json   the account of each project
  pins                    pinned repositories
  projects/               optional local clones and worktrees
  herdr-app/data/         artifacts, checks and verify recipes
  state/plans/            plans of large work
  state/workbench/insights/  daily totals and session details
  state/workbench/sharpen/   prompts and results
  state/workbench/handoffs/  what a new session got from another one
  cache/workbench-search/    history index
  cache/session-work/        what Checks, Artifacts and the Explorer read of sessions
```

Accounts contacts the providers for usage, and a list of saved sessions can start Codex or Antigravity. Keep account folders, Git output and backups private.

## Share the layout

`scripts/pack-layout --share FOLDER` writes the layout and its mods in a new folder, with a [recipe](../herdr-app/layouts/RECIPE.md) and a picture. It has no path of yours. Never share a copy of your own `~/.config/herdr-app`.

## Uninstall

1. Copy what you want to keep out of `<root>`, such as plans, projects and the history of accounts that you connected.
2. Open Accounts and remove each Claude Code and Codex account, also those whose sign-in did not finish, because they can have a login too. For Antigravity and Grok, sign out in their CLI as [Accounts](accounts.md#remove-an-account) says. For an account that uses a folder that you have, this only removes the record.
3. Close the sessions of Workbench and go to another layout with `Ctrl Shift L`.
4. In `~/.config/herdr-app`, delete `layouts/workbench.json`, the folders `mods/workbench-*`, `data/workbench-*` and `workbench-previews`, and the two themes. In `~/.config/herdr-core/templates`, delete the files that end in `-worker.md` and `-reviewer.md`, if you did not write them yourself.
5. Delete `<root>` and the checkout. Your notes stay in `~/.config/herdr-app/notes`.

Browser sessions, entries of the macOS Keychain, changes that you made in Git repositories, the microphone permission of Herdr and the speech models of macOS can survive this.
