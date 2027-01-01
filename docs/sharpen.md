# Sharpen a prompt

Choose Sharpen in the rail at the right edge of the window, or “Panel: Sharpen” in the command palette (`Cmd Shift P`). Write a rough prompt in the field at the top and press Enter, or click the arrow in the field. `Shift Enter` adds a line. The result appears in the list below.

Each prompt in the list is a thread of its own, on one line: a title of a few words, its repo and when you last used it. The last one that you used is at the top. Click the line to open or close it. More than one can be open.

To change a result, write what to change in the field under it, such as “shorter”, and press Enter. The model gets the texts and results of that thread and nothing of the others, so you can go on with an old prompt at any time. The field at the top always starts a new thread.

- Select your texts and the results with the mouse to copy a part.
- Copy puts the full result on the clipboard.
- “Paste into …” puts the result in a terminal. It never presses Enter, so you can read it before you send it. The result of a session goes only to the terminal that has that session now. Another result goes to the space's last terminal.
- “Search sharpened prompts” finds the words in titles, in your texts, in the results and in the names of repos and sessions. Escape clears it.
- Up and Down in the empty field at the top bring back earlier prompts, to edit one and start a new thread. Nothing is sent before you press Enter.
- The trash icon under an open thread deletes that thread at once. Undo brings it back until you delete another one or open the panel again.

The model writes the title in the same run, so it costs no extra call. A prompt with no title shows its first words.

A run shows its model and its time. You can close the panel during a run. The result waits in the list. A run ends after 9 minutes, or when you choose Stop. If a run fails, your text stays, and you can try again or use another model.

## Sharpen what you typed

You can also sharpen the text that is already in the input box of Claude Code, Codex, Grok or Antigravity.

1. Type your rough prompt there, and do not press Enter.
2. Hold the Sharpen icon for about a second. Or rest the pointer on it and choose “Sharpen what I typed”. From the keyboard, choose “Sharpen: What I typed” in the command palette (`Cmd Shift P`).
3. Read the result, which takes the place of your text. Then press Enter yourself.

