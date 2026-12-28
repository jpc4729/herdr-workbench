# Sharpen a prompt

Choose Sharpen in the rail at the right edge of the window, or “Sharpen” in the command palette (`Cmd Shift P`). Write a rough prompt and press Enter. `Shift Enter` adds a line. The result appears in the thread under your text, the newest at the bottom.

Each older prompt is one line: a title of a few words, and when you sent it. Click the line to open or close it. The model writes the title in the same run, so it costs no extra call. A prompt with no title shows its first words.

- “Paste into …” puts the result in a terminal. It never presses Enter, so you can read it before you send it. The result of a session goes only to the terminal that has that session now. Another result goes to the space's last terminal.
- Copy puts the result on the clipboard.
- “Run again” sharpens the same text with the same model and the same session or repo, as it is now.

You can close the panel during a run. The result waits in the thread. A run ends after 9 minutes, or when you choose Stop. If a run fails, your text stays, and you can try again or use another model.

## Session, Repo or Global

The three buttons at the top choose what the model gets and which prompts the list shows. The line under your text says what Enter sends and to which provider. Herdr remembers your choice for each terminal until you close it. Each space keeps its own unsent text until Herdr restarts or you change its layout.

| Scope | The model gets | The result is for | The list shows |
| --- | --- | --- | --- |
| **Session** | The transcript of the session in the space's last terminal | The next message of that session | The prompts for that session |
| **Repo** | The instructions and the file names of the repo | A new session in that repo | All prompts from that repo, also those for its sessions |
| **Global** | Only your text | A new session anywhere | All prompts on this Mac, with the name of the repo |

Session is the default when the terminal has a session that Sharpen can read. With no session, or one with no reply yet, the default is Repo. Outside a Git repo, it is Global. All worktrees of a repo share one list.

Repo sends the branch name, the names of the files that Git tracks, and the text of `AGENTS.md`, `CLAUDE.md` and `README.md` in the top folder. It sends no other file, and none that Git does not track or that links to a place outside the repo. Each text is cut at 20,000 characters. A long list of files shows folders with a count.

Session reads Claude Code and Codex on this Mac. For another tool, a session on another machine or one that Sharpen cannot identify, the panel says why and offers Global. Enter then sends nothing until you choose it.

Sharpen only reads the transcript. It never resumes the session, forks it or types into it. Enter checks the session again: if the terminal has another one now, for example after `/clear`, it sends nothing and shows what the terminal has. Two sessions can have the same name, so the line also gives the last prompt of the session.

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

Clear deletes only the finished prompts of the shown list that the confirmation counts. In Repo, that includes the prompts for the sessions of that repo. Large histories load in parts. Older prompts can appear after you clear the latest ones.
