# Visuals

Visuals shows the session’s pictures, pages and diagrams, its steps, and the evidence for what it claims.

Choose Visuals in the rail at the right edge of the window, or “Visuals” in the command palette (`Cmd Shift P`). It opens on Pictures if there are any, else on Map. Like [Checks](checks.md), it follows the session in the last terminal you used.

- “Session” shows the last save of this session, and the last pages that you made here. Each branch has its own pages.
- “PR” shows what all sessions saved for this repository and branch. It also works before you open a pull request.

## Get visuals

The agent saves pictures, pages, diagrams and claims with the [`demo` skill](../skills/demo/SKILL.md). Use it on request or when a picture helps prove the result. For comparisons, capture the original before editing. Each session that you start from Workbench loads it.

If there are none, choose “Make visuals”. It types a fixed prompt into the session and presses Enter, so it uses your quota. The button is off [when the session cannot take a prompt](checks.md#start-checks).

## Pages

A page explains the work with short text blocks: numbers, a list, steps, links between parts, a comparison, a table, bars or groups. All pages have the same compact format. Workbench draws it for each width, so it fits its pane, with the light or the dark theme. “Browser” opens its HTML file, which has no scripts and loads nothing.

Under “Make a page”, choose one:

- “Summary” shows the result, the checks and the open points.
- “User flow” shows the steps that the session made or changed, and what happens if one fails.
- “How it works” shows the parts that the session changed and how they work together.

The page opens in its own pane beside the terminal. “Open” in the panel, or a click on the page there, brings it back. Each tab has one such pane, and the next page comes in the same one. It follows the last terminal that you used in its tab, and shows the same page after a restart.

- Change the width of the pane, or zoom it to the whole tab. The page takes a layout for that width.
- `↑`, `↓`, `Page Up` and `Page Down` scroll the page. `←` and `→` go to another page.
- While the pane is open, the panel shows only the top of the page, and you ask about it in the pane.

This can take some minutes, and it goes on when you close the pane or the panel. “Make visuals” can save pages too. A page that you make here replaces only the earlier one with the same name, and a save of the agent does not remove it.

## Ask about a visual

Write in the field below the visual, in the panel, the pane of a page or the large view, and press Enter. Escape leaves the field. The answer stays with that visual, and a next question can refer to it. Ask one question at a time.

Questions, answers and the pages that you make here never enter the session. Each one is a new run of the same tool with the same account. It gets the transcript as text, and it cannot use tools, change files or resume the session. The tool saves no session for it. Claude Code uses Sonnet, and Codex its default model.

- The model can be wrong, and it cannot read your code. For work or a check, ask in the session.
- For a screenshot, it knows only the caption and the session. It does not see the picture.
- To ask about a visual of another session in “PR”, the transcript of that session must be on this Mac.

## Pictures

Use the arrow buttons or `←` and `→` to move between the visuals. Click a picture or a diagram, or press Enter, to open it large. There, `↑` and `↓` switch between before and after, and Escape closes the view. A page opens in [its own pane](#pages).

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

- One save has up to 6 visuals and 12 claims.
- Pages and pictures need macOS: its WebKit draws the pages, and its `sips` converts the pictures. Diagrams and claims work without it.
- A page is short: one that is too long for a small pane is not saved.
- For a session on another machine, only Map works.
- Map shows only this session, also when you choose “PR”.
- Visuals cannot read Antigravity CLI and Grok sessions.

## Saved data and privacy

Each save is a folder in `<root>/herdr-app/data/session-visuals/`, outside Git. It holds the pictures, pages, captions, claims and commands as plain files, with the paths, branch, commit and session ID. Only your account can read it. A picture is at most 1,600 px on its longest side.

A new save replaces the earlier one of the same session, repository and branch. Each save also removes sets that are older than 90 days, and the oldest ones over 200 sets or 500 MB. To remove one sooner, move its folder to the Trash.

A page or a question from the panel uses your quota. The transcript, without most [secrets that Sharpen can recognize](sharpen.md#what-a-run-does), goes to the provider that has the session already. Your questions, the answers and the state of each run are in `<root>/state/workbench/visuals/`. Only your account can read them. It keeps the last 200.

Map keeps [its own private database](checks.md#saved-data-and-privacy) of prompts and commands. It reads the output of a step from the transcript when you select the step, and does not save it.
