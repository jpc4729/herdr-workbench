# Workbench

The left side shows projects, sessions and agents. The center holds terminals and open files. A row of buttons on the right opens the work for the selected session.

![Workbench](preview.png)

## What you see

- A 44 px bar on the left has the views, computer load and settings. The sidebar starts at 268 px. It can close. Its upper list shows spaces or files. Agents are below it.
- Tabs are 40 px high. Tools for the repository use the last 92 px. Each split terminal has a 26 px header. The center needs 320 px.
- A 44 px bar on the right opens a panel. The panel starts closed. It is 368 px wide and can grow from 280 to 900 px. Checks can stay open above another panel.
- Use the colors and type of the active Herdr theme. Open files can have the text size of the terminal or a separate size from 9 to 13.

## How it behaves

Click a space to see its tabs. Click an agent to go to its terminal. Open the tab menu to start a session or resume one. The other tabs stay open. Drag a divider to change the split. Hover on a button to see its action.

In the dark theme, purple motion means working. A red warning means blocked. A green check means done with an unread result. Idle rows have a dim title. A red cross means failure. The marks use shapes as well as color.

Show changes, rules and skills, connections or the prompt editor in the same panel. Click its button again to close it. Keep the current tab in view when space is short. Ask before a close stops a busy terminal. Control-Shift-L switches layouts.

## Built from

Start from the main layout of Herdr 0.1.21. Keep the Herdr licenses with its parts. Use one row with `workbench-bar` and `workbench-body`. In the bar, use Spaces with the parts `bar` and `foot`, with Vitals between them. In the sidebar, use Spaces with `top`, a stack of Spaces and Files, and Agents.

Put Tabs and Notes with the part `tools` above the sheet. Use the active tab with Pane headers. Float Notes with the part `stickies` on its right. Beside the sheet use Notes with `rail`. Inside the sheet put Checks above a stack of Changes, Sharpen, Sources and Connections. Use Editor as the last link handler and Tabs for terminal menus.

Each mod folder starts with `workbench-`. Include Accounts, Start, Finish, Confirm, Git, Menu, Editor, Find, Artifacts, Prompt Insights and Voice for the actions and dialogs. Keep the icons with the mods and include their licenses. Each mod needs its own imports. Sources has the rules, skills, roles, tool themes and eight templates.

Use Herdr shared state for the active views. Use `layout.show`, `layout.hide`, `tab.new` and `agent.focus` for window actions. Use `exec` for programs and `hc` for Core. The Python scripts in Accounts start the tools and read their session files.

## Watch out

Review the files before use. The mods can run programs, read files outside the app home and use the network. They can read project and account data, call Git, contact the providers and start tools with your login. Use test accounts for a trial. Voice can use the microphone and needs Swift on macOS.

The main session path needs Herdr Desktop, Python 3.9 or later, Git and the agent tool. The search in files needs `rg`, pull requests need `gh`, worktrees need `wt`, old compressed logs of Codex need `zstd`, and the status line of Claude Code needs `jq`. Without one of them, only that part is missing. Keep the mod names and paths together. Leave a template that has the same name in place. Workbench cannot use that name if the command differs. Leave the files in `layouts/.state` to Herdr.

## Done when

- Herdr checks each mod and opens the layout with no errors.
- A new account can start a session, find it and resume it.
- Checks can stay above Rules & skills. The list shows the flow and the roles.
- Core finds the worker and reviewer templates after the first session. Each starts the correct role.
