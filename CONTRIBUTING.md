# Contributing to Herdr Workbench

Start with the [prerequisites and checks](README.md#checks). Use Node.js 24 for the mod tests. They use `node:module` registration hooks. Test provider flows with fake commands and a temporary home.

Keep the explicit file list in [package.sh](herdr-app/package.sh) in sync with each mod. Shared JavaScript files become local copies because Herdr loads each mod separately. The layout and package unit check verifies the imports, assets and generated layout. The [optional macOS preview](skills/my-skills/run-herdr-app/SKILL.md) is a separate developer tool. The installer skips it.

For a bug report, include the operating system, tool versions, steps to reproduce and the expected and actual result. Remove account names, paths, tokens, transcripts and private repository details. For a possible credential leak, contact the maintainer privately before posting details.

For a pull request, describe the user-visible change, add a regression test, update any affected instructions and list the checks you ran. Keep new storage under the Workbench root. Include license notices for new assets.