The card says which tool a click uses and what that tool gets. If you hold the icon or use the command palette, a message says this when the run starts. A hold does not open the panel. If you release the icon or move off it earlier, nothing is sharpened. Sharpen uses your last model, and [reads](#what-the-model-reads) the session of this terminal if it can, else its repo.

A dot on the icon shows a run. To stop it, use the same card, or “Sharpen: Stop” in the command palette for the run of the last terminal. If you start it again during a run, a message says so. Click the message to stop the run. The run is also a thread in Sharpen, with the text that you typed, if you want your own words back or want to go on from there.

If Sharpen cannot replace your text safely, your text stays, the result waits in Sharpen and a message says why. This happens for example if:

- you changed the text during the run
- the result lost the mark of an image or a paste, such as `[Image #1]`, an `@path`, also one in quotes, a `$skill` or the `/command` at the start
- the result has a `!` or a `/command` at the start that your text did not have.

The tool has 15 seconds to give its text, and Grok 21, because Sharpen first opens its command palette. In Codex, Sharpen presses the key once more after 5 seconds, because Codex can ignore it while it starts. If it is too late, a message says so and your text stays. Try again. After a failure, also if the next try works, your own `Ctrl G` can do nothing for up to 10 seconds.

If the run fails, your text stays too. In Claude Code and Codex, an attached image stays attached. The model that sharpens gets only its mark, not the picture. A long paste can go to that model as its full text.

What it needs, and what it cannot do:

- This works in sessions that you start or resume from Workbench. For an older session, exit it and resume it from Workbench once. A tool that you start by typing its name in a terminal does not have it.
- Sharpen reads and replaces the text through the external editor command of the tool: `Ctrl G`, or in Grok the command palette. For this, Workbench sets `VISUAL` in its sessions, or `EDITOR` for Antigravity, to `~/.config/herdr-app/mods/workbench-sharpen/scripts/workbench-editor`. If that path has a space or a special character, as the default one on macOS, it sets only the name `workbench-editor`, which is on the PATH of the session. When you open the external editor yourself, that program starts your own editor. It starts `vi` if you have none.
- Grok cannot open its editor for text with a paste or an image.
- Claude Code can add its last response to the text for an editor. Turn off “Show last response in external editor” in `/config` to use this.
- It does not work for a session on another machine, in shell mode (`!`), while the tool waits for your answer or while your own editor has the text open.

## What the model reads

Sharpen chooses this by itself, and the label under the field shows it before you press Enter. Rest the pointer on the label to see all that Enter sends and to which tool.

| The label shows | The model gets | The result is for |
| --- | --- | --- |
| The name of a session, with `×` | The transcript of the session in the space's last terminal | The next message of that session |
| The name of a repo | The instructions and the file names of the repo | A new session in that repo |
| “Only your text” | Only your text | A new session anywhere |

It is the session if Sharpen can read it, else the repo, and outside a Git repo only your text. To leave out the session, click its `×`. This holds for one prompt. “Use the session” takes it back. A thread goes on with the session or the repo that it had, also when another terminal is in front. Its own `×` leaves out the session from then on. If the folder of its repo is gone, such as a removed worktree, the run uses only the thread, and a note under the result says so. Each space keeps its own unsent text in the field at the top until Herdr restarts or you change its layout.

For a repo, Sharpen sends the branch name, the names of the files that Git tracks, and the text of `AGENTS.md`, `CLAUDE.md` and `README.md` in the top folder. It sends no other file, and none that Git does not track or that links to a place outside the repo. Each text is cut at 20,000 characters. A long list of files shows folders with a count.

Sharpen reads the sessions of Claude Code and Codex on this Mac. For another tool, a session on another machine or one that Sharpen cannot identify, a line under the label says why it does not read the session.

Sharpen only reads the transcript. It never resumes or forks the session, and only “Paste into …” and “Sharpen what I typed” put text in its input box. For a new prompt, Enter checks the session again: if the terminal has another one now, for example after `/clear`, it sends nothing and shows what the terminal has. Two sessions can have the same name, so the label also gives the last prompt of the session when you rest the pointer on it.

A long transcript is cut to about 200,000 characters. The model then gets the newest turns, and before them only your own older prompts. It does not get thinking, the steps inside subagents or what you went back from. Tool output and pasted text are clipped, and edits show only the path. Of a long thread in Sharpen, the model gets the newest turns, about 100,000 characters.

Claude Code does not save a rewind until you send the next prompt. If you go back and then write that prompt in Sharpen, the model still gets the turns that you left. Say in your text what to ignore, or leave out the session.

## Choose a model

Click the model name under the field at the top. All fields use this model. The menu shows the models that Claude Code, Codex, Grok and Antigravity give on this Mac, with your recent ones first. Write a part of a name to find one, and choose its effort at the end of the menu. A tool that is not installed or does not answer is not in the list. Herdr remembers your last model and effort.

## What a run does

Each run is one headless call of the tool, in an empty folder, with the first ready Workbench account for that tool. Workbench uses the default account first when available. It uses the quota of that account. It ignores API keys, a Claude token and another Claude provider in your environment.

The rules come from the installed [`sharpen-prompt` skill](../skills/sharpen-prompt/SKILL.md) at each run, so a change to the skill also changes Sharpen. Your prompt and the rules go to the selected provider. The transcript goes there too if Sharpen reads the session, also when the session itself runs with another provider. Sharpen masks common shapes of keys and passwords in the transcript and in what it sends of a repo, but not in your own text, and it cannot find every secret. Check the text and the name of the session before you send them.

- Claude Code runs with no tools.
- Codex runs read-only with its shell tool off. It also reads the managed account’s `.codex/AGENTS.md` if present.
- Grok and Antigravity cannot turn off all their tools. The rules tell them to use none.
- Grok and Antigravity save each session. Sharpen deletes the session of its own run by its exact ID. If it does not know the ID, it deletes nothing.

## History and privacy

Herdr keeps about your last 200 prompts and results as plain text in `<root>/state/workbench/sharpen/`. Only your account can read the folder. When it has more, the threads that you did not use for the longest time go, each one as a whole. Wait for the prompt to save before closing the panel. If the save fails, copy the text before you close it.

A prompt also keeps the name and the folder of its repo. For a run with a session, the history keeps only the account, the ID and the name of the session. It never keeps the transcript or the text of an error that could repeat it, but a result can repeat facts from it.

If “Sharpen what I typed” cannot read or replace the text of a tool, `failures.json` in the same folder keeps the time, the tool, how long it took, the load of the computer and the reason. It never has your text. It keeps the last 50, and the trash icon does not touch it.

The trash icon removes a thread with all of its texts and results from this Mac. After Undo is gone, you cannot get it back.
