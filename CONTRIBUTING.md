# Contributing to Herdr Workbench

Start with the [prerequisites](docs/install.md#install-on-macos) and the [checks](#checks). Follow the [code conventions](docs/conventions.md). The mod tests use the `node:module` registration hooks of Node.js 24. Test provider flows with fake commands and a temporary home.

## Where things are

| Path             | What it has                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `install.sh`     | The installer. It builds the Rust programs and copies the files that `package.sh` lists.     |
| `package.sh`     | The list of every installed file, with its place in the Workbench root                       |
| `bin/`           | The `workbench` launcher and `scratch`, which gives an agent a temporary folder              |
| `workbench-cli/` | The Rust programs, the Zsh, Python and Swift helpers, and their tests                        |
| `herdr-app/`     | The mods of the Herdr window, the modules that they share, the layout and their file list    |
| `herdr-core/`    | The templates that start a worker or a reviewer in a Herdr terminal                          |
| `roles/`         | The rules of the worker and the reviewer                                                     |
| `rules/`         | The flow, which each main session loads. Test it for all four tools, and keep it short.      |
| `skills/`        | The skills for the agents. `AGENTS.md` says when to use them and when to add one. `run-herdr-app` is only for this checkout and is not installed.   |
| `docs/`          | Window reference pages, `setup/`, task `guides/` and README pictures in `images/`            |
| `scripts/`       | `release` prepares a [release](#releases). `mod-performance` measures two isolated Herdr windows on macOS.                       |
| `tests/`         | The tests of everything but `workbench-cli/`, in folders with the same names                 |

`bin/workbench` runs the launcher or opens Herdr with `--desktop`. In the window, the Accounts mod runs `session.py` for a local Claude Code start in an existing folder and for a validated local Claude resume. It uses the existing account and the setup built by `workbench-setup.py`. With no launcher, it can list ready Claude accounts and their locally cached usage. It never reads usage from a linked home. For a new standalone session, `foreground.zsh` lets the Desktop shell wait for Claude and clear its recovery record on normal exit. Only `session.py` checks the account and decides whether to register or resume it.

The launcher still handles connections, other tools, worktrees and copies between accounts. Before Start changes a worktree it calls `--account-helper ID check-start` to check the account and setup without creating directories, replacing plugin links or starting a session. Search still uses `workbench-search` to validate the transcript and check for a running session.

### `workbench-cli/`

- `src/bin/workbench/` is the program behind the launcher: the options, the accounts, the start of a tool and the picker.
- `src/bin/workbench-search/` reads the saved sessions of all accounts, for search, Insights, Checks and Artifacts.
- `src/bin/workbench-render/` draws the rows of the picker.
- `helpers/` holds the launcher's direct entry points. `workbench-data.zsh` loads the scripts in `picker/`. `workbench-shell.zsh` is for the user's `~/.zshrc`.
- `helpers/setup/` builds the agent environment. `helpers/insights/` reads usage, and `helpers/panels/` serves the panels. The app can start the Python helpers with Python 3.9 on macOS. The installer puts every helper in `bin/`. The `artifact` and `report-checks` skills look there for `workbench-sets.py`, so in a checkout they print “Nothing saved”. Test them with `tests/run tests/skills`.

### `herdr-app/`

Each folder in `mods/` is one mod. Its installed name is `workbench-<folder>`. Herdr loads each mod separately, so a mod never imports from another one. What two mods need is in `shared/`, and each of them gets a copy.

| Mod                                                                     | What it draws                                                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `spaces`                                                                | The bar at the left edge, and Spaces and Sessions with their menus, Git actions and search |
| `files`                                                                 | The Explorer in the sidebar: the files of all repositories                                 |
| `agents`, `vitals`                                                      | The Agents list, and CPU, RAM and disk in the bar                                          |
| `start`                                                                 | The popup that starts a session: folder, branch and account                                |
| `finish`, `confirm`, `git`                                              | The dialogs of the sidebar: commit, a question before a risky action, Git settings         |
| `accounts`                                                              | The Accounts dialog                                                                        |
| `tabs`, `menu`, `pane`, `find`                                          | The row of tabs, its `+` menu, the header of each terminal and “Go to file, tab or text”                |
| `editor`                                                                | A file in its own tab                                                                      |
| `notes`                                                                 | Notes, Stickies, the button at the top right and the rail that opens the panels below      |
| `changes`, `checks`, `sources`, `connections`, `sharpen`                | The panels at the right                                                                    |
| `voice`                                                                 | The card that shows what you say while you talk                                            |
| `artifacts`                                                             | The pane beside a terminal for the documents of its session                                |
| `prompt-insights`                                                       | The Insights tab                                                                           |

[The folders of a mod](docs/conventions.md#the-folders-of-a-mod) says where each file goes and why. The installer follows the imports from `main.js`, so a new JS file needs no other change. Name a new picture in [herdr-app/package.sh](herdr-app/package.sh). Work that must continue after an overlay closes runs in the panel, not in a task with `owner: null`, because Herdr drops that task with the overlay. The [macOS preview](skills/run-herdr-app/SKILL.md) starts this checkout in a separate window.

The folders in `shared/` group modules by job. Use `sessions/` for accounts, live terminals and history, `git/` for checkouts and pull requests, `window/` for layout and commands, `storage/` for saved sets and notes, and `sharpen/` for prompt sources. In Spaces, `bar/`, `git/` and `list/` share a host.

In Voice, `scripts/listen.swift` hears the user, and `scripts/listen.py` builds it on their Mac. After a change to it, run `WORKBENCH_VOICE_SPEECH=1 tests/run mods/voice/scripts` on macOS 27. It uses real speech from a file and no microphone. CI runs on Linux and cannot build it.

Use the controls in `shared/ui/` before you draw a new one. Put a control there when two mods need it.

| Path | What it has |
| --- | --- |
| `look.js`, `icon.js`, `keyboard.js` | Sizes, colors, text, focus rings, focus return, action icons and the spinner |
| `controls/` | Buttons, choices, dropdowns, fields, messages and tabs |
| `layout/` | Dialogs, panels, menus, popups, footers and messages for empty, loading or failed views |
| `lists/` | Filters, scrolling, focus, visible rows, sessions and changed files |
| `icons/` | File icons, generated icon data and agent states |

Use “Cannot <verb> <object>” with a reason and “Try again” for a failure. `shared/errors.js` gives the reason. `shared/words.js`, `shared/time.js` and `shared/tools.js` format counts, dates and tool names. `shared/window/ask.js` asks before a loss. `shared/window/copy.js` copies text and confirms it.

## Checks

Run these from the repo root with Node.js 24 and Python 3.11 or later:

```sh
(cd workbench-cli && env -u CARGO_BUILD_TARGET cargo build --locked --release --target-dir target)
cargo fmt --check --manifest-path workbench-cli/Cargo.toml
cargo clippy --locked --all-targets --manifest-path workbench-cli/Cargo.toml -- -D warnings
tests/run
```

[Tests](#tests) shows how to run only some of them. On macOS, `tests/run` tests the helpers with `/usr/bin/python3`, the oldest Python that the app can start them with. The tests use fake tools, a fake Herdr window and temporary homes, and the release build from the first command. If `herdr-app` is installed, `tests/install/package.sh` also loads each mod in it. Install `wt` ([Worktrunk](docs/setup/projects.md#create-a-worktree)) to run the worktree cases. Without it, the mod tests skip them.

`python3 -I tests/skills/workbench/hc.py` is not part of this. It starts, restarts and stops a temporary Herdr Core.

For first-launch recovery on macOS, run `python3 -I tests/herdr-app/support/recovery/core.py`. It starts an isolated Core with fake Claude accounts, hangs up the first session and checks which conversation restarts. It does not need a provider login.

On macOS, `scripts/mod-performance` compares two throwaway windows with six terminals each. Keep both windows visible and in the background. Use `--short` for a smoke test, `--idle` to catch any work during a quiet minute, or `--hour` for the usual ten-minute report and an hour of printing after the idle minute. Discard a run if a window loses visibility or takes focus. Each five-second visibility check allows one second of timer delay. A longer gap makes the run invalid. CPU and memory cover the whole app. The growth figure compares the first and last minutes of the difference between the two windows.

## Tests

`tests/run` runs all of them. With a word, it runs each file whose path contains it. So the path of a folder runs the tests of one feature, and of nothing else:

| Command                                                  | What it tests                                                              |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `tests/run tests/herdr-app/mods/spaces`                  | One mod. The same for each folder in `tests/herdr-app/mods/`.              |
| `tests/run tests/herdr-app/shared`                       | The shared modules                                                         |
| `tests/run tests/herdr-app/layouts`                      | The layout of the window                                                   |
| `tests/run tests/herdr-app/types`                        | The types of the mods. It needs `tsc` and an installed Workbench.          |
| `tests/run tests/herdr-app/exports`                      | Whether each export of the mods has a user                                 |
| `tests/run tests/skills/workbench`                       | One skill. The same for each folder in `tests/skills/`.                    |
| `tests/run tests/bin`                                    | The launcher and `scratch`                                                 |
| `tests/run tests/scripts`                                | The release script and the mod performance report                           |
| `tests/run tests/install`                                | The installer, the list of files and the imports of each mod               |
| `tests/run workbench-cli/src`                            | The unit tests of the Rust programs                                        |
| `tests/run workbench-cli/tests/search`                   | `workbench-search`. `insights`, `work` and `render` are the other targets. |
| `tests/run workbench-cli/tests/launcher`                 | The accounts and the picker, with the release build                        |
| `tests/run workbench-cli/tests/helpers`                  | The Python and Zsh helpers                                                 |

A `support/` folder has fixtures and fakes, and no tests. Several files run at the same time, so each one uses its own temporary folder and no fixed port. Wait for a condition and not for a time.

Add a test for behavior that a user or another program depends on and that could plausibly break. Leave out constants, exact colors and what another test already covers.

The [offline search trial](tests/herdr-app/support/search/) uses fake accounts and private database copies. It is excluded from the app package. `tests/run tests/herdr-app/shared/sessions` compares the two readers and exercises recovery checks without a real process lookup. For refresh timing on macOS, run `/usr/bin/python3 -ISB tests/herdr-app/support/search/refresh.py workbench-cli/target/release/workbench-search`. Add `--full-size` only with 20 GiB free in the temporary folder.

After you change the text of the Workbench skill, the worker templates, the worker role or a `next` step of `herd.py`, you can compare the old and the new text with real Claude sessions: `python3 -I tests/skills/workbench/support/wording.py --old <commit>`. It spends your provider quota, about 60 short sessions, so `tests/run` never starts it.

Before you push from macOS, run `tests/linux`. It runs the same tests on Linux in a Docker container, as CI does, with your uncommitted changes. It takes the same words as `tests/run`. To delete what it keeps, run `docker volume rm herdr-workbench-linux` and `docker rmi herdr-workbench-linux`.

## Releases

The whole repo has one version. Its source is `workbench-cli/Cargo.toml`, and each release has an annotated tag such as `v0.2.0` on `main`. Before 1.0.0, raise the second number for a new feature or for a change that needs an action of the user, and the third number for fixes only. Start the changelog line of a change that needs an action with “Action needed:”.

1. On a clean `main` that is equal to `origin/main`, run `scripts/release 0.2.0`. It writes the version in `Cargo.toml` and `Cargo.lock`, and gives the “Unreleased” section of the changelog the version and date. It commits nothing.
2. Read the changes, then commit and push them as the script prints.
3. When the checks of that commit pass, push the tag as the script prints. The [release workflow](.github/workflows/release.yml) checks the tag and publishes the changelog section as a GitHub release. If it stops because the checks did not pass yet, wait for them and run its job again.

Never move or delete a published tag. Correct a bad release with a new version. For the next change after a release, start a new “Unreleased” section at the top of the changelog.

## Reports and pull requests

For a bug report, include the operating system, the output of `workbench --version`, tool versions, steps to reproduce and the expected and actual result. Remove account names, paths, tokens, transcripts and private repository details. For a possible credential leak, contact the maintainer privately before posting details.

For a pull request, describe the user-visible change, add a regression test, update any affected instructions and list the checks you ran. Keep new storage under the Workbench root. Include license notices for new assets. If you change something that a picture in `docs/images/` shows, take it again with the [macOS preview](skills/run-herdr-app/SKILL.md): a window of 1512 x 945 points, the dark theme and only invented data.
