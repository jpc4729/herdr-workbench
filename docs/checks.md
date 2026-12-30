# Checks

Checks sums up a session in one list. From top to bottom, it shows the results of tests and reviews, what the agent [claims](#claims) and its evidence, the changed files, each [step](#activity) of the session, and what a click can start. Gaps come first.

Choose Checks in the rail at the right edge of the window, or “Checks” in the command palette (`Cmd Shift P`). It shows above Files, Changes or Sharpen, so you can keep one of them open with it.

The panel follows the Claude Code or Codex session in the focused terminal. In a file or Insights tab, it stays with the last terminal you used in that space. The header names the session and counts the files and lines that it changed.

## Read the rows

The Tests row looks for a test runner, or a task named test or check, that ran in this checkout. Review shows the last completed review that the session started, including a Workbench review. When reviews overlap, the row shows each result and puts problems first. The panel shows a short part of the findings and the reason for the verdict. Read the session for the full report.

| The row says                                      | Meaning                                                                                                             |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Ready at, Passed at                               | The reviewer said the work was ready, or the test passed. The check started after the last change.                  |
| Not ready at                                      | The reviewer found a problem or could not confirm a required result.                                                |
| Review in progress                                | A reviewer has not finished yet.                                                                                    |
| No verdict at                                     | The reviewer finished, but the panel could not read a final verdict.                                                |
| Not reviewed or not run since the last edit       | Something changed after the check started. A change during a review also makes it old.                              |
| Not reviewed yet, Not run yet                     | The session has changes, and no such check has finished.                                                            |
| Failed with exit code                             | This test command failed and has not passed since. A pass of another command, or in another folder, does not count. |
| Result hidden                                     | The record cannot tell if the test failed, for example because of a pipe to `tail`.                                 |
| Run, but in an unknown folder                     | The record cannot tell in which folder the test ran, so it does not count.                                          |
| Passed at, but another test is old                | Another command, or the same command in a different folder, last ran before the change.                             |
| Passed at, but a file changed during the command  | The command did more than the test, so the change can be from after the test.                                       |
| Passed at, but a test failed in an unknown folder | A later test, or one that no run here undoes, failed, and the record cannot tell in which folder.                   |
| Some tests are left out                           | The session has too many tests to show, and one of those left out can have failed.                                  |
| No changes to be reviewed, No changes to test     | The session changed nothing in this checkout.                                                                       |
| Unknown                                           | The panel cannot read the session or its checkout. It does not mean that a check is missing.                        |

To get a readable result, run the test with no pipe and no other command after it, or print its exit code on a line of its own, as in `npm test > log 2>&1; echo "exit=$?"`.

## Claims

After its work, the agent can save what it claims, each with a picture, a command or no evidence. The [`ship-check` skill](../skills/ship-check/SKILL.md) says how. The panel shows the last save of this session.

The agent chose the evidence, so the panel never says that a claim is true. Open the evidence to judge it. Times and exit codes of commands come from the session record.

| The claim says                                   | Meaning                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Screenshot or Exit code 0, after the last edit   | The evidence is from after the last edit. “With no edits in this session” means that nothing could make it old.                 |
| Older than the last edit, From before the change | Something changed after the picture or the run started.                                                                         |
| No evidence                                      | The agent gave none, its picture is missing, the record has no finished run of it, or the command ran outside of this checkout. |
| In an unknown folder                             | The record cannot tell in which folder the command ran.                                                                         |
| But a file changed during the command            | The command did more than the check, so the change can be from after the check.                                                 |
| Failed with exit code                            | The command of this claim failed.                                                                                               |
| Result hidden, Stopped                           | Nobody can tell if the command passed.                                                                                          |
| The last edit is unknown                         | The panel cannot tell if the evidence is old.                                                                                   |

- Click the picture of a claim to open it large. Escape closes it.
- “Show step” goes to the step below that ran the command or looked at the picture.
- “Ask to check” asks the session to check one claim and save the result. It sends the number of the claim, not its text.
- “Save proof” shows when the session has no claims. It asks the session to save them.
- “Other sessions on this branch” is folded. To check a claim there, ask in that session.

## Changed files

Click a file to open it. “Source unknown” means that a file changed while a command ran, or that the record is not complete. “Outside this session” is folded, and so are more than 20 files of an unknown source. Files that the session edited in other checkouts have their own group, and the results above do not cover them.

## Activity

Activity lists the recorded steps under each of your prompts, the newest prompt first and open. It uses no model and no quota. It also works when the panel cannot read Git.

- Steps that ended with no failure and no known file change are grouped. Click a group to open it.
- Click a step to see up to 12 lines of its output. “Open large” shows up to 2,000.
- The row that starts an agent names its model.
- A long session loads its newest steps first. Choose “Show older steps” for the rest.

The list has the order of time. It does not show what caused what.

## Search

Choose the search button, or start to type, to filter the rows, claims, files and steps. It also finds steps under closed prompts. It does not search older steps until you show them, and says so. Escape clears the filter.

## Start checks

- “Review” or “Review again” asks for one fresh reviewer.
- “Run again” on a failed test asks the session to run only that test.
- “Check everything” asks the session to use the `ship-check` skill. It reuses valid results and runs only the missing or old checks that the risks require. A change with clear evidence may need no independent review. If the branch has an open pull request, the prompt gives its number and commit.

A click types a fixed prompt into the session and presses Enter. The session and the agents that it starts use your quota. The prompts tell the session to post nothing on GitHub.

Send or delete your own unsent text in the terminal before you click. Else it can go out with the prompt, as one message. Herdr waits for unsent text only until about a minute after your last key, and Workbench cannot see it. If the wait takes more than 2 seconds, the panel says so, and you can still delete the text. After 30 seconds the panel stops the wait and nothing goes out. If the panel says that the prompt may not have arrived, look at the session before you click again.

The buttons are off while the session works, waits for your answer, stopped on an error or has ended. The panel says why.

## Verify recipe

A verify recipe tells agents how to try a change in a repository. It gives the steps to start the app with test data, what to try and what to avoid. The `verify-app` skill uses the recipe. It comes before a `verify` or `run-*` skill of the repository.

- “Write recipe” asks the session to write the first one, and uses your quota.
- “Edit” opens the text in the panel. Save makes it the recipe for all agents and all worktrees of the repository. To remove a recipe, save it with no text.
- Escape closes the editor and keeps your edits for the next time. “Discard edits” drops them.
- If an agent changed the recipe while you edited it, the panel says so before it replaces anything. Agents change an existing recipe only when you ask for it.

The recipes are plain text in `<root>/herdr-app/data/verify-recipes/`, one file for each repository, never in the repository itself. The file has the path of the repository in its name, so a repository that you move or clone again starts with no recipe. They work only for sessions on this Mac.

## Pull request

The pull request row shows the open pull request of the branch and the state of its CI. It also says if the pull request is on another commit than your checkout. “Open PR” opens the page.

This row needs the GitHub CLI (`gh`), signed in on this Mac. It refreshes at most once a minute, so it can show the old commit for a short time after a push.

## Limits

- If the record leaves out agents, Checks cannot confirm a pass. It still shows a known failure. A file change during a review makes the result old.
- Checks reads the verdict from the last line of the reviewer’s final answer. For Workbench, `herd.py ack` or a normal `herd.py stop` returns the first line and the verdict from the current report. If the session has no readable final verdict, the result stays unknown.
- A failed command of more than 1,000 characters stays failed until a later change makes it old, also if it passes in between.
- Checks compares one checkout. It lists the files that the session edited in others, but gives no results for them.
- It cannot read Antigravity CLI and Grok sessions.
- For a session on another machine, put the remote Workbench `bin/` on that machine’s PATH. Claims work only for sessions on this Mac.
- One save has up to 12 claims. A claim with a picture needs macOS, because its `sips` converts the picture.
- It reads only while the panel and the window show, and at most every two seconds.

## Saved data and privacy

Checks and [Artifacts](artifacts.md) read the session's own transcript. To read only new lines next time, Herdr keeps `work.sqlite3` in `<root>/cache/workbench-search/`, on the machine of the session. Only your account can read it.

It holds the start of each prompt, command and tool call, file paths, times and exit codes as plain text. It saves positions in the transcript to read review reports. It holds no output and no pictures. The panel reads the output of a step from the transcript when you select the step, and does not save it.

A later read removes a session when its transcript is gone, or 14 days after the last write to it. You can delete the file while Herdr is closed. The next read builds it again.

Each save of claims is a folder in `<root>/herdr-app/data/session-visuals/`, outside Git. It holds the claims, their commands and pictures as plain files, with the paths, branch, commit and session ID. Only your account can read it. A picture is at most 1,600 px on its longest side.

A new save replaces the earlier one of the same session, repository and branch. Each save also removes sets that are older than 90 days, and the oldest ones over 200 sets or 500 MB. To remove one sooner, move its folder to the Trash.
