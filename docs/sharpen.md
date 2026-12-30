# Sharpen a prompt

Choose Sharpen in the rail at the right edge of the window, or “Sharpen” in the command palette (`Cmd Shift P`). Write a rough prompt and press Enter. `Shift Enter` adds a line. The result appears in the thread under your text, the newest at the bottom.

Each older prompt is one line: a title of a few words, and when you sent it. Click the line to open or close it. The model writes the title in the same run, so it costs no extra call. A prompt with no title shows its first words.

- “Paste into …” puts the result in a terminal. It never presses Enter, so you can read it before you send it. The result of a session goes only to the terminal that has that session now. Another result goes to the space's last terminal.
- Copy puts the result on the clipboard.
- “Use again” puts the text of an earlier prompt in the empty field, to edit it. Up and Down in the empty field do the same for each prompt of the list.
- “Run again” sharpens the same text with the same model and the same session or repo, as it is now.

You can close the panel during a run. The result waits in the thread. A run ends after 9 minutes, or when you choose Stop. If a run fails, your text stays, and you can try again or use another model.

## Sharpen what you typed

You can also sharpen the text that is already in the input box of Claude Code, Codex, Grok or Antigravity.

1. Type your rough prompt there, and do not press Enter.
2. Hold the Sharpen icon for about a second. Or rest the pointer on it and choose “Sharpen what I typed”. From the keyboard, choose it in the command palette (`Cmd Shift P`).
3. Read the result, which takes the place of your text. Then press Enter yourself.

The card says which tool a click uses and what that tool gets. If you hold the icon or use the command palette, a message says this when the run starts. A hold does not open the panel. If you release the icon or move off it earlier, nothing is sharpened. Sharpen uses your last model, and the scope that you chose in the panel for this terminal: Session, Repo or Global. If Sharpen cannot read that scope, it sends nothing and says why. Without a choice, the model also gets the session if Sharpen can read it, else the repo, else only your text.

A dot on the icon shows a run. To stop it, use the same card, or “Stop sharpening” in the command palette for the run of the last terminal. If you choose “Sharpen what I typed” again during a run, a message says so. Click the message to stop the run. The run is also in the Sharpen list, with the text that you typed, if you want your own words back.

If Sharpen cannot replace your text safely, your text stays, the result waits in Sharpen and a message says why. This happens for example if:

- you changed the text during the run
- the result lost the mark of an image or a paste, such as `[Image #1]`, an `@path`, also one in quotes, a `$skill` or the `/command` at the start
- the result has a `!` or a `/command` at the start that your text did not have.

The tool has 15 seconds to give its text, and Grok 21, because Sharpen first opens its command palette. In Codex, Sharpen presses the key once more after 5 seconds, because Codex can ignore it while it starts. If it is too late, a message says so and your text stays. Try again. After a failure, also if the next try works, your own `Ctrl G` can do nothing for up to 10 seconds.

If the run fails, your text stays too. In Claude Code and Codex, an attached image stays attached. The model that sharpens gets only its mark, not the picture. A long paste can go to that model as its full text.

What it needs, and what it cannot do:

- This works in sessions that you start or resume from Workbench. For an older session, exit it and resume it from Workbench once. A tool that you start by typing its name in a terminal does not have it.
- Sharpen reads and replaces the text through the external editor command of the tool: `Ctrl G`, or in Grok the command palette. For this, Workbench sets `VISUAL` in its sessions, or `EDITOR` for Antigravity, to `<root>/bin/workbench-editor`. If that path has a space or a special character, as the default one on macOS, it sets only the name `workbench-editor`, which is on the PATH of the session. When you open the external editor yourself, that program starts your own editor. It starts `vi` if you have none.
- Grok cannot open its editor for text with a paste or an image.
- Claude Code can add its last response to the text for an editor. Turn off “Show last response in external editor” in `/config` to use this.
- It does not work for a session on another machine, in shell mode (`!`), while the tool waits for your answer or while your own editor has the text open.

## Session, Repo or Global

