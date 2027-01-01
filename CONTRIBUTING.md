# Contributing to Herdr Workbench

Start with the [prerequisites](docs/install.md#install-on-macos) and the [checks](#checks). Follow the [code conventions](docs/conventions.md). Test provider flows with fake commands and a temporary home.

## Where things are

Each folder has one job.

| Path             | What it has                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `herdr-app/`     | What Herdr Desktop loads: the mods, the modules that they share, the themes and the layout with its recipe |
| `herdr-core/`    | The templates that start a worker or a reviewer in a Herdr terminal                          |
| `skills/`        | The skills for the agents. `AGENTS.md` says when to use them and when to add one. `run-herdr-app` is only for this checkout. |
| `roles/`         | The rules of the worker and the reviewer                                                     |
| `rules/`         | The flow, which each main session loads. Test it for all four tools, and keep it short.      |
| `themes/`        | The colors of VS Code for the tools, which a start gives them                                |
| `bin/`           | `scratch`, which gives an agent a temporary folder                                           |
| `scripts/`       | Programs for this checkout: `pack-layout` installs, `copy-herdr-data` brings the data of the old window, `release` prepares a [release](#releases) and `mod-performance` measures two windows with the modules of `performance/`. `generate-file-icons.py` makes the file icons of `shared/ui/icons/`. `app_home/` has the modules of the first two, and `workbench_skills/` shows a skill where its Workbench is. |
| `docs/`          | Window reference pages, `setup/`, task `guides/` and README pictures in `images/`            |
| `tests/`         | The tests of `bin/`, `herdr-app/`, `scripts/` and `skills/`, in a folder with the same name   |

`scripts/pack-layout` has no list of files. A mod is its whole folder and the files of `shared/` that it imports, so a new file, icon or script is part of it at once. The Sources mod also carries `skills/`, `roles/`, `rules/`, `themes/` and the templates, because a session loads them from there. `scripts/app_home/contents.py` says what goes where.

The Accounts mod owns the accounts, for each window, skill and worker. `scripts/accounts.py` lists, adds and removes them. `scripts/session.py` starts, resumes, continues and forks a session, and only it checks the account. `scripts/search.py` searches the saved sessions of this Mac, and says which one a terminal has. `scripts/work.py` says what the session in a terminal did, for Checks, Artifacts and the Explorer. A new Claude Code session runs under `foreground.zsh`, which waits for it so that Herdr Core can recover it after a restart.

These mods have a program of their own, which uses the scripts of the Accounts mod:

| Program | Job |
| --- | --- |
| `sources/scripts/sources.py` | Builds the agent environment: rules, skills and roles |
| `connections/scripts/connections.py` | Lists and changes MCP servers |
| `sharpen/scripts/sharpen.py` | Rewrites a prompt. The editor that a terminal starts is beside it |
| `prompt-insights/scripts/insights.py` | Counts the tokens in the logs of Claude Code and Codex |
| `artifacts/scripts/saved_sets/` | Saves the sets of the skills `artifact` and `report-checks`, which import it from the installed mod. The skills work only in an installed Workbench, so test them with `tests/run tests/skills` |

### `herdr-app/`

Each folder in `mods/` is one mod. Its installed name is `workbench-<folder>`. Herdr loads each mod separately, so a mod never imports from another one. What two mods need is in `shared/`, and each of them gets a copy.

| Mod                                                                     | What it draws                                                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `spaces`                                                                | The bar at the left edge, and Spaces and Sessions with their menus, Git actions and search |
| `files`                                                                 | The Explorer in the sidebar: the files of all repositories                                 |
| `agents`, `vitals`                                                      | The Agents list, and CPU, RAM and disk in the bar                                          |
| `start`                                                                 | The popup that starts a session: folder, branch and account                                |
| `finish`, `confirm`, `git`                                              | The dialogs of the sidebar: commit, a question before a risky action, and the settings and output of Git |
| `accounts`                                                              | The Accounts dialog                                                                        |
| `tabs`, `menu`, `pane`, `find`                                          | The row of tabs, its `+` menu, the header of each terminal and “Go to file, tab or text”                |
| `editor`                                                                | A file in its own tab                                                                      |
| `notes`                                                                 | Notes, Stickies, the button at the top right and the rail that opens the panels below      |
| `changes` (the Git panel), `checks`, `sources`, `connections`, `sharpen` | The panels at the right                                                                    |
| `voice`                                                                 | The card that shows what you say while you talk                                            |
| `artifacts`                                                             | The pane beside a terminal for the documents of its session                                |
| `prompt-insights`                                                       | The Insights tab                                                                           |

[The folders of a mod](docs/conventions.md#the-folders-of-a-mod) says where each file goes and why. Work that must go on after its dialog closes starts with `outlive` of `shared/window/outlive.js`, because Herdr ends each task, wait and timer of a closed dialog, also with `owner: null`. Herdr draws a mod again only after `cx.notify()`, after a `setShared`, or when something that the mod read from Herdr changes, such as `spaces()`. A move of the keyboard and a new size of the window are no such change. The tests draw a view after each handler and command, and fail if the picture changed without a `cx.notify()` of that view. A test that moves the keyboard or the clock itself calls it too. The [macOS preview](skills/run-herdr-app/SKILL.md) starts this checkout in a separate window.

The folders in `shared/` group modules by subject. Use `sessions/` for accounts, live terminals, their rows and history, `projects/` for the repositories and their pins, `git/` for checkouts, their changed files and pull requests, `window/` for layout, commands and the tabs of files, `storage/` for the sets that skills save, `notes/` for the notes folder, and `sharpen/` for prompt sources. In Spaces, `bar/`, `git/` and `list/` share a host.

In Voice, `scripts/listen.swift` hears the user, and `scripts/listen.py` builds it on their Mac. After a change to it, run `WORKBENCH_VOICE_SPEECH=1 tests/run mods/voice/scripts` on macOS 27. It uses real speech from a file and no microphone. CI runs on Linux and cannot build it.

Use the controls in `shared/ui/` before you draw a new one. Put a control there when two mods need it.

| Path | What it has |
| --- | --- |
| `look.js`, `icon.js`, `keyboard.js`, `shortcut.js`, `text-width.js` | Sizes, colors, text and its width, action icons, the spinner, focus rings, focus return and the key of a command |
| `controls/` | Buttons, choices, dropdowns, fields, tabs, and the field of a message, which brings back earlier texts |
| `layout/` | Dialogs, panels, menus, popups, footers and messages for empty, loading or failed views |
| `lists/` | Filters, lines, focus and visible rows |
| `icons/` | File icons, generated icon data and agent states |

Use “Cannot <verb> <object>” with a reason and “Try again” for a failure. `shared/errors.js` gives the reason. A button that goes away with its press gives the keyboard to its view first, because GPUI drops it. `shared/words.js`, `shared/time.js`, `shared/tools.js` and `shared/status.js` have the words for counts, dates, tools and states. `shared/window/ask.js` asks before a loss. `shared/window/copy.js` copies text and confirms it.

## Checks

Run `tests/run` with Node.js 24 and Python 3.11 or later. There is nothing to build.

[Tests](#tests) shows how to run only some of them. On macOS, `tests/run` tests the programs of the mods and the skills with `/usr/bin/python3`, the Python that starts them. The tests use fake tools, a fake Herdr window and temporary homes. If `herdr-app` is installed, `tests/scripts/layout.py` also loads each mod in it. Install `wt` ([Worktrunk](docs/setup/projects.md#create-a-worktree)) to run the worktree cases. Without it, the mod tests skip them.

`python3 -I tests/skills/workbench/hc.py` is not part of this. It starts, restarts and stops a temporary Herdr Core.

For the recovery on macOS, run `python3 -I tests/herdr-app/mods/accounts/scripts/support/recovery/core.py`. It starts an isolated Core with fake accounts and tools, takes the terminals away in three ways and checks which sessions come back. It does not need a provider login.

On macOS, `scripts/mod-performance` compares two throwaway windows with six terminals each. Keep both windows visible and in the background. Use `--short` for a smoke test, `--idle` to catch any work during a quiet minute, or `--hour` for the usual ten-minute report and an hour of printing after the idle minute. Discard a run if a window loses visibility or takes focus. Each five-second visibility check allows one second of timer delay. A longer gap makes the run invalid. CPU and memory cover the whole app. The growth figure compares the first and last minutes of the difference between the two windows.

## Tests

`tests/run` runs all of them. With a word, it runs each file whose path contains it. So the path of a folder runs the tests of one feature, and of nothing else:

| Command                                                  | What it tests                                                              |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `tests/run tests/herdr-app/mods/spaces`                  | One mod. The same for each folder in `tests/herdr-app/mods/`.              |
| `tests/run tests/herdr-app/shared`                       | The shared modules                                                         |
| `tests/run tests/herdr-app/types`                        | The types of the mods. It needs `tsc` and Herdr Desktop, started once.     |
| `tests/run tests/herdr-app/exports`                      | Whether each export of the mods has a user                                 |
| `tests/run tests/herdr-app/structure`                    | Whether each file of a mod and of `shared/` is in [its place](docs/conventions.md#the-folders-of-a-mod) |
| `tests/run tests/skills/workbench`                       | One skill. The same for each folder in `tests/skills/`.                    |
| `tests/run tests/scripts`                                | The packer with the layout that it makes, and the other programs in `scripts/` |

A `support/` folder has fixtures and fakes, and no tests. Several files run at the same time, so each one uses its own temporary folder and no fixed port. Wait for a condition and not for a time.

Add a test for behavior that a user or another program depends on and that could plausibly break. Leave out constants, exact colors and what another test already covers.

To measure the search with fake sessions on macOS, run `/usr/bin/python3 -ISB tests/herdr-app/mods/accounts/scripts/search/support/measure.py`. Add `--full-size` only with 20 GiB free in the temporary folder.

After you change the text of the Workbench skill, the worker templates, the worker role or a `next` step of `herd.py`, you can compare the old and the new text with real Claude sessions: `python3 -I tests/skills/workbench/support/wording.py --old <commit>`. It spends your provider quota, about 60 short sessions, so `tests/run` never starts it.

Before you push from macOS, run `tests/linux`. It runs the same tests on Linux in a Docker container, as CI does, with your uncommitted changes. It takes the same words as `tests/run`. To delete what it keeps, run `docker volume rm herdr-workbench-linux` and `docker rmi herdr-workbench-linux`.

## Releases

The whole repo has one version. The newest title in `CHANGELOG.md` names it, and each release has an annotated tag such as `v0.2.0` on `main`. Before 1.0.0, raise the second number for a new feature or for a change that needs an action of the user, and the third number for fixes only. Start the changelog line of a change that needs an action with “Action needed:”.

1. On a clean `main` that is equal to `origin/main`, run `scripts/release 0.2.0`. It gives the “Unreleased” section of the changelog the version and date. It commits nothing.
2. Read the changes, then commit and push them as the script prints.
3. When the checks of that commit pass, push the tag as the script prints. The [release workflow](.github/workflows/release.yml) checks the tag and publishes the changelog section as a GitHub release, with the packed layout in `herdr-workbench.zip`. If it stops because the checks did not pass yet, wait for them and run its job again.

Never move or delete a published tag. Correct a bad release with a new version. For the next change after a release, start a new “Unreleased” section at the top of the changelog.

## Reports and pull requests

For a bug report, include the operating system, the commit or release of Workbench, tool versions, steps to reproduce and the expected and actual result. Remove account names, paths, tokens, transcripts and private repository details. For a possible credential leak, contact the maintainer privately before posting details.

For a pull request, describe the user-visible change, add a regression test, update any affected instructions and list the checks you ran. Keep new storage in the [data folder](docs/setup/storage.md). Include license notices for new assets. If you change something that a picture in `docs/images/` shows, take it again with the [macOS preview](skills/run-herdr-app/SKILL.md): a window of 1512 x 945 points, the dark theme and only invented data.
