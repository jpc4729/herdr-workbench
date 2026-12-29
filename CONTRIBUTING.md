# Contributing to Herdr Workbench

Start with the [prerequisites and checks](README.md#checks). Use Node.js 24 for the mod tests. They use `node:module` registration hooks. Test provider flows with fake commands and a temporary home.

## Where things are

| Path             | What it has                                                                                  |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `install.sh`     | The installer. It builds the Rust programs and copies the files that `package.sh` lists.     |
| `package.sh`     | The list of every installed file, with its place in the Workbench root                       |
| `bin/`           | The `workbench` launcher and `scratch`, which gives an agent a temporary folder              |
| `workbench-cli/` | The Rust programs, the Zsh and Python helpers, and the tests of both                         |
| `herdr-app/`     | The mods of the Herdr window, the modules that they share, the layout and their file list    |
| `herdr-core/`    | The templates that start a worker or a reviewer in a Herdr terminal                          |
| `roles/`         | The rules of the worker and the reviewer                                                     |
| `skills/`        | The skills for the agents. `run-herdr-app` is only for this checkout and is not installed.   |
| `docs/`          | One page for each part of the window                                                         |
| `tests/`         | The tests of everything but `workbench-cli/`, in folders with the same names                 |

A session starts like this. `bin/workbench` runs the program `workbench`, or the window with `--desktop`. In the window, the mods call the same launcher. The program finds the account, adds what `workbench-setup.py` built from `skills/`, `roles/` and the profile of the user, and starts the tool.

### `workbench-cli/`

- `src/bin/workbench/` is the program behind the launcher: the options, the accounts, the start of a tool and the picker.
- `src/bin/workbench-search/` reads the saved sessions of all accounts, for search, Insights, Checks and Visuals.
- `src/bin/workbench-render/` draws the rows of the picker.
- `helpers/workbench-*.zsh` are the parts of the picker, except `workbench-shell.zsh`, which is for the `~/.zshrc` of the user. `workbench-data.zsh` loads the others and says what each one does.
- `helpers/*.py` each do one job for a program or a panel, such as `workbench-mcp.py` for Connections. The first lines of a file say which. The app can start them with the Python 3.9 of macOS.

### `herdr-app/`

Each folder in `mods/` is one mod. Its installed name is `workbench-<folder>`. Herdr loads each mod separately, so a mod never imports from another one. What two mods need is in `shared/`, and each of them gets a copy.

| Mod                                                                     | What it draws                                                                              |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `spaces`                                                                | The sidebar: repositories, checkouts and sessions, their menus, Git actions and search     |
| `agents`, `vitals`                                                      | The Agents list and the line with CPU, RAM and disk below it                               |
| `start`                                                                 | The popup that starts a session: folder, branch and account                                |
| `finish`, `confirm`, `git`                                              | The dialogs of the sidebar: commit, a question before a risky action, Git settings         |
| `accounts`                                                              | The Accounts dialog                                                                        |
| `tabs`, `menu`, `pane`, `find`                                          | The row of tabs, its `+` menu, the header of each terminal and “Go to file”                |
| `editor`                                                                | A file in its own tab                                                                      |
| `notes`                                                                 | Notes, Stickies, the buttons at the top right and the rail that opens the panels below     |
| `files`, `changes`, `checks`, `visuals`, `sources`, `connections`, `sharpen` | The panels at the right                                                               |
| `prompt-insights`                                                       | The Insights tab                                                                           |

A mod with a `LICENSE` in its folder is a copy of one of Herdr's own. Keep its changes small, so that a later version is easy to compare. When you add, split or delete a file of a mod, change its line in [herdr-app/package.sh](herdr-app/package.sh). The [macOS preview](skills/run-herdr-app/SKILL.md) starts this checkout in a separate window.

## Tests

`tests/run` runs all of them. With a word, it runs each file whose path contains it. So the path of a folder runs the tests of one feature, and of nothing else:

| Command                                                  | What it tests                                                              |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `tests/run tests/herdr-app/mods/spaces`                  | One mod. The same for each folder in `tests/herdr-app/mods/`.              |
| `tests/run tests/herdr-app/shared`                       | The shared modules                                                         |
| `tests/run tests/herdr-app/layouts`                      | The layout of the window                                                   |
| `tests/run tests/skills/workbench`                       | One skill. The same for each folder in `tests/skills/`.                    |
| `tests/run tests/bin`                                    | The launcher and `scratch`                                                 |
| `tests/run tests/install`                                | The installer, the list of files and the imports of each mod               |
| `tests/run workbench-cli/src`                            | The unit tests of the Rust programs                                        |
| `tests/run workbench-cli/tests/search`                   | `workbench-search`. `insights`, `work` and `render` are the other targets. |
| `tests/run workbench-cli/tests/launcher`                 | The accounts and the picker, with the release build                        |
| `tests/run workbench-cli/tests/helpers`                  | The Python and Zsh helpers                                                 |

A `support/` folder has fixtures and fakes, and no tests. Several files run at the same time, so each one uses its own temporary folder and no fixed port. Wait for a condition and not for a time.

Add a test for behavior that a user or another program depends on and that could plausibly break. Leave out constants, exact colors and what another test already covers.

Before you push from macOS, run `tests/linux`. It runs the same tests on Linux in a Docker container, as CI does, with your uncommitted changes. It takes the same words as `tests/run`. To delete what it keeps, run `docker volume rm herdr-workbench-linux` and `docker rmi herdr-workbench-linux`.

## Reports and pull requests

For a bug report, include the operating system, tool versions, steps to reproduce and the expected and actual result. Remove account names, paths, tokens, transcripts and private repository details. For a possible credential leak, contact the maintainer privately before posting details.

For a pull request, describe the user-visible change, add a regression test, update any affected instructions and list the checks you ran. Keep new storage under the Workbench root. Include license notices for new assets.
