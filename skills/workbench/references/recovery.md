# A refused first start

If nothing started and you need to clean your own new run, create an empty `logs/run.md` in that run if it is missing, then use `herd.py clean --run <folder>`. A real or uncertain launch already creates this marker.
If the error is about an account, tell the user the reason and wait for their answer. Never use another account or a native worker in its place. Such a start does not count as failed.

# In doubt

Do not retry. Read the screen with `hc read <terminal> --lines 40`, then run `herd.py status --run <folder>`. `stalled`, `waiting_idle`, `user_turns` and `work_changed` are only hints.
After `effects: unknown`, the request can have arrived. Send the file again with `--text-file` only if the turn ended without a report and the screen does not show the line `Message <n>: <message file>. Report: <report file>.`
Give a task to a new owner only after its worker finished or you stopped it.

# A worker is silent, fails or exits

Never stop a worker only because it is silent. Tell the user what the screen shows.
If its report exists, check that report and do not restart. Else read the screen and the diff of its files. After an error, send it the fix or a retry. If it exited in mid-work, resume it once with `herd.py resume --run <folder> <name> '<text>'`.
Try again only after the cause changed, because the same start fails the same way. Never restart work that the user cancelled.
If the resume fails, stop the worker and start once more. First add `Earlier attempt` to the brief, with the old report path, the decisions and what failed. After that, tell the user.
If a worker shows the exact error `404 NOT_FOUND`, send `continue` once.
At a usage limit, tell the user the reset time. Keep the worker, send it nothing, and go on only when the user says so.
If Workbench is unavailable, give tasks that have not started to native workers and say so. If the user asked for Workbench only or for one tool, report the blocker instead.

# The user takes over

Only on request, `herd.py start --handoff` gives the user a worker that they drive, and `herd.py keep --run <folder> <name>` one that already runs. Neither takes a slot, and a live one blocks `herd.py clean`.
To stop a turn that does the wrong work, use `herd.py send --run <folder> <name> --interrupt '<text>'`.

# After a restart

Run `herd.py runs`. Clean an idle folder only if it is from this session or the user says so.
Never run `hc server restart` or `hc server stop` unless the user asks. Both reach every worker.

# Prompt history

Claude Code and Codex save the text that hc types as user prompts. Only with the user's explicit approval, run `herd.py clean-history` to replace the Workbench prompts that it recognizes with spaces in `history.jsonl`. Ordinary messages and prompts with extra words stay. An exact copy of a notice can go too. Workbench leaves these files alone during runs.
This covers the Claude and Codex accounts of a marked Workbench install. A linked account has its history in the user's own folder, such as `~/.claude/history.jsonl`, so name each such file when you ask for approval. It skips missing or invalid connection markers, pending sign-ins, removed accounts, histories that are links and backup profiles. Other folders, transcripts and the histories of Grok and agy stay as they are.
An open session keeps its own copy. In Codex, a blank line can cost one more press of Up.
