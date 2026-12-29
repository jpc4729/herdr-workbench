# Contributing to Herdr Workbench

Start with the [prerequisites and checks](README.md#checks). Use Node.js 24 for the mod tests. They use `node:module` registration hooks. Test provider flows with fake commands and a temporary home.

Before you push from macOS, run `tests/linux`. It runs the same tests on Linux in a Docker container, as CI does, with your uncommitted changes. It takes the same words as `tests/run`. To delete what it keeps, run `docker volume rm herdr-workbench-linux` and `docker rmi herdr-workbench-linux`.

| Folder           | What it has                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `bin/`           | The `workbench` launcher and `scratch`                                                          |
| `workbench-cli/` | The Rust programs, the Python and Zsh helpers that they use, and the tests of both              |
| `herdr-app/`     | The mods of the Herdr window, one folder each, the modules they share, the layout and the theme |
| `herdr-core/`    | The templates that start a worker or a reviewer in a Herdr terminal                             |
| `roles/`         | The rules of the worker and the reviewer                                                        |
| `skills/`        | The skills for the agents. `run-herdr-app` is only for this checkout and is not installed.      |
| `tests/`         | The tests of the mods, the skills, the installer and the window                                 |

Keep the file list in [package.sh](herdr-app/package.sh) in sync with each mod. Herdr loads each mod separately, so a mod never imports from another one. What two mods need is in `herdr-app/shared/`, and each of them gets a copy. `tests/herdr-app.sh` checks the list and the imports. The [macOS preview](skills/run-herdr-app/SKILL.md) is a separate developer tool.

For a bug report, include the operating system, tool versions, steps to reproduce and the expected and actual result. Remove account names, paths, tokens, transcripts and private repository details. For a possible credential leak, contact the maintainer privately before posting details.

For a pull request, describe the user-visible change, add a regression test, update any affected instructions and list the checks you ran. Keep new storage under the Workbench root. Include license notices for new assets.
