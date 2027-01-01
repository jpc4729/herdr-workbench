# Rules & skills

The Rules & skills panel shows what a session loads and from which folder each part comes. Choose Rules & skills in the lower part of the rail at the right edge of the window, or “Panel: Rules & skills” in the command palette (`Cmd Shift P`).

The panel follows the session in the focused terminal. If the terminal has no agent, it shows what a new session would load in that folder. Choose another tool at the top to see a new session of that tool.

| Group               | What it has                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workbench           | The flow, skills and roles of this install                                                                                                            |
| Your profile        | Your own rules, skills, role settings, start options, theme and rule for branch names from the [profile folder](setup/profile.md)         |
| Your tool folder    | The folder of the account, such as `~/.claude` or `~/.codex`: rules, skills, roles and plugins                                                        |
| Your shared folders | What several tools read, such as `~/.agents/skills`. Claude Code has these skills only in a session from Workbench. Grok also reads `~/.claude`       |
| This repository     | The rules, skills and roles between the root of the repository and the folder of the terminal. Claude Code also reads rules from the folders above it |
| Managed             | What an administrator installed for Claude Code on this computer                                                                                      |

Choose the filter button, or start to type, to filter the list. Click the name of a group to close or open it, and a row to open its file. A note says if a name is in two places, if a profile skill replaces one of Workbench, or if a file or link is broken.

The panel does not list the [settings for new accounts](accounts.md#start-with-your-own-settings) of your profile, because a session loads only the copy in its account.

## Switches

The switch of a skill of Workbench or your profile, of the flow or of the rules of your profile turns it off for new sessions. It changes `<root>/setup.json` and no file of yours. The skills in other folders have no switch. A session that already runs keeps what it loaded, and the panel tells you to start it again. From a terminal, use `python3 -ISB ~/.config/herdr-app/mods/workbench-sources/scripts/sources.py off skill NAME`, or `off flow` or `off rules`, and `on` to take it back.

## Verify recipe

A verify recipe is your own text for agents. It says how to start the app of a repository with test data, what to try and what to avoid. The `verify-app` skill reads it before a `verify` or `run-*` skill of the repository.

The row “Verify recipe” shows if the repository of the shown folder has one. To get the first one, ask a session for it, such as “write a verify recipe”, or choose “Write…” and write it yourself. The panel shows a new recipe after some seconds.

- “Edit…” opens the text in the panel. “Save” gives it to all agents, in all worktrees of the repository. Save it with no text to remove the recipe.
- Press Escape, or the arrow at the top, to go back and keep your edits for the next time. The edits also stay if you close the panel or start Herdr again. “Discard edits…” asks first and then drops them.
- If you go to another folder during an edit, the editor stays on its repository. The line below its title has the name.
- If an agent changes the recipe during your edit, the first “Save” tells you and replaces nothing. An agent changes an existing recipe only if you ask for it.

Each recipe is a text file in `<root>/herdr-app/data/verify-recipes/`, and never in the repository. The path of the repository is in the name of the file. Thus, a repository that you move or clone again has no recipe at first. Recipes are only for sessions on this Mac, in a Git repository.

## Limits

- The panel reads folders with the rules that each tool documents. It cannot see what a tool does with a setting of its own, such as the Project instructions setting of Claude Code. Use `/context` or `/memory` in Claude Code to see its own list.
- It leaves out hooks, bundled skills of a tool, and what a rules file imports. MCP servers are in [Connections](connections.md).
- It shows only sessions on this computer.
- For a session that you start yourself, it shows the usual folder of the tool, such as `~/.claude`, also if you set another one with `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
- A resumed Claude Code session keeps the rules of its first start until it is compacted. Start a new session to use changed rules at once.
