# Herdr Workbench

**One calm window for all your coding agents.** Herdr Workbench adds mods and skills to [Herdr Desktop](https://herdr.dev) on macOS. Run Claude Code, Codex, Antigravity and Grok side by side, see which one needs you, and get proof before you release the work.

[Features](#features) · [Workflow](#workflow) · [Install](#install) · [Documentation](#documentation) · [Changelog](CHANGELOG.md)

![The Workbench window: repositories and agents at the left, a Claude Code session in the middle, and its artifact with a diagram and a table at the right](docs/images/hero.png)

## Features

<table>
  <tr>
    <td width="33%" valign="top">
      <h3><a href="docs/sessions.md">A quiet sidebar</a></h3>
      <img src="docs/images/sidebar.png" alt="The sidebar: repositories with their agents and sub-agents, and below them the agents by state">
      <p>Repositories, agents and sub-agents in one list, with one small mark for each state.</p>
    </td>
    <td width="33%" valign="top">
      <h3><a href="docs/artifacts.md">Native artifacts</a></h3>
      <img src="docs/images/artifacts.png" alt="An artifact with two screenshots of a cart, before and after a fix, and a table">
      <p>The agent writes a document with diagrams, tables, pictures or video. It opens beside the terminal, in the same font and colors.</p>
    </td>
    <td width="33%" valign="top">
      <h3><a href="docs/checks.md">Checks with proof</a></h3>
      <img src="docs/images/checks.png" alt="The Checks panel: 8 out of 10, one missing check, and the output of a command as proof">
      <p>Can you release it? See a rating out of 10, what is missing, and the command, picture or review behind each check.</p>
    </td>
  </tr>
  <tr>
    <td width="33%" valign="top">
      <h3><a href="docs/connections.md">MCP connections</a></h3>
      <img src="docs/images/connections.png" alt="The Connections panel: MCP servers as rows, five accounts as columns, and one sign-in to do">
      <p>See each MCP server once, with a column for each account. Add one, turn it on or off, or sign in, where the tool allows it.</p>
    </td>
    <td width="33%" valign="top">
      <h3><a href="docs/sources.md">Rules &amp; skills</a></h3>
      <img src="docs/images/skills.png" alt="The Rules and skills panel: the flow and each skill with a switch">
      <p>See which rules and skills a session loads, and from which folder. Turn the Workbench ones on or off.</p>
    </td>
    <td width="33%" valign="top">
      <h3><a href="docs/git.md">Git and pull requests</a></h3>
      <img src="docs/images/git.png" alt="The Git panel: a pull request with its CI, changed files, a diff and a field for the commit message">
      <p>Stage, commit and push beside the agent. See the pull request with its CI, and give each task its own worktree.</p>
    </td>
  </tr>
</table>

Artifacts and Checks work with Claude Code and Codex.

### [Voice](docs/guides/voice.md)

After a one-time setup, hold <kbd>Ctrl</kbd> <kbd>Space</kbd> and talk to any agent. Your Mac turns speech into text in the input box, with no server or quota. You press Enter to send it. Needs macOS 27.

![The voice card over a terminal. It listens and shows the words so far](docs/images/voice.png)

### [Stickies](docs/notes.md#stickies)

Short notes that stay on top of your terminals, in every project. They save as you type.

![Four colored cards at the top right of a terminal](docs/images/stickies.png)

<sub>Screenshots of the real mods, with demo data and scripted agent sessions.</sub>

### Also in the window

- [Search](docs/sessions.md#search-conversations) the conversations of all tools and accounts, and resume one in its folder.
- [Fork or hand over](docs/sessions.md#start-from-another-session) a session, also to another tool.
- [Explorer](docs/files.md) shows the files of all repositories, and warns if two sessions edit the same file.
- [Sharpen](docs/sharpen.md) turns a rough prompt into a short, direct one.
- [Insights](docs/sessions.md#insights) shows usage and prompt patterns.

## Workflow

Each session that you start from Workbench loads these skills. A main session, the one that you talk to, also follows [a short flow](rules/flow.md): rate the size and risk, build the smallest complete change, prove it, report it. The size decides the plan. The risk decides the proof.

| Skill                                                                      | What it does                                                               |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [`triage`](skills/triage/SKILL.md)                                         | Rates the size and risk of a task                                          |
| [`plan-work`](skills/plan-work/SKILL.md)                                   | Keeps large work in a plan file that a new session can continue            |
| [`dev-sandbox`](skills/dev-sandbox/SKILL.md)                               | Runs the project with its own ports and test data                          |
| [`verify-app`](skills/verify-app/SKILL.md)                                 | Uses the running program as a user does, and tries to break it               |
| [`ship-check`](skills/ship-check/SKILL.md)                                 | Checks the change against the request, and adds a review if the risk calls for it |
| [`report-checks`](skills/report-checks/SKILL.md)                           | Saves the result and its proof in Checks                                   |
| [`artifact`](skills/artifact/SKILL.md)                                     | Makes the document beside the session                                      |
| [`workbench`](skills/workbench/SKILL.md)                                   | On request, runs [workers](docs/guides/workers.md) of any tool in their own terminals |

[Workflows](docs/guides/workflows.md) explains the sizes, the risks and the plan files. To add your own rules and skills, make a [profile folder](docs/setup/profile.md).

## Install

You need macOS and:

- [Herdr Desktop and its core](https://herdr.dev/), with `herdr-app` and `hc` on your PATH (check with `command -v herdr-app hc`)
- the CLI of each agent that you want to use, such as Claude Code or Codex
- [Homebrew](https://brew.sh) and [Rust](https://rustup.rs) 1.88 or later

Get Git, Python and a C compiler from Apple. Wait until the dialog of this command is done:

```sh
xcode-select --install
```

Then install the other tools and Workbench. `-n` shows the files and installs nothing:

```sh
brew install jq ripgrep fzf
git clone https://github.com/jpc4729/herdr-workbench.git
cd herdr-workbench
./install.sh -n
```

Read the list, then install:

```sh
./install.sh
```

> [!IMPORTANT]
> Workbench adds no approval rules to a main session. Your own rules and the permission mode of the tool still apply, but they can allow a push to Git. [Set your own limits](docs/setup/profile.md#set-your-own-limits) before you start.

1. Run the `--desktop` command that the installer prints. Use it each time to open Workbench.
2. Click `+` in the sidebar, choose “Connect account” and sign in, or [use a login that you already have](docs/accounts.md#connect-an-account).
3. Click `+` again, enter a project folder and choose the account.

Workbench installs into one private folder. Your projects, shell and usual Herdr settings stay as they are. To update, run `git pull` and `./install.sh`. See [all requirements, options and removal](docs/install.md).

## Documentation

| Topic            | Pages                                                                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Start            | [Install, update and remove](docs/install.md) · [Accounts](docs/accounts.md) · [Project folders](docs/setup/projects.md) · [Picker](docs/guides/picker.md) |
| Window           | [Sessions](docs/sessions.md) · [Tabs, search and keys](docs/guides/tabs.md) · [Explorer](docs/files.md) · [Git and worktrees](docs/git.md)     |
| Panels and tools | [Artifacts](docs/artifacts.md) · [Checks](docs/checks.md) · [Connections](docs/connections.md) · [Rules & skills](docs/sources.md) · [Notes and Stickies](docs/notes.md) · [Sharpen](docs/sharpen.md) · [Voice](docs/guides/voice.md) |
| Agents           | [Workflows](docs/guides/workflows.md) · [Profile](docs/setup/profile.md) · [Workers](docs/guides/workers.md)                                                |
| Project          | [Storage and sign-in](docs/setup/storage.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)                                      |

## License

[MIT](LICENSE). The [tool logos and font](workbench-cli/assets/LICENSE-LobeHub.txt), [Lucide icons](herdr-app/mods/spaces/icons/LICENSE), [file icons](herdr-app/mods/files/icons/LICENSE) and [service logos](herdr-app/mods/connections/logos/LICENSES.md) have their own licenses. The mods that adapt Herdr code include their Apache License 2.0 files.
