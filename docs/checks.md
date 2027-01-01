# Checks

Checks answers one question: can you release what this session made? The agent writes the report as a release reviewer, and Workbench checks each command and review against the record of the session, or against the report file of a Workbench reviewer.

- **A rate out of 10** with one or two sentences: if it is ready, for whom, and what to do first.
- **Failed:** what does not work, already open.
- **Missing:** what nobody checked, and what that can cost. A “Blocker” must happen before the release.
- **The checks,** in groups with the words of your request: what works, what happens when something goes wrong, and what stays the same. Tests, types and reviews are one group of them, not all.

Choose Checks in the rail at the right edge of the window, or “Panel: Checks” in the command palette (`Cmd Shift P`). It shows above Git or Sharpen, so you can keep one of them open with it. It follows the Claude Code or Codex session in the focused terminal. In a file or Insights tab, it stays with the last terminal you used in that space.

## Get a report

The agent saves one when it finishes work that is not trivial. To get one at any time, ask in the session, such as “update the checks” or “rate this work”. It uses the [`report-checks` skill](../skills/report-checks/SKILL.md), which each session that you start from Workbench loads.

The panel is empty until then, and it sends nothing to a session. A session has one report, and a new save replaces it. If the session changed files after the oldest proof started, a yellow line says how many and names up to two. A pass stays green, so check the result again if the change can affect it.

## Read it

Click a check to open its proof. The word at its right says which kind it is. Rest the pointer on the word to see what it means:

| Proof          | What you see                                                                                                         | Who says that it passed                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Picture        | What was on the screen. Click it to open it in its app                                                               | You can see it                                                                                       |
| Command        | The command, the end of its output, the exit code and the time, and the folder if it is not the top of this checkout | The exit code in the record of the session                                                           |
| Other checkout | The same, for a command in another checkout, or one whose folder the record does not tell                            | The same, but it can say less about this checkout, so its check mark is gray                         |
| Review         | The verdict and the findings of a reviewer agent                                                                     | The last line of the report of that reviewer                                                         |
| Not proved     | What the agent did and saw                                                                                           | Only the agent, so its check mark is gray and not green                                              |

`↑`, `↓`, `Page Up`, `Page Down`, `Home` and `End` go through the lines, Enter opens one, and Escape goes back to the terminal.

## What the script refuses

A command needs a result in the record of the session, and the newest run counts. The script refuses a command that did not run in this session, that was stopped, or whose exit code can hide a failure, as with `;`, `||` or a pipe without `set -o pipefail;`, also in quotes if the program can give them to a shell, as in `npx -c 'npm test; date'`. It also refuses a `grep`, `rg`, `find`, `diff` or `test` if the record does not tell whether it found something. It also refuses one that passed in one folder of the checkout and failed in another one with the same text. A review needs a clear verdict in the last report of a `reviewer`. A command that failed shows as failed.

For a Workbench reviewer, the proof is the report file of the newest round in the run folder. The agent gives the name of the reviewer and that folder, and saves the checks before it cleans the folder. After a new message to the reviewer, the earlier verdict does not count any more.

The rate cannot be higher than the report allows: 9 if something is missing, 7 if each check is “Not proved” or from another checkout, 6 if a blocker is missing, 4 if a check failed, and 3 with no check. Below that, the rate is the judgment of the agent. A model can be too kind to its own work, so read what is missing before you trust the number.

## Limits

- It works only for Claude Code and Codex sessions on this computer.
- A report has up to 40 checks and 12 missing ones. A picture needs macOS, because its `sips` converts it, and is at most 1,600 px on its longest side.
- The yellow line knows the edits that the record of the session names, and files that changed during a command that names them. A formatter can change files without their names. It compares words, so a name with a space, a comma or `=` can also match a part of another name. If some commands do not fit in the answer, the line says so.
- The output comes from the transcript of the session when you open a check. If the panel cannot find the output, close the check and open it again to retry. For a long output, Claude Code keeps a separate file. If that file is gone, you see only its preview. The transcript has no output of a background command.
- The yellow line counts from the start of the oldest proof: the start of a command or a review, or the time of a picture. A report with notes alone counts from its save. At each save, the script also tells the agent what changed in the checkout since then, and that can be the work of another session.

## Saved data and privacy

Each report is a folder in `<root>/herdr-app/data/checks/`, outside Git. It holds the text, the commands, the reports of the reviewers and the pictures as plain files, with the paths, branch, commit and session ID. It has no output of commands. Only your account can read it, and nothing leaves your computer.

When the app is in `~/.config/herdr-app`, it keeps private display copies in `~/.config/herdr-app/workbench-previews/`. Herdr prepares each picture when its proof opens. If it says “Preview failed”, close the proof and open it again to retry. “Open” still opens the original. The next save or picture load removes copies with no original and those unused for 90 days. You can also move this cache to the Trash with Herdr closed.

A new save replaces the earlier one of the session. Each save also removes reports that are older than 90 days, and the oldest ones over 200 reports or 500 MB. To remove one sooner, move its folder to the Trash. An earlier version kept claims in `<root>/herdr-app/data/session-visuals/`. Nothing uses them now, so you can move that folder to the Trash.

To know the session and what it ran, Checks, [Artifacts](artifacts.md) and [“Changing now”](files.md#see-which-agent-changes-a-file) in the Explorer read the session's own transcript. To read only new lines next time, Herdr keeps a private file for each transcript in `<root>/cache/session-work/`. It holds the words of each command, file paths, folders, names of agents, times and exit codes, but no prompts, no output and no pictures. When it makes a new one, Herdr removes those whose transcript is gone or had nothing new for 14 days, and the oldest ones above 64 MB. You can delete the folder while Herdr is closed.
