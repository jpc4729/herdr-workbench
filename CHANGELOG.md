# Changelog

## Unreleased

- The new Connections panel shows each MCP server once, with its real logo and a column for each account, and what needs you first. It also shows the servers of the repository and the services that it uses through a CLI. It can add, remove, switch and sign in where the tool has a command for it.
- Sharpen has three scopes. Session continues the Claude Code or Codex session of the terminal from its transcript, and never changes that session. Repo writes a prompt for a new session in the repo, from its instructions and file names. Global gives a prompt that stands alone. The list shows only the prompts of the chosen scope, and each space keeps its own unsent text.
- The Sharpen history shows each older prompt as one line with a short title. A click opens it.
- The README shows how to open the spaces of Workbench in the Herdr phone app.

## 0.1.0

The first public version.

- A separate Herdr window with a sidebar for repositories, checkouts and sessions, and panels for files, changes, checks, visuals, notes, insights and prompts.
- One picker for sessions of Claude Code, Codex, Antigravity and Grok in several accounts. Existing accounts stay in place.
- Rules, skills and the `worker` and `reviewer` roles for each session that Workbench starts, with your own profile. The Sources pane shows where each comes from.
- `install.sh` builds in the checkout and installs into one private folder. The README has the steps to update and uninstall.
