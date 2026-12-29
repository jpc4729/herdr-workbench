# Visuals

Visuals shows the session’s pictures and diagrams, its steps, and the evidence for what it claims.

Choose Visuals in the rail at the right edge of the window, or “Visuals” in the command palette (`Cmd Shift P`). It opens on Pictures if there are any, else on Map. Like [Checks](checks.md), it follows the session in the last terminal you used.

- “Session” shows the last save of this session.
- “PR” shows what all sessions saved for this repository and branch. It also works before you open a pull request.

## Get visuals

The agent saves pictures, diagrams and claims with the [`demo` skill](../skills/demo/SKILL.md). Use it on request or when a picture helps prove the result. For comparisons, capture the original before editing. Make the installed skill available to your agent. Keep the script in `<root>/skills/demo/scripts/` so that it can locate the session reader and the private app home.

If there are none, choose “Make visuals”. It types a fixed prompt into the session and presses Enter, so it uses your quota. The button is off [when the session cannot take a prompt](checks.md#start-checks).

## Pictures

Use the arrow buttons or `←` and `→` to move between the visuals. Click the picture or press Enter to open it large. There, `↑` and `↓` switch between before and after, and Escape closes the view.

In a diagram, each box says New, Changed or Not changed. The text below a visual says if it is older than the last edit.

Below the thumbnails are the files of the visual, and the changed files that no visual shows.

## Map

Map lists the recorded steps under each of your prompts, the newest prompt first. It uses no model and no quota. Choose the search button, or start to type, to filter the steps. Click a changed file to open it. The filter does not search older steps until you show them.

- Steps that ended with no failure and no known file change are grouped. Click a group to open it.
- Click a step to see its output. The panel shows up to 12 lines, and “Open large” up to 2,000.
- The large view has a lane for you, the main session, each agent and each file. Its order is the order of time. It does not show what caused what.
- “Source unknown” marks a file that changed with no edit in the record, for example by a command.
- “Show step” in Pictures and Proof opens the step that belongs to a picture or a command.
- A long session loads its newest steps first. Choose “Show older steps” for the rest.

## Proof

Proof lists what the agent claims, each with a picture, a command or no evidence. The agent chose the evidence, so the panel never says that a claim is true. Times and exit codes of commands come from the session record.

| The claim says                                   | Meaning                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Screenshot or Exit code 0, after the last edit   | The evidence is from after the last edit.                                                                                       |
| Older than the last edit, From before the change | Something changed after the picture or the run started.                                                                         |
| No evidence                                      | The agent gave none, its picture is missing, the record has no finished run of it, or the command ran outside of this checkout. |
| In an unknown folder                             | The record cannot tell in which folder the command ran.                                                                         |
| But a file changed during the command            | The command did more than the check, so the change can be from after the check.                                                 |
| Failed with exit code                            | The command of this claim failed.                                                                                               |
| Result hidden, Stopped                           | Nobody can tell if the command passed.                                                                                          |
| The last edit is unknown                         | The panel cannot tell if the evidence is old.                                                                                   |

“Ask to check” asks the session to check one claim and save the result. It sends the number of the claim, not its text, and uses your quota. For a claim of another session, ask in that session.

## Limits

- One save has up to 6 pictures and diagrams and 12 claims.
- For a session on another machine, only Map works.
- Map shows only this session, also when you choose “PR”.
- Visuals cannot read Antigravity CLI and Grok sessions.

## Saved data and privacy

Each save is a folder in `<root>/herdr-app/data/session-visuals/`, outside Git. It holds the pictures, captions, claims and commands as plain files, with the paths, branch, commit and session ID. Only your account can read it. A picture is at most 1,600 px on its longest side.

A new save replaces the earlier one of the same session, repository and branch. Each save also removes sets that are older than 90 days, and the oldest ones over 200 sets or 500 MB. To remove one sooner, move its folder to the Trash.

Map keeps [its own private database](checks.md#saved-data-and-privacy) of prompts and commands. It reads the output of a step from the transcript when you select the step, and does not save it.
