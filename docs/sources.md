# Rules & skills

The Rules & skills panel shows what a session loads and from which folder each part comes. Choose Rules & skills in the lower part of the rail at the right edge of the window, or “Rules & skills” in the command palette (`Cmd Shift P`).

The panel follows the session in the focused terminal. If the terminal has no agent, it shows what a new session would load in that folder. Choose another tool at the top to see a new session of that tool.

| Group               | What it has                                                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workbench           | The skills and roles of this install                                                                                                                  |
| Your profile        | Your own rules, skills, role settings, start options and rule for branch names from the [profile folder](../README.md#rules-skills-and-roles)         |
| Your tool folder    | The folder of the account, such as `~/.claude` or `~/.codex`: rules, skills, roles and plugins                                                        |
| Your shared folders | What several tools read, such as `~/.agents/skills`. Claude Code has these skills only in a session from Workbench. Grok also reads `~/.claude`       |
| This repository     | The rules, skills and roles between the root of the repository and the folder of the terminal. Claude Code also reads rules from the folders above it |
| Managed             | What an administrator installed for Claude Code on this computer                                                                                      |

Choose the search button, or start to type, to filter the list. Click a row to open its file. A note says if a name is in two places, if a profile skill replaces one of Workbench, or if a file or link is broken.

The panel does not list the [settings for new accounts](accounts.md#start-with-your-own-settings) of your profile, because a session loads only the copy in its account.

## Switches

The switch of a skill of Workbench or your profile, or of the rules of your profile, turns it off for new sessions. It changes `<root>/setup.json` and no file of yours. The skills in other folders have no switch. A session that already runs keeps what it loaded, and the panel tells you to start it again. From a terminal, use `workbench --setup off skill NAME` or `workbench --setup off rules`, and `on` to take it back.

## Limits

- The panel reads folders with the rules that each tool documents. It cannot see what a tool does with a setting of its own, such as the Project instructions setting of Claude Code. Use `/context` or `/memory` in Claude Code to see its own list.
- It leaves out hooks, bundled skills of a tool, and what a rules file imports. MCP servers are in [Connections](connections.md).
- It shows only sessions on this computer.
- For a session that you start yourself, it shows the usual folder of the tool, such as `~/.claude`, also if you set another one with `CLAUDE_CONFIG_DIR` or `CODEX_HOME`.
- A resumed Claude Code session keeps the rules of its first start until it is compacted. Start a new session to use changed rules at once.