The three buttons at the top choose what the model gets and which prompts the list shows. The line under your text says what Enter sends and to which tool. Herdr remembers your choice for each terminal until you close it. Each space keeps its own unsent text until Herdr restarts or you change its layout.

| Scope | The model gets | The result is for | The list shows |
| --- | --- | --- | --- |
| **Session** | The transcript of the session in the space's last terminal | The next message of that session | The prompts for that session |
| **Repo** | The instructions and the file names of the repo | A new session in that repo | All prompts from that repo, also those for its sessions |
| **Global** | Only your text | A new session anywhere | All prompts on this Mac, with the name of the repo |

Session is the default when the terminal has a session that Sharpen can read. With no session, or one with no reply yet, the default is Repo. Outside a Git repo, it is Global. All worktrees of a repo share one list.

Repo sends the branch name, the names of the files that Git tracks, and the text of `AGENTS.md`, `CLAUDE.md` and `README.md` in the top folder. It sends no other file, and none that Git does not track or that links to a place outside the repo. Each text is cut at 20,000 characters. A long list of files shows folders with a count.

Session reads Claude Code and Codex on this Mac. For another tool, a session on another machine or one that Sharpen cannot identify, the panel says why and offers Global. Enter then sends nothing until you choose it.

Sharpen only reads the transcript. It never resumes or forks the session, and only “Paste into …” and “Sharpen what I typed” put text in its input box. Enter checks the session again: if the terminal has another one now, for example after `/clear`, it sends nothing and shows what the terminal has. Two sessions can have the same name, so the line also gives the last prompt of the session.

A long transcript is cut to about 200,000 characters. The model then gets the newest turns, and before them only your own older prompts. It does not get thinking, the steps inside subagents or what you went back from. Tool output and pasted text are clipped, and edits show only the path.

Claude Code does not save a rewind until you send the next prompt. If you go back and then write that prompt in Sharpen, the model still gets the turns that you left. The line under your text then shows the prompt that you went back from. Say in your text what to ignore, or use Global.

## Choose a model

Click the model name under the text field. The list shows the models that Claude Code, Codex, Grok and Antigravity give on this Mac. A tool that is not installed or does not answer is not in the list. Herdr remembers your last model and effort.

## What a run does

Each run is one headless call of the tool, in an empty folder, with the first ready Workbench account for that tool. Workbench uses the default account first when available. It uses the quota of that account. It ignores API keys, a Claude token and another Claude provider in your environment.

The rules come from the installed [`sharpen-prompt` skill](../skills/sharpen-prompt/SKILL.md) at each run, so a change to the skill also changes Sharpen. Your prompt and the rules go to the selected provider. In Session, the transcript goes there too, also when the session itself runs with another provider. Sharpen masks common shapes of keys and passwords in the transcript and in what Repo sends, but not in your own text, and it cannot find every secret. Check the text and the name of the session before you send them.

- Claude Code runs with no tools.
- Codex runs read-only with its shell tool off. It also reads the managed account’s `.codex/AGENTS.md` if present.
- Grok and Antigravity cannot turn off all their tools. The rules tell them to use none.
- Grok and Antigravity save each session. Sharpen deletes the session of its own run by its exact ID. If it does not know the ID, it deletes nothing.

## History and privacy

Herdr keeps your last 200 prompts and results as plain text in `<root>/state/workbench/sharpen/`. Only your account can read the folder. Wait for the prompt to save before closing the panel. If the save fails, copy the text before you close it.

A prompt from Session or Repo also keeps the name and the folder of its repo. For a run with a session, the history keeps only the account, the ID and the name of the session. It never keeps the transcript or the text of an error that could repeat it, but a result can repeat facts from it.

If “Sharpen what I typed” cannot read or replace the text of a tool, `failures.json` in the same folder keeps the time, the tool, how long it took, the load of the computer and the reason. It never has your text. It keeps the last 50, and Clear does not delete it.

Clear deletes only the finished prompts of the shown list that the confirmation counts. In Repo, that includes the prompts for the sessions of that repo. Large histories load in parts. Older prompts can appear after you clear the latest ones.
