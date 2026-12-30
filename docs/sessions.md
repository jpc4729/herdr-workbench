# Sessions

Spaces groups paths under `<root>/projects/<owner>/<repo>/<folder>` by repository and checkout. Other local sessions appear under their folder and branch. Remote spaces stay separate. In Agents, sort by “Priority” or choose “Grouped by checkout”.

## Start or resume

- Click `+` in the sidebar header to find a repository, choose an empty space or enter an existing folder path. Use `~`, a path starting with `~/` or an absolute path. Press `Ctrl-S` to pin or unpin a repository. Pinned repositories stay in Spaces after the last session closes. Click an idle pin to choose a checkout.
- On a repository, checkout or folder, point at the row, or reach it with Tab, and click `+` to start a session there. From 300 px, a second button opens a terminal, or starts a worktree on a repository. For all actions, open `…` or right-click the row. Choose “New session…” to select an account or “New terminal here” for a shell. The account list shows cached usage. Choose “Saved sessions” in the account list to open the [terminal picker](../README.md#use-the-picker) in that folder.
- In the folder menu, “Saved sessions” shows the ten newest saved sessions below the live ones. The list updates every 30 seconds and when live sessions change. Click a session to resume it. Right-click a saved Claude session to select another profile. Saved Claude and Codex worker titles begin with `worker:`. Handoff sessions keep their titles.
- To start a new session from another one, right-click a live session, a sub-agent, a saved session or a search result. See [Start from another session](#start-from-another-session).
- “Recently closed” shows up to five sessions from the last seven days. If a session’s folder was removed, the menu disables its entry. To reopen the last session, choose “Agents: Reopen last closed session” in the command palette.
- To find any session that is not open, choose “All recent sessions…” in the menu of a repository. See [Find a session to resume](#find-a-session-to-resume).
- To end many sessions at once, choose “Close … idle sessions…” in the menu of a checkout or folder on this Mac. A question lists them first. Sessions that work, wait for you or are pinned, also by their tab, stay open. So does one with a sub-agent that works, waits or stopped on an error, or a program that still runs.
- To name a session, choose “Rename…” in its menu, in Spaces or in Agents. Both lists and the search show the same name. In Agents, a sub-agent with a pane has “Rename pane…”. An empty name brings the title of the tool back. The tooltip keeps that title.
- “Close space…” in the menu of a session first lists the agents, their sub-agents and the programs that stop with the space.
- In Agents, point at a row, or reach it with Tab, and click `…`, or right-click the row, to show, rename, pin, split or end the agent. For a sub-agent without a tab, the menu has “Peek” and “Open in a tab”.
- On a remote folder, “New or saved session…” runs `workbench --here` on that machine. [Set up that machine](#set-up-another-machine) first.

Spaces checks several folders in one request. Each folder keeps its own results and limit. “Recently closed” keeps separate entries when accounts share a session ID. Spaces checks Claude Code again after `/clear` and skips a process ID that appears in more than one account. For Codex and Antigravity, Spaces checks the running terminal. If it cannot confirm the account and session before you close the terminal, use “Saved sessions” and select the correct account. Closing a folder clears its cached list. The conversations stay on disk.

The picker skips Codex threads with an active writer. On Linux, it reads `/proc/locks` without taking a lock. If it cannot read that file, it skips threads with an existing lock file.

## Find a session to resume

“All recent sessions…” in the `…` menu of a repository opens a list of the sessions of all repositories, tools and accounts that are not open. The last closed session is first. Type to search names and messages, with the same words and filters as in [Search conversations](#search-conversations), such as `tool:codex` or `repo:aspen`.

- Press Enter or click a session to resume it in a new space, in its original folder and account.
- Press `Ctrl O` or right-click it to read it first.
- “Folder removed” marks a session whose folder is gone, such as a removed worktree. You can read it but not resume it.

Spaces knows when a Claude Code, Codex or Antigravity session closed on this Mac in the last seven days, for up to 30 sessions of each repository. For all others, such as older or Grok sessions, the time is that of the last message. Point at a row to see which of the two it is. The order and `after:7d` use the same time.

Workbench cannot always tell that a session is open, for example for Grok. The list can then show it, but it does not start a second time.

## Start from another session

Right-click a session in Spaces, Sessions or Agents, or a result of the search in Sessions, on this Mac. In that search field, `Shift F10` opens the menu of the selected result. Search also finds saved Grok sessions and those older than the ten under “Saved sessions”. The original stays as it is, also while it works. The new session opens in its own space and in the same folder. It does not copy your files, so two sessions in one folder can change the same file.

- **Fork session…** continues from the conversation in a new session. The list starts with the account of the session. Under the two “Exact fork” headings, the tool copies the whole conversation itself. For a Claude Code session, that also works in your other Claude accounts, which get a copy of the transcript. If the other account already has its own copy of the session, for example because it went on there, Workbench can stop and tell you to fork that one. “Delete history” for the first account does not remove the copy in the other one. Under “Starts with the transcript”, the new session reads the newest part of the conversation from a file, up to 200,000 characters. It loses images, thinking and long tool output. A long transcript uses much of the quota of that account at once.
- **New session from a summary…** first asks the account of the original session for a summary, with the default model of its tool. This uses its quota and can take some minutes. The new session starts with the summary and can search the transcript. If the summary fails, for example at a usage limit, the terminal asks if the new session gets the transcript in its place.
- **Copy session ID** copies the ID that the tool uses. For a live session, Workbench first checks which session the terminal has now. A new session can have no ID before its first message. This is the only one of the three that works for a session on another machine.

With a transcript or a summary, the new session reads the file, tells you the goal, the state and the next step, and waits for you. It is told to change nothing before that. A fork has only what the tool saved, so a turn that still runs can be missing. Permissions that you gave for one session do not carry over.

| Tool | Exact fork | What it cannot do |
| --- | --- | --- |
| Claude Code | `--resume ID --fork-session` | Fork a session of another tool |
| Codex | `codex fork ID` | Fork into another account. The fork needs the file of the original, so keep it |
| Antigravity | `session/fork` of `agy acp`, because it has no option for it | Fork into another account, or without a sign-in |
| Grok | `--resume ID --fork-session` | Fork into another account |

Workbench writes the transcript and the summary to `<root>/state/workbench/handoffs/`, where only your account can read them. It masks common shapes of keys and passwords, but not each secret. The start of any session from Workbench removes those older than seven days, and “Delete history” for an account removes those from that account. A process list never shows the text.

The same in a terminal, in the folder of the session:

```sh
"$workbench" --here --fork '<session-id>' --from '<its-account>' --account '<account-id>'
"$workbench" --here --summary '<session-id>' --from '<its-account>' --account '<account-id>'
```

## Use the bar

The bar at the left edge always shows. Its icons open Spaces, Sessions, the [Explorer](files.md) and [“Go to file…”](tabs.md#find-a-file-a-tab-or-text). Click the icon of the view that shows to close the sidebar. A red dot on Spaces means that an agent needs you.

While the sidebar is closed, the bar also has the logo and the state of each session that works, is done or needs you, the most urgent first. Point at one to read its name, state and checkout, and click it to go there. The number beside the moon counts the idle sessions, and a click on it opens Sessions.

At the bottom are CPU, RAM and the free disk space, [Accounts](accounts.md), the computer of the shown space, and Settings.

## Read the sidebar

The sidebar opens in the view that you used last. The logo identifies the tool. The indicators show the session state in priority order.

1. “Needs you” shows a red exclamation mark.
2. “Done” shows green checks until you view the result on any client.
3. “Working” shows a pulse and a purple dot.
4. “Idle” shows a moon and a gray ring.
5. “Unreported” shows a small gray dot when Herdr has no status from the tool.

Click a repository, checkout or folder to fold it. A folded row counts live top-level sessions and shows the highest priority state across the sessions and their children. Click the count to see who is waiting. A shell with live children stays visible beside other agents.

A pin after the name of a repository marks it as pinned.

In Spaces, click a session to focus it. The button on its row counts the child agents in their most urgent state. Its tooltip counts all states. Click it to fold them. Herdr remembers the setting and reveals a hidden child when you select it. Drag repositories and folders on one machine, checkouts within a repository or sessions within a folder to change their order. Children move with their parent.

The row of a Workbench worker on this computer also says what its coordinator still has to do. These words change no count, no color and no “Go to next waiting”.

- “Not checked”: the coordinator has not handled the report.
- “Needs answer”: the worker is blocked and waits for an answer from the coordinator.
- “Waits for job”: the worker waits for a job that it started.
- “No report”: the turn ended without a report.
- “Yours”: the coordinator gave the worker to you.
- “Exited (1)”: the worker ended by itself with this exit code. The row stays until the coordinator removes the worker. No total and no list counts it, and a click does nothing.

Point at the row, or reach it with Tab, to read the time in this state, the first line of the report and the paths that the worker owns. For an exited worker, it also gives the folder. A long time is not a failure. Below 250 px, the row shows only the name. The words refresh when a worker changes, and every 30 seconds while the window is visible. If Workbench cannot read them, the row shows only the state.

If a tool has several accounts, the tooltip of a session or worker names its account, in Spaces and in Sessions. From 250 px, a row in Sessions also shows it as text beside the state. This needs a session that Workbench started on this computer. For all others, the row names no account.

## Search conversations

Click “Search or run” in the Workbench sidebar to see commands and recent sessions. The same search opens in a regular window and in full screen. Type a session name or words from a message. Choose “Prompts” to search only your messages. Press `Cmd Shift P` for Herdr’s full command palette.

To filter the sidebar in place, choose Sessions and type in “Search sessions” below the status controls. All includes saved sessions during a search. “Needs you”, Working and Done show matching live sessions. Clear the field or press Escape to restore the previous live list, filter and scroll position. The window and the sidebar keep separate searches.

- Try `you: bold` to find your prompts about bold text. An unquoted word matches the start of a word. Use `"bold fonts"` for adjacent whole words or `ai: "bold fonts"` for replies only.
- Combine filters with words, as in `tool:codex repo:aspen after:7d bold`. The tools are `claude`, `codex`, `agy` and `grok`. The repository filter matches part of the folder path. The time filter uses the last seven days in this example. Use `is:running` for working agents or `is:saved` for history without a matched live terminal.
- Best match puts names first, then your messages, then replies. Newer sessions come first within each group. If both a name and a message match, the session keeps its name ranking and opens at the message. Click the sort control to cycle through Most recent, Oldest, Name and Best match. A session appears once per machine and profile, with a count and an excerpt for message matches.
- Click a result or use Up, Down and Enter to read it. Choose You for prompts or Full for the conversation. Scroll or use Up and Down within a page. Use Earlier and Later or Left and Right to change pages. Escape returns to the list. Only Focus or Resume (`Cmd Enter`) switches to a live terminal or starts the saved session in its original folder and account. Resume uses the Workbench launcher with its normal approval settings and the [start options](accounts.md#set-start-options) of the account. If the session changed, search again.

In the search window, `Ctrl P` switches between prompts and full history, `Ctrl S` changes the sort order and `Ctrl R` retries a failed request. Commands remain available while history loads.

Open a saved result from either search. Choose “Insights” or press `Ctrl Shift I` to inspect the matching prompt or the session around a reply or title. The action requires a verified saved result. A live pane alone is insufficient. Back returns to that search and restores the selected row. If the source changed, search again.

### History and privacy

Each ready machine needs its own Workbench installation and accounts. On remote machines, put `workbench` and `workbench-search` on PATH. Search sends the query to those machines. Each machine keeps its own SQLite index in `<root>/cache/workbench-search/index.sqlite3`. The index stores message text and local feedback in plain text. Only its owner can access the folder and databases. A review preview uses `reviews.sqlite3` in the same folder for short-lived reservation details. It stores no message bodies there. Checks and Artifacts share [their own database](checks.md#saved-data-and-privacy) in this folder.

The next refresh that confirms a deletion removes the deleted history and its dependent feedback from the index. For a removed account with kept history, a refresh hides the history and its feedback. When you connect the account again, the next refresh shows them again. If a folder cannot be read, search warns you and keeps its saved results. If Grok cannot export a session or returns an unknown format, search keeps cached replies and includes new prompts from the project log. Repeated failures leave unchanged results open. It marks this history as stale. Stale history cannot support a recommendation or a review. Search reads only connected accounts in the Workbench root. A linked or unavailable account can block access to its index.

To rebuild the index, close search and Insights, wait for updates to finish and move the `workbench-search` cache folder aside. Opening search rebuilds history from the original files. Feedback stays in the old folder. Rebuilding can recover indentation missing from older Grok or Antigravity imports if the original text is still available.

The first refresh after an update can take time to index titles and prompt patterns for a large history. Later searches show cached results while changes load. Search waits for a 120 ms pause in typing before it sends a new query. Changing the status or sort order takes effect immediately. No search service runs in the background between searches. You can browse results while another machine connects. If a page fails to load, Retry requests the same page.

Search reads Claude Code profiles, Codex sessions and archived rollouts, Antigravity CLI summaries and transcript logs, and Grok session exports and prompt history. It groups split Codex files by session and profile. If the files disagree on the order or text of a shared message, the reader shows “Order unknown”. You can still search the messages. They cannot support a recommendation. It excludes known worker conversations, injected instructions and tool output from saved history. A session without a readable transcript can have only a name or saved prompts. A live session without a verified link to its saved history can appear separately. If two terminals show the same session, each has its own row and a text match appears on one of them. Archived sessions can be read even when the tool cannot resume them.

## Insights

Choose Insights at the bottom of the rail at the right edge of the window, or press `Cmd Shift P` and choose “Insights”. It opens as one tab with four sections. The filters for the period, project and tool apply to all of them.

- **Overview** shows the total tokens, the change from the period before, a daily chart, the largest changes and the account limits that Accounts saved last.
- **Usage** splits the tokens by day, tool, model and project, by you and your subagents, and by effort. It also shows how much of the input came from the cache.
- **Work** shows failed tool calls, interruptions and compactions for each project and model. For Claude it also shows prompts that correct an answer, and features that needed a fix within 48 hours. “Sessions worth a look” opens a session in the reader.
- **Prompts** holds your prompts, sessions, patterns and recommendations, as described below.

Overview, Usage and Work cover Claude Code and Codex on this Mac only. They show no prices. A failed tool call is one that ended in an error or that a permission rule blocked. The number of corrections is an estimate from your words.

The saved numbers show at once, then one refresh runs. The first refresh reads all your history and can take half a minute. After that, only the refresh button or a new opening starts one.

Herdr keeps the daily totals in `<root>/state/workbench/insights/usage.json`, because Claude Code deletes its transcripts after 30 days. The file holds days, numbers, your time zone and the names of tools, models, efforts, roles and projects, with a code for each folder but not its path. It holds no prompt text. Keep a backup. You cannot count a day again after its transcripts are gone. Days follow the time zone of the first refresh, also when you travel, and a folder keeps its first project name, so that no work counts twice. `sessions.json` beside it holds session IDs, titles and folders, and Herdr can build it again. Only your account can read the two files.

### Prompts

Select Prompts, Sessions, Patterns or Recommendations. Use Tab to move between controls, arrow keys to move in a list and Enter to open a row. In narrow tabs, use the menus. Escape closes a menu or preview or goes back. It never closes the tab. Browsing never starts or resumes a terminal.

To find guidance about bold fonts, choose “All dates” and search for `"bold fonts"`. Try `bold` for a wider search. The filter matches your messages. Use “Search or run” to include replies and session names. Select a machine, tool or project to narrow the results. Only selected ready machines receive the prompt filter. An offline machine drops out of the totals until it reconnects.

“Period” goes by the last update of a session and defaults to the last 30 days. It includes the start of the range and excludes its end. The time belongs to the session. A prompt can be older. “All dates” includes undated sessions. Opening an older search result leaves your filters in place. Use “Refresh saved history” to move the date range to the current time and check for new sessions on all selected machines.

The lists count saved user messages once per session after merging split logs. A fork counts as a separate session. Live panes add nothing. A title alone counts as one session and zero prompts. Projects are distinct paths on each machine. With a text filter the counts cover matching prompts and the sessions that contain them. The reader marks inherited prompts and prompts of unknown origin. Missing replies, incomplete history and uncertain message order limit what you can conclude. A gray line counts these sessions, and Details explains each limit. They need no action. Red text means a problem, such as an offline machine or stale history.

Choose “View session” for context. Use Previous, Next or a message number to move between saved messages. Earlier and Later show other byte ranges of a long message. “Copy prompt” copies one complete user message up to 8 MiB, including indentation. Workbench reads up to 1 MiB per copy request and checks the saved version again before it writes to the clipboard. A failed or cancelled copy leaves the clipboard unchanged. You can still read larger messages in parts. If session details are too large for a results page, the list stops at the last readable row and shows a warning. Retry requests the page again. Refresh checks for changes to the original history.

### Patterns and recommendations

Press Enter or choose Search to update a pattern filter. Patterns show exact repeats and short English instructions found in at least three sessions on one machine. A phrase counts once per prompt. Open an example to check the original text. A recommendation needs at least three independent sources. Inherited copies add no independent support. Unknown origins, conflicts or withdrawals can prevent a suggestion even when the text filter hides the conflicting message. Compound requests such as “Use bold and italics” can appear as examples. They do not qualify as a single rule.

“Copy rule” writes only to your clipboard. Useful, Dismiss and Restore apply to that version of the suggestion on its source machine. A temporary read failure hides the suggestion until the source is available again. Adding a different session to the same Grok project log keeps your feedback. These actions leave the original history and project rules unchanged.

### Review a local prompt or session

Workbench cannot send a review: it has no verified provider with a fixed account, billing route and isolated environment. “Review prompt…” and “Review session…” let you inspect the proposed request for local history. Nothing goes to a model. Remote history cannot be reviewed. A session with only assistant replies stays readable. Review requires at least one indexed user prompt.

The preview shows whole messages, instructions, omissions and an expiry. The prompt budget is 32 KiB of message text with up to two messages on each side. A session can use 64 KiB. If the target cannot fit, a prerequisite is missing or a source is unverified, the preview says so. Use “Open omission” to inspect a saved message left out of the preview.

## Find a live session

Choose Sessions in the [bar](#use-the-bar). The list follows the order in Spaces and includes agents inside folded groups and on connected machines. Each matching agent and sub-agent counts once. Shells, saved sessions, closed sessions and unavailable machines are excluded.

- All shows every open agent, also those that are idle or report no state.
- “Needs you” shows agents that need your input.
- Working shows agents marked Working in Spaces.
- Done shows open agents whose latest terminal report is `done`. Reading a result on any client changes Unread to Read here and Done to Idle in Spaces. An unread result with an `idle` report counts only in All.

Each row shows the state icon, tool logo when available, title, age when known, checkout and status. A bent arrow marks a sub-agent. If two repositories have the same name, the checkout includes the owner. A child on another machine without a folder shows its machine name or “Local”.

Click a row or press Enter to visit its pane. A sub-agent without a pane opens in a preview. Switching views keeps the active pane, folds and filter. Each view keeps its own scroll position and keyboard focus. The next time you open Workbench, All is selected.

Press Tab to reach the filters. Use Left and Right to change them.

- At 320 px or wider, each filter shows a count.
- Below 320 px, press Enter to open the filter menu. Use Up or Down, then Enter to choose or Escape to cancel. A reason or read status can replace the state name.

If the filter has no matches, choose “Show all sessions”. If the focused row leaves the list, focus returns to the filter. If the agent resumed work, choose “Show working sessions” to find it.

“Agents: Go to next waiting” searches all groups for blocked agents first, then unread results. In Sessions it switches to All if the filter hides the target.

## Use the Zsh integration

For the optional shell integration, add this line to your interactive Zsh startup file, usually `~/.zshrc`. Replace the default path with your [installed path](../README.md#quick-start-on-macos) if you chose another root.

```sh
source "$HOME/Library/Application Support/herdr-workbench/bin/workbench-shell.zsh"
```

In a new Zsh session, run `workbench` by name to use the shell function. Press `Ctrl-T` to change the current shell’s folder. When you launch an agent in a selected folder, the shell also changes to that folder when the agent exits. Calling the launcher by absolute path bypasses the function.

## Set up another machine

The installer is for a computer with Herdr Desktop. On a machine that you only reach from Spaces, install Git, zsh, jq, ripgrep, fzf 0.71 or later, Python, Rust, Cargo and a C compiler, such as `build-essential` on Debian and Ubuntu. The [quick start](../README.md#quick-start-on-macos) has the versions. Then clone this repo, build the [release](../README.md#checks) and run this in Bash from the checkout:

```sh
umask 077
root=$(workbench-cli/target/release/workbench --init-root)
mkdir -p "$root/bin"
cp bin/* workbench-cli/helpers/* "$root/bin"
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

If you see “Couldn't save sessions for recovery”, Workbench automatically retries the terminals that failed. If it cannot identify them, it retries the batch. If the warning persists, check that Herdr Core is running and that you can write to the recovery folder.

If a resume fails, fix the problem shown in that terminal and run `workbench-recover` there. If the terminal or its record is gone, use “Saved sessions” in the folder menu.

## Reopen at macOS login

The installer leaves login items alone. The installed launcher can print a LaunchAgent for the current installation. Set `workbench` as in the [quick start](../README.md#quick-start-on-macos). Inspect the output first. It includes the absolute entries in your current PATH. Use a shell with trusted paths for `herdr-app`, `hc`, `jq` and your provider commands.

```sh
"$workbench" --login-plist
```

To opt in, save that output in your own LaunchAgents folder. The following commands refuse to overwrite an existing file.

```sh
mkdir -p "$HOME/Library/LaunchAgents"
(umask 077 && set -C && "$workbench" --login-plist > "$HOME/Library/LaunchAgents/org.herdr-workbench.login.plist")
```

At the next login, the agent runs the same installed launcher with `--desktop`. You can quit the app and leave it closed. To stop opening it at future logins, remove the `org.herdr-workbench.login.plist` file you saved. Remove the file before you move or uninstall Workbench.
