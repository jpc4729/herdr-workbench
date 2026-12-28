# Sharpen a prompt

Choose Sharpen in the rail at the right edge of the window, or “Sharpen” in the command palette (`Cmd Shift P`). Write a rough prompt and press Enter. `Shift Enter` adds a line. The result appears in the thread under your text, the newest at the bottom.

- “Paste into …” puts the result in the space's last terminal. It never presses Enter, so you can read it before you send it.
- Copy puts the result on the clipboard.
- “Run again” sharpens the same text with the same model.

You can close the panel during a run. The result waits in the thread. A run ends after 9 minutes, or when you choose Stop. If a run fails, your text stays, and you can try again or use another model.

## Choose a model

Click the model name under the text field. The list shows the models that Claude Code, Codex, Grok and Antigravity give on this Mac. A tool that is not installed or does not answer is not in the list. Herdr remembers your last model and effort.

## What a run does

Each run is one headless call of the tool, in an empty folder, with the first ready Workbench account for that tool. Workbench uses the default account first when available. It uses the quota of that account. It ignores API keys, a Claude token and another Claude provider in your environment.

The rules come from the installed [`sharpen-prompt` skill](../skills/my-skills/sharpen-prompt/SKILL.md) at each run, so a change to the skill also changes Sharpen. Your prompt and the rules go to the selected provider. Check the text before you send it.

- Claude Code runs with no tools.
- Codex runs read-only with its shell tool off. It also reads the managed account’s `.codex/AGENTS.md` if present.
- Grok and Antigravity cannot turn off all their tools. The rules tell them to use none.
- Grok and Antigravity save each session. Sharpen deletes the session of its own run by its exact ID. If it does not know the ID, it deletes nothing.

## History and privacy

Herdr keeps your last 200 prompts and results as plain text in `<root>/state/workbench/sharpen/`. Only your account can read the folder. Wait for the prompt to save before closing the panel. If the save fails, copy the text before you close it.

“Clear history” deletes only the finished prompts included in the confirmation. Large histories load in parts. Older prompts can appear after you clear the latest ones.
