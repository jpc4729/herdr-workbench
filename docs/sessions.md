# Sessions

Spaces groups paths under `<root>/projects/<owner>/<repo>/<folder>` by repository and checkout. Other local sessions appear under their folder and branch. Remote spaces stay separate. Agents, below Spaces, and Sessions put the same agents in groups, by priority or by checkout.

## Start or resume

- Click `+` in the sidebar header to find a repository, choose an empty space or enter an existing folder path. Use `~`, a path starting with `~/` or an absolute path. Press `Ctrl-S` to pin or unpin a repository. Pinned repositories stay in Spaces after the last session closes. “Keep in list” in the menu of a repository does the same. Click one without a session to choose a checkout.
- On a repository, checkout or folder, point at the row, or reach it with Tab, and click `+` to start a session there. For all other actions, such as a new terminal or worktree, open `…` or right-click the row. Choose “New session…” to select an account or “New terminal here” for a shell. The account list shows cached usage. Choose “Resume a session…” in the account list to [find an earlier session](#find-a-session-to-resume) of that folder.
- To resume a session, choose “Resume a session…” in the menu of a repository, checkout or folder. See [Find a session to resume](#find-a-session-to-resume).
- To start a new session from another one, right-click a live session, a sub-agent or a search result. See [Start from another session](#start-from-another-session).
- “Recently closed” shows up to five sessions from the last seven days. If a session’s folder was removed, you can still read it. To reopen the last session, choose “Agents: Reopen last closed session” in the command palette.
- To end many sessions at once, choose “Close … idle sessions…” in the menu of a checkout or folder on this Mac. A question lists them first. Sessions that work, need you or are pinned, also by their tab, stay open. So does one with a sub-agent that works, waits or stopped on an error, or a program that still runs.
- To name a session, choose “Rename…” in its menu, in Spaces or in Agents. Both lists and the search show the same name. A sub-agent with a pane has “Rename…” too. An empty name brings the title of the tool back. The tooltip keeps that title.
- To close, copy the IDs of or continue from several sessions at once, check them. See [Select several sessions](#select-several-sessions).
- “Close session…” in the menu of a session ends only that session, and “Close space…” all that is in its space. Each one first lists the agents, their sub-agents and the programs that stop.
- In Spaces, Sessions or Agents, point at a session, or reach it with Tab, and click `…`, or right-click the row. The menu is the same in all three: show, rename, pin, split, fork or close the session. For a sub-agent without a tab, the menu has “Peek” and “Open in a tab”.
- “Clean up merged worktrees…” in the menu of a repository lists the worktrees whose branch is merged, so that you can remove them.
- On a remote folder, “New or saved session…” runs `workbench --here` on that machine. [Set up that machine](#set-up-another-machine) first.

“Recently closed” keeps separate entries when accounts share a session ID. Spaces checks Claude Code again after `/clear` and skips a process ID that appears in more than one account. For Codex and Antigravity, Spaces checks the running terminal. If it cannot confirm the account and session before you close the terminal, use “Resume a session…” and select the one with the correct account. The conversations stay on disk.

The picker skips Codex threads with an active writer. On Linux, it reads `/proc/locks` without taking a lock. If it cannot read that file, it skips threads with an existing lock file.

## Find a session to resume

“Resume a session…” in the `…` menu of a repository, checkout or local folder opens a list of its sessions that are not open, of all tools and accounts. The last closed session is first. The search field starts with a filter for that place, such as `repo:kit/aspen/` or `repo:kit/aspen/main/`. Clear the field to see the sessions of all repositories. Type to search names and messages, with the same words and filters as in [Search conversations](#search-conversations), such as `tool:codex` or `repo:aspen`.

- Press Enter or click a session to resume it in a new space, in its original folder and account.
- Press `Ctrl O` to read it first.
- Right-click it, or press `Shift F10`, for a menu. It reads the session, copies its ID or [starts a new session from it](#start-from-another-session). “Continue in another account…” is there for a Claude Code session that is one of the 30 latest of its folder.
- “Folder removed” marks a session whose folder is gone, such as a removed worktree. You can read it but not resume it.

Spaces knows when a Claude Code, Codex or Antigravity session closed on this Mac in the last seven days, for up to 30 sessions of each repository. For all others, such as older or Grok sessions, the time is that of the last message. Point at a row to see which of the two it is. The order and `after:7d` use the same time.

Workbench cannot always tell that a session is open, for example for Grok. The list can then show it, but it does not start a second time.

## Select several sessions

Point at a session in Spaces or Sessions and click the checkbox that takes the place of its state icon. With the keyboard, press `Space` on the row. While a session is checked, all rows show their checkbox. `Shift`-click checks all rows from the last one to this one. Sub-agents, saved sessions and sessions on another machine have no checkbox.

A bar below the list then has these actions. The sessions stay checked, so you can start a new session from them and close them after that. “Clear” or `Escape` in the list or the bar clears them.

- **New session from these…** asks for an account and starts one session in the folder of the session that you checked first. It gets the transcripts and a ready prompt: it reads them, writes one summary with the goal, the state, the decisions and the next steps of all of them, and waits for you. Only the account that you choose uses quota. All transcripts together get up to 200,000 characters. If they are longer, the short ones stay whole, the long ones share the rest with their newest part, and the new session can search up to 200,000 characters of each one. If Workbench cannot read one of them, the terminal asks if it goes on without it. If the account of one is not signed in, nothing starts: sign in, or uncheck that session.
- **Copy session IDs** copies one ID on each line, in the order in which you checked them.
- **Close…** first lists the agents, their sub-agents and the programs that stop. It closes only the checked sessions, and a space only if nothing else is open in it. A session that starts work after the question stays open.

Workbench leaves out a session whose ID it cannot tell, and says which one. That is a session before its first message, a plain terminal or a session that Workbench did not start.

The same in a terminal, with the ID, account and folder of each session:

```sh
"$workbench" --here --combine --account '<account-id>' '<session-id>' '<its-account>' '<its-folder>' '<session-id>' '<its-account>' '<its-folder>'
```

## Start from another session

Right-click a session in Spaces, Sessions or Agents, or a result of the search in Sessions, on this Mac. In that search field, `Shift F10` opens the menu of the selected result. The list of “Resume a session…” has the same actions in the menu of each session. The original stays as it is, also while it works. The new session opens in its own space and in the same folder. It does not copy your files, so two sessions in one folder can change the same file.

- **Fork session…** continues from the conversation in a new session. The list starts with the account of the session. Under “Same account” and “Other account, same history”, the tool copies the whole conversation itself. For a Claude Code session, that also works in your other Claude accounts, which get a copy of the transcript. If the other account already has its own copy of the session, for example because it went on there, Workbench can stop and tell you to fork that one. “Delete history” for the first account does not remove the copy in the other one. Under the last heading, which ends with “reads the history (uses quota)”, the new session reads the newest part of the conversation from a file, up to 200,000 characters. It loses images, thinking and long tool output. A long transcript uses much of the quota of that account at once.
- **New session from a summary…** first asks the account of the original session for a summary, with the default model of its tool. This uses its quota and can take some minutes. The new session starts with the summary and can search the transcript. If the summary fails, for example at a usage limit, the terminal asks if the new session gets the transcript in its place.
- **Copy session ID** copies the ID that the tool uses. For a live session, Workbench first checks which session the terminal has now. A new session can have no ID before its first message. This is the only one of the three that works for a session on another machine.

With a transcript or a summary, the new session reads the file, tells you the goal, the state and the next step, and waits for you. It is told to change nothing before that. A fork has only what the tool saved, so a turn that still runs can be missing. Permissions that you gave for one session do not carry over.

| Tool | Exact fork | What it cannot do |
| --- | --- | --- |
| Claude Code | `--resume ID --fork-session` | Fork a session of another tool |
| Codex | `codex fork ID` | Fork into another account. The fork needs the file of the original, so keep it |
| Antigravity | `session/fork` of `agy acp`, because it has no option for it | Fork into another account, or without a sign-in |
| Grok | `--resume ID --fork-session` | Fork into another account |

Workbench writes the transcript and the summary to `<root>/state/workbench/handoffs/`, where only your account can read them. It masks common shapes of keys and passwords, but not each secret. The start of any session from Workbench removes those older than seven days, and “Delete history” for an account removes those from that account, also if other accounts are in them. A process list never shows the text.

The same in a terminal, in the folder of the session:

```sh
"$workbench" --here --fork '<session-id>' --from '<its-account>' --account '<account-id>'
"$workbench" --here --summary '<session-id>' --from '<its-account>' --account '<account-id>'
```

## Use the bar

The bar at the left edge always shows. Its icons open Spaces, Sessions, the [Explorer](files.md) and [“Go to file, tab or text”](guides/tabs.md#find-a-file-a-tab-or-text). Click the icon of the view that shows to close the sidebar. A red dot on Spaces means that an agent needs you.

While the sidebar is closed, the bar also has the logo and the state of each session that works, is done or needs you, the most urgent first. Point at one to read its name, state and checkout, and click it to go there. The number beside the moon counts the idle sessions, and a click on it opens Sessions.

At the bottom are CPU, RAM and the free disk space, [Accounts](accounts.md), the computer of the shown space, and Settings.

CPU, RAM and disk update when you return to the window, change terminals or point at the bar. A reading stays current for 15 seconds, or for 3 when you point at it. Click them, or choose “Processes: Show or end…” in the palette, to see the top processes and end one. “End process” asks first. It is not there for the processes of Herdr and of other users, or for the one that keeps you signed in.

## Read the sidebar

The sidebar opens in the view that you used last. The logo identifies the tool. The indicators show the session state in priority order.

1. “Needs you” shows a red message with an exclamation mark.
2. “Done” shows green checks until you view the result on any client.
3. “Working” shows a purple pulse.
4. “Idle” shows a gray moon.
5. “Unreported” shows no state, because Herdr has none from the tool.

Click a repository, checkout or folder to fold it. A folded row shows the most urgent state in it and how many sessions and sub-agents have that state. Its tooltip counts all states. Click the count to see who needs you. A shell with live children stays visible beside other agents.

A pin after the name of a repository says that it stays in the list. A warning sign on a checkout says that a merge stopped at a conflict, or that a Git command failed. Click it to see more. A computer that Herdr cannot reach has a row at the end of Spaces. Click it to open the computers in Settings.

In Spaces, click a session to focus it. The button on its row counts the child agents in their most urgent state. Its tooltip counts all states. Click it, choose “Hide sub-agents” in the menu or press Left on the row to fold them. Right shows them again. Herdr remembers the setting and reveals a hidden child when you select it. Drag repositories and folders on one machine, checkouts within a repository or sessions within a folder to change their order. Children move with their parent.

The row of a Workbench worker on this computer also says what its coordinator still has to do. These words change no count, no color and no “Go to next waiting”.

- “Not checked”: the coordinator has not handled the report.
- “Waits for coordinator”: the worker is blocked and waits for an answer from the coordinator.
- “Waits for job”: the worker waits for a job that it started.
- “No report”: the turn ended without a report.
- “Yours”: the coordinator gave the worker to you.
- “Exited (1)”: the worker ended by itself with this exit code. If it is not 0, the row has a red mark in place of its state. The row stays until the coordinator removes the worker. No total and no list counts it, and a click does nothing.

Point at the row, or reach it with Tab, to read the time in this state, the first line of the report and the paths that the worker owns. For an exited worker, it also gives the folder. A long time is not a failure. If the sidebar is narrower than 320 px, an icon takes the place of the words, and its tooltip says them. The words refresh when a worker changes, and every 30 seconds while the window is visible. If Workbench cannot read them, the row shows only the state.

If a tool has several accounts, the tooltip of a session or worker names its account, in Spaces and in Sessions. From 250 px, a row in Sessions also shows it as text beside the state. This needs a session that Workbench started on this computer. For all others, the row names no account.

## Search conversations

Click “Search sessions or go to a view” above Spaces to see commands and recent sessions. The same search opens in a regular window and in full screen. Type a session name or words from a message. Choose “Prompts” to search only your messages. Press `Cmd Shift P` for Herdr’s full command palette.

To filter the sidebar in place, choose Sessions and type in “Search sessions”. All includes saved sessions during a search. “Needs you”, “Working”, “Done” and “Idle” show matching live sessions. A session that matches by a message has an excerpt of it. If the history cannot be read, the search says why and still finds the open sessions by their title. Clear the field or press Escape to restore the previous live list, filter and scroll position. The window and the sidebar keep separate searches.

- Try `you: bold` to find your prompts about bold text. An unquoted word matches the start of a word. Use `"bold fonts"` for adjacent whole words or `ai: "bold fonts"` for replies only.
- Combine filters with words, as in `tool:codex repo:aspen after:7d bold`. The tools are `claude`, `codex`, `agy` and `grok`. The repository filter matches part of the folder path. A `/` at its end stops `repo:kit/aspen/` from also finding `kit/aspen-web`. The time filter uses the last seven days in this example. Use `is:running` for working agents or `is:saved` for history without a matched live terminal.
- Best match puts names first, then your messages, then replies. Newer sessions come first within each group. If both a name and a message match, the session keeps its name ranking and opens at the message. Click the sort control to cycle through Most recent, Oldest, Name and Best match. A session appears once per machine and profile, with a count and an excerpt for message matches.
- Click a result or use Up, Down and Enter to read it. Choose “Only my prompts” or “Whole conversation”. Scroll or use Up and Down within a page. Use Earlier and Later or Left and Right to change pages. Escape returns to the list. Only “Show session” goes to a live terminal, and only “Resume” starts the saved session in its original folder and account. `Cmd Enter` does the same, also on the selected result in the sidebar. Resume uses the Workbench launcher with its normal approval settings and the [start options](accounts.md#set-start-options) of the account. If the session changed, search again.

In the search window, `Ctrl P` switches between prompts and full history, `Ctrl S` changes the sort order and `Ctrl R` retries a failed request. Commands remain available while history loads.

Open a saved result from either search. Choose “Insights” or press `Ctrl Shift I` to inspect the matching prompt or the session around a reply or title. The action requires a verified saved result. A live pane alone is insufficient. Back returns to that search and restores the selected row. If the source changed, search again.

### History and privacy

Each ready machine needs its own Workbench installation and accounts. On remote machines, put `workbench` and `workbench-search` on PATH. Search sends the query to those machines. Each machine keeps its own SQLite index in `<root>/cache/workbench-search/index.sqlite3`. The index stores message text and local feedback in plain text. Only its owner can access the folder and databases. Checks and Artifacts share [their own database](checks.md#saved-data-and-privacy) in this folder.

The next refresh that confirms a deletion removes the deleted history and its dependent feedback from the index. For a removed account with kept history, a refresh hides the history and its feedback. When you connect the account again, the next refresh shows them again. If a folder cannot be read, search warns you and keeps its saved results. If Grok cannot export a session or returns an unknown format, search keeps cached replies and includes new prompts from the project log. Repeated failures leave unchanged results open. It marks this history as stale. Stale history cannot support a recommendation. Search reads only connected accounts in the Workbench root. A linked or unavailable account can block access to its index.

To rebuild the index, close search and Insights, wait for updates to finish and move the `workbench-search` cache folder aside. Opening search rebuilds history from the original files. Feedback stays in the old folder. Rebuilding can recover indentation missing from older Grok or Antigravity imports if the original text is still available.

The first refresh after an update can take time to index titles and prompt patterns for a large history. Later searches show cached results while changes load. Search waits for a 120 ms pause in typing before it sends a new query. Changing the status or sort order takes effect immediately. No search service runs in the background between searches. You can browse results while another machine connects. If a page fails to load, “Try again” requests the same page.

Search reads Claude Code profiles, Codex sessions and archived rollouts, Antigravity CLI summaries and transcript logs, and Grok session exports and prompt history. It groups split Codex files by session and profile. If the files disagree on the order or text of a shared message, the history counts the session as one “with an uncertain order”. You can still read and search the messages. They cannot support a recommendation. It excludes known worker conversations, injected instructions and tool output from saved history. A session without a readable transcript can have only a name or saved prompts. A live session without a verified link to its saved history can appear separately. If two terminals show the same session, each has its own row and a text match appears on one of them. Archived sessions can be read even when the tool cannot resume them.

## Insights

Choose Insights at the bottom of the rail at the right edge of the window, or press `Cmd Shift P` and choose “Insights: Open”. It opens as one tab with four sections. The filters for the period, project and tool apply to all of them. Each one opens a menu below its button: use the arrow keys and Enter, or type the first letter of a word. The menu of the projects has a field for a part of the name. In a narrow tab, one button holds all filters and shows the period and how many others are set, such as “30 days, 2 more”.

- **Overview** shows the total tokens, the change from the period before, a daily chart, the largest changes and the account limits that Accounts saved last.
- **Usage** splits the tokens by day, tool, model and project, by you and your subagents, and by effort. It also shows how much of the input came from the cache.
- **Work** shows failed tool calls, interruptions and compactions for each project and model. For Claude it also shows prompts that correct an answer, and features that needed a fix within 48 hours. “Sessions worth a look” opens a session in the reader.
- **History** holds your prompts, sessions, patterns and recommendations, as described below.

Overview, Usage and Work cover Claude Code and Codex on this Mac only. They show no prices. A failed tool call is one that ended in an error or that a permission rule blocked. The number of corrections is an estimate from your words.

The saved numbers show at once, then one refresh runs. The first refresh reads all your history and can take half a minute. After that, only the refresh button or a new opening starts one.

Herdr keeps the daily totals in `<root>/state/workbench/insights/usage.json`, because Claude Code deletes its transcripts after 30 days. The file holds days, numbers, your time zone and the names of tools, models, efforts, roles and projects, with a code for each folder but not its path. It holds no prompt text. Keep a backup. You cannot count a day again after its transcripts are gone. Days follow the time zone of the first refresh, also when you travel, and a folder keeps its first project name, so that no work counts twice. `sessions.json` beside it holds session IDs, titles and folders, and Herdr can build it again. Only your account can read the two files.

### History

Select Prompts, Sessions, Patterns or Recommendations. Use Tab to move between controls, arrow keys to move in a list and Enter to open a row. Escape closes a menu, empties the search or goes back. It never closes the tab. Browsing never starts or resumes a terminal.

To find guidance about bold fonts, choose “All dates” and search for `"bold fonts"`. Try `bold` for a wider search. All four lists search shortly after you stop typing. The search matches your messages. Use “Search sessions or go to a view” to include replies and session names. Select a machine, tool or project to narrow the results. The filter for the machine shows if you have more than one. In the menu of the projects you can also type the full path of a folder. Only selected ready machines receive the search. An offline machine drops out of the totals until it reconnects.

“Period” goes by the last update of a session and defaults to the last 30 days. It includes the start of the range and excludes its end. The time belongs to the session. A prompt can be older. “All dates” includes undated sessions. Opening an older search result leaves your filters in place. Use “Refresh” to move the date range to the current time and check for new sessions on all selected machines.

The lists count saved user messages once per session after merging split logs. A fork counts as a separate session. Live panes add nothing. A title alone counts as one session and zero prompts. Projects are distinct paths on each machine. With a search the counts cover matching prompts and the sessions that contain them. The reader marks inherited prompts and prompts of unknown origin. Missing replies, incomplete history and uncertain message order limit what you can conclude. The foot of the tab counts these sessions, such as “3 sessions are incomplete”. Click it to see what is missing. These sessions need no action. A row with red text means a problem, such as an offline machine, a failed refresh or history that is out of date, and has “Try again”.

Choose “View session” for context. Use Previous, Next or a message number to move between saved messages. Earlier and Later show the other parts of a long message. “Show IDs” shows the ID, account and folder of the session as text that you can copy. “Copy prompt” copies one complete user message up to 8 MiB, including indentation. Workbench reads up to 1 MiB per copy request and checks the saved version again before it writes to the clipboard. A failed or cancelled copy leaves the clipboard unchanged. You can still read larger messages in parts. If session details are too large for a results page, the list stops at the last readable row and shows a warning. “Try again” requests the page again. Refresh checks for changes to the original history.

### Patterns and recommendations

Patterns show exact repeats and short English instructions found in at least three sessions on one machine. A phrase counts once per prompt. Open an example to check the original text. A recommendation needs at least three independent sources. Inherited copies add no independent support. Unknown origins, conflicts or withdrawals can prevent a suggestion even when the search hides the conflicting message. Compound requests such as “Use bold and italics” can appear as examples. They do not qualify as a single rule.

“Copy rule” writes only to your clipboard. Useful, Dismiss and Restore apply to that version of the suggestion on its source machine. A temporary read failure hides the suggestion until the source is available again. Adding a different session to the same Grok project log keeps your feedback. These actions leave the original history and project rules unchanged.

## Find a live session

Choose Sessions in the [bar](#use-the-bar). It has all agents and sub-agents, also those in a folded repository and on connected machines, in groups. Pinned agents come first, then one group for each state, the most urgent first. The button at the top opens “Order agents”: “By priority”, or “By checkout” with one group for each checkout. The choice holds for Agents too, which hides while Sessions shows, because it has the same agents. Click a group to fold it. Its row then shows the most urgent state in it. Each matching agent and sub-agent counts once. Shells, saved sessions, closed sessions and unavailable machines are excluded.

- All shows every open agent, also those that are idle or report no state.
- “Needs you” shows agents that need your input.
- “Working” shows agents that work.
- “Done” shows agents with a result that you did not read yet. When you read it on any client, the agent is idle.
- “Idle” shows the others that report a state.

Each row shows the state icon, tool logo when available, title, age when known, checkout and status. A bent arrow marks a sub-agent. If two repositories have the same name, the checkout includes the owner. A child on another machine without a folder shows its machine name or “Local”.

Click a row or press Enter to visit its pane. A sub-agent without a pane opens in a preview. Switching views keeps the active pane, folds and filter. Each view keeps its own scroll position and keyboard focus. The next time you open Workbench, All is selected.

Press Tab to reach the filters. Use Left and Right to change them.

- From a width of 440 px, the filters are tabs with their counts.
- Below that, press Enter to open the menu of the filters. Use Up or Down, then Enter to choose or Escape to cancel.

If the filter has no matches, choose “Show all sessions”. If the focused row leaves the list, focus returns to the filter. If the agent resumed work, choose “Show working sessions” to find it.

“Agents: Go to next waiting” searches all groups for blocked agents first, then unread results. In Sessions it switches to All if the filter hides the target, and unfolds its group. The line “2 need you” above Spaces and the arrow in Sessions do the same.

## Use the Zsh integration

For the optional shell integration, add this line to your interactive Zsh startup file, usually `~/.zshrc`. Replace the default path with your [installed path](install.md#install-on-macos) if you chose another root.

```sh
source "$HOME/Library/Application Support/herdr-workbench/bin/workbench-shell.zsh"
```

In a new Zsh session, run `workbench` by name to use the shell function. Press `Ctrl-T` to change the current shell’s folder. When you launch an agent in a selected folder, the shell also changes to that folder when the agent exits. Calling the launcher by absolute path bypasses the function.

## Set up another machine

The installer is for a computer with Herdr Desktop. On a machine that you only reach from Spaces, install Git, zsh, jq, ripgrep, fzf 0.71 or later, Python, Rust, Cargo and a C compiler, such as `build-essential` on Debian and Ubuntu. The [install page](install.md#install-on-macos) has the versions. Then clone this repo, build the [release](../CONTRIBUTING.md#checks) and run this in Bash from the checkout:

```sh
umask 077
root=$(workbench-cli/target/release/workbench --init-root)
mkdir -p "$root/bin"
source ./package.sh
copy_command() {
  if [[ $1 == bin/* || $1 == workbench-cli/helpers/* ]]; then cp "$1" "$root/$2"; fi
}
package_files copy_command
cp workbench-cli/target/release/workbench "$root/bin/workbench-core"
cp workbench-cli/target/release/workbench-{search,render} "$root/bin"
cp -R roles skills "$root" && rm -r "$root/skills/run-herdr-app"
"$root/bin/workbench" --setup
```

Add `$root/bin` to the PATH of that machine, and connect its accounts there with `workbench --connect`.

## Recover after a restart

When Core is still running, reopening the app reconnects to live terminals. After a Core or macOS restart, Herdr can restore a terminal with a fresh shell. Herdr’s own resume command takes priority. Otherwise, with the [Zsh integration](#use-the-zsh-integration), Workbench tries once at the first idle prompt to resume a managed Claude Code, Codex or Antigravity conversation in its original folder and account. It sends no prompt and repeats no command. Check the last turn before you continue.

Recovery on macOS needs `hc` and `lsof` on PATH. Spaces keeps a private record in `<root>/state/workbench/recovery/` for each retained local terminal whose top-level conversation it can identify. Exiting the agent normally or closing the terminal retires the record. Closing the app alone keeps it. Workbench skips remote sessions, child agents and shells with input waiting.

Recovery checks each terminal separately. Only one terminal can restore a given conversation in the same account. Private lock files and claim markers can remain in the recovery folder after a record is gone. The markers prevent an older record from starting the same conversation again.

A layout without the Workbench launcher can register a new local Claude Code conversation with Core before Claude writes its session ID. This applies only to a retained, top-level terminal and a managed account with a known login. On restart, recovery checks the login, original folder, process record and saved conversation before it resumes. A missing or conflicting record stops recovery. Linked accounts keep their normal start. If you press Ctrl+Z to suspend a new standalone session, exit the temporary shell to continue the same session. If the launcher is installed, the existing recovery path stays in use.

If you see “Cannot save sessions for recovery”, Workbench automatically retries the terminals that failed. If it cannot identify them, it retries the batch. If the warning persists, check that Herdr Core is running and that you can write to the recovery folder.

If a resume fails, fix the problem shown in that terminal and run `workbench-recover` there. If the terminal or its record is gone, use “Resume a session…” in the folder menu.

## Reopen at macOS login

The installer leaves login items alone. The installed launcher can print a LaunchAgent for the current installation. Set `workbench` as in the [install page](install.md#install-on-macos). Inspect the output first. It includes the absolute entries in your current PATH. Use a shell with trusted paths for `herdr-app`, `hc`, `jq` and your provider commands.

```sh
"$workbench" --login-plist
```

To opt in, save that output in your own LaunchAgents folder. The following commands refuse to overwrite an existing file.

```sh
mkdir -p "$HOME/Library/LaunchAgents"
(umask 077 && set -C && "$workbench" --login-plist > "$HOME/Library/LaunchAgents/org.herdr-workbench.login.plist")
```

At the next login, the agent runs the same installed launcher with `--desktop`. You can quit the app and leave it closed. To stop opening it at future logins, remove the `org.herdr-workbench.login.plist` file you saved. Remove the file before you move or uninstall Workbench.
