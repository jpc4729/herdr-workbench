# Changelog

## Unreleased

- Main sessions now load [the flow](rules/flow.md): how to split a task, when to use each skill and when to start a subagent. It comes before the rules of your profile. Turn it off in Rules & skills or with `workbench --setup off flow`, for example if your `rules.md` has its own.
- A new account can start with your own settings. Put them in `accounts/<tool>/` of your profile, and Workbench asks at each connection if the account gets them or the defaults of the tool. For Claude Code it also installs the plugins that they turn on.
- A new Claude Code account shows a status line with the account, folder, branch, model, context, usage limits and more. Your own `settings.json` stays as it is. See [how to add it to an account that you already have](docs/accounts.md#the-status-line-of-claude-code).
- A first sign-in that stops halfway keeps its account. Accounts shows it with “Retry”, and connecting the tool again goes on with it, so `claude-default` stays free for workers. This also works for accounts from an earlier version. An unknown account ID now gives an error that says how to connect it. An Antigravity or Grok account whose first sign-in did not finish can be removed in Accounts or with `--remove-account`, and Workbench logs nothing out.
- The installer names all missing tools at once, also a C compiler, and checks the length of the root before the build. The README has the commands that install the tools and an example of rules for main sessions.
- A project can have its own account for each tool. Press Ctrl-S on an account in the `+` popup of Spaces, or run `workbench --project-account ID`, to set it for all worktrees of a repository. Workbench then preselects it in place of the account with the lowest usage. In the picker with all repositories, the account changes with the row, and Ctrl-G uses the Codex account of that project. The `+` menu of the tab row lists it first. If it cannot start or another person signed in to it, Workbench asks before another account starts. See [the account of a project](docs/accounts.md#choose-the-account-of-a-project).
- Action needed: workers no longer always use the `<tool>-default` account. A worker uses the account of its project, else the account of the main session if that runs the same tool, else `<tool>-default`. To keep `claude-default` for the workers of a project, run `workbench --project-account claude-default` in its folder. If Workbench cannot tell that account, the worker does not start. A resumed worker keeps the account of its first start, and does not start if that is the account of its project and another person signed in to it.
- If a tool has several accounts, Spaces and Sessions name the account of each session and worker that Workbench started on this computer.
- In a folder with several repositories below it, the Git panel lists them with their changed files. Open one to stage, commit and push there, and go back with Escape. See [a folder with several repositories](docs/git.md#a-folder-with-several-repositories).
- Your profile can keep skills about interfaces apart, in `ui/<name>/` beside `skills/<name>/`. They load in the same way.
- A new branch can have each name that Git takes. Before, Workbench accepted only names such as `fix/login-timeout`, with two to five lowercase words. To keep a rule, put it in `branches.json` of your profile. See [a rule for branch names](docs/git.md#a-rule-for-branch-names).
- The new Connections panel shows each MCP server once, with its real logo and a column for each account, and what needs you first. It also shows the servers of the repository and the services that it uses through a CLI. It can add, remove, switch and sign in where the tool has a command for it, and says what to try if a server does not connect.
- In Sharpen, each prompt is a thread of its own on one line with a short title. Open one and write “shorter” or another change under its result: the model gets only that thread, so you can go on with an old prompt at any time. You can select your texts and the results with the mouse, and search all prompts. Delete removes one thread. The panel has the look of Checks.
- Voice writes what you say into the input box of the last terminal, for each tool, and never presses Enter. Hold `Ctrl Space` after you choose “Hold ⌃Space to talk…” in the command palette, or click the microphone in the rail. It needs macOS 27 and works on your Mac, without an account or quota. See [Voice](docs/voice.md).
- “Sharpen what I typed” rewrites the text in the input box of Claude Code, Codex, Grok or Antigravity, and never presses Enter. Hold the Sharpen icon for about a second, use the card beside it, or use the command palette, which can also stop the run. Resume older sessions once from Workbench. Sessions now have `VISUAL`, or `EDITOR` for Antigravity, set to a program that still starts your own editor.
- Sharpen reads the Claude Code or Codex session of the terminal from its transcript, and never changes that session. If it cannot, it reads the instructions and file names of the repo, and outside a repo only your text. The line under the field says which before you press Enter, and `×` leaves out the session. This takes the place of Session, Repo and Global. Your saved prompts stay.
- Artifacts replaces the Visuals panel. One button opens a document that the agent wrote, at the right of its session and in the look of the terminal, with diagrams, screenshots and video that plays in the pane. The new `artifact` skill replaces `demo`. Ask for one, or let the agent decide.
- The skills overlap less. `triage` only rates, and only `ship-check` decides the proof and the review. `verify-app` tests a migration on the old schema with rows in it. Each description has at most 40 words, and `skills/AGENTS.md` says when to use a skill and when to add one.
- The new `dev-sandbox` skill lets an agent run the project that it works on with its own ports and test database, beside other worktrees and sessions. It starts only what the task needs, keeps production credentials and data out, and stops only what it started.
- Checks now says if the work of a session can be released: a rate out of 10, what failed, what is missing and what the agent checked, in the look of the terminal. A click opens the proof: a picture, a command with the end of its output, a review or a note. The agent writes the report with the new `report-checks` skill, and Workbench takes each result from the record of the session. The list of steps, the changed files and the buttons that sent a prompt are gone.
- The Changes panel is now called Git. It also shows the open pull request of the branch, its CI and the names of the failed checks, which were in Checks.
- An update removes the files of an earlier version that it does not have, but none that you edited.
- In the picker, keys that you type fast after Right or Left now act on the new list. Before, Enter could start the project of another row.
- Grok no longer starts a skill by itself if the skill says that only the user starts it.
- The README shows how to open the spaces of Workbench in the Herdr phone app.
- Tabs work more like in VS Code. The menu of a tab closes the others, those to the right, the saved files or all, and copies or reveals a path. You can pin tabs, mark several, reopen a closed one, go back and forward, and close with a middle-click.
- Closing a tab or pane asks first if that stops an agent that works or a program. The shipped keys `Cmd W` and `Cmd Shift W` ask only after “Ask before ⌘W stops work…” or “Use VS Code keys…”. A notice offers the first one, at most three times.
- “Go to file…” finds files, open tabs and agents by name. “Find text in files…” searches a repository.
- Click a file for a preview tab, which the next preview replaces. The editor can go to a line, open a file beside the terminal, show Markdown as it reads, save all files and save by itself. `Cmd`-click a text file in a terminal to open it, with a line such as `src/main.ts:12` too.
- Files has a menu for new files and folders, rename, Trash and paths. The tab of a renamed file follows it. You can drag a file into a terminal, type to find a row, and show the open file in the tree.
- The Git panel stages, unstages and discards single files or single changes of a file, opens a diff in a tab, and shows the last commits with Undo and Amend. A commit message can have several lines, and Up brings back earlier ones.
- The top of the Git panel shows the branch with its commits to push and to pull. “Push” there also works with no changed file, and “Commit and push…” opens the dialog that the branch button beside it had. That button is gone.
- “Sharpen what I typed” reads the same as a new prompt in Sharpen for that terminal: the session if Sharpen can read it, else the repo, else only your text.
- Claude Code sessions from Workbench also load your skills in `~/.agents/skills`, as `agents:<name>`. The other tools already read that folder. Rules & skills lists them under “Your shared folders”.
- The Sources panel is now called Rules & skills. Its button and that of Connections are in the lower part of the rail. It also has the verify recipe of the repository, which was in Checks.
- A note can go to the Trash from the list of notes, and “Stickies: New sticky” in the command palette adds a card. A row in Files has a `…` button for its menu.
- A filter finds rows in Rules & skills and Connections.
- A click on the line with CPU and RAM, or “Processes: Show or end…” in the command palette, shows the top processes and can end one.
- Start a new session from the menu of a live or saved one or of a search result, in the same tool or another. “Fork session…” copies the conversation. Where the tool cannot copy it, as for another tool, the new session gets the newest part of the transcript. “New session from a summary…” gives it a short handoff that the first account writes. The original stays as it is. Live sessions also have “Copy session ID”.
- Rows in Agents have a menu, and a checkout in Spaces can close its idle sessions.
- Sharpen brings back earlier prompts. Connections keeps the result of the last check until you close the panel.
- “Use VS Code keys…” in the command palette sets the keys of VS Code. `./install.sh --restore-text` shows the last screen of a terminal after a restart. Both are off until you ask.
- “Close space…” asks in the words of Workbench: it names the session and lists every agent and program that stops. The × of a pane now keeps a pinned tab open, as the × of a tab does.
- “Rename…” in the menu of a session changes its name in Spaces, Sessions, Agents and usually its tab. It takes the place of “Rename space…”, which stays for a session on another machine and for a space without a terminal.
- Spaces, Sessions and Agents use the same words: Needs you, Working, Done and Idle. “All” in Sessions also shows idle agents. The number on a session counts the sub-agents in the state of its icon.
- The quick `+` of a repository or checkout shows at each width of the sidebar, also for the keyboard. Agents rows have a `…` button, titles there get more room, and a pinned repository keeps its pin. The counts are readable in the light theme.
- Tabs with the same name show their folder or position, a preview tab says “preview”, and each tab has a tooltip with its whole name, folder and state. The active tab keeps its × in a narrow window. “Reopen closed tab” is in the menu of a tab.
- The Git panel says when `git status` failed and the list can be old, and does not commit then. A file has a menu that can open it, long names stay readable, and “Stage all” no longer needs a staged file. Its letters have the colors of Files.
- Files has a `…` button for the panel’s own folder, and an empty folder shows “New file…”.
- The menus use the same words and icons for the same action, and “Copy” in Sharpen confirms the copy.
- `workbench --version` prints the version and commit that you installed.
- The Workbench skill checks the result of a worker before it accepts the report or starts a task that depends on it. It keeps your decisions and the open tasks in a file, asks you what only you can decide, and tells you the outcome and proof of each task. A new reference shows an example brief and the common kinds of run. Agents can only suggest the skill.
- A Workbench worker waits for a long check when its brief asks for it, and starts its report with the result.
- In Spaces and Agents, the row of a Workbench worker says if its report is not checked, if it needs an answer, waits for its own job or gave no report. A worker that exited keeps a row. Point at a row for the time in its state, its report and the paths that it owns.

## 0.1.0

The first public version.

- A separate Herdr window with a sidebar for repositories, checkouts and sessions, and panels for files, changes, checks, visuals, notes, insights and prompts.
- One picker for sessions of Claude Code, Codex, Antigravity and Grok in several accounts. Existing accounts stay in place.
- Rules, skills and the `worker` and `reviewer` roles for each session that Workbench starts, with your own profile. The Sources pane shows where each comes from.
- `install.sh` builds in the checkout and installs into one private folder. The README has the steps to update and uninstall.
