---
name: plan-work
description: "Plan large work in a file that survives a compaction or a new session, and build it part by part. Use for work that can outlast this context or needs several owners, and to show, save or resume a plan. Not for work that fits in one go. Main session only."
argument-hint: "[request | plan name | plan only]"
---

The plan file is the memory of the work. A session that sees nothing else must be able to go on from it.
`plan.py` is `python3 -I <this skill's folder>/scripts/plan.py`. Give the full path of the folder that has this file. All accounts share the plans. `--help` gives the commands and the body of a plan. Follow the `Next:` line of each result.
Work that is too large for one plan is an epic: several results that the user can try one by one, or more than about eight parts. For it, read `references/epic.md` first.

# Plan

1. Read enough code to name the files, the risks and how to try the real program. If the work depends on an outside service, check in its own docs the facts that can end the plan, such as country, price and limits.
2. Cut the work into parts. Each gives one result, names its files, has one check that can fail, and is small enough for one owner in one go. Join parts that must change the same file, or chain them with `After`.
3. Put first the thinnest path that works end to end (in an empty project, after the setup), then the part most likely to prove the plan wrong.
4. Save the plan with `plan.py new`, with the user's exact words as the request.
5. Show the parts in a few lines, and ask in one message what is under `Questions`, with your pick. Put `user` in the `After` of each part that needs an answer, a key or an approval. Move each answer to `Rules` or `Approvals`.
6. If the user asked only for a plan, put `user` also in each part with `After: none`, write under `Questions` that they wait for the user's go, give the path and stop. Else start what no answer can change.

# Build

Do the next part yourself. Only if `Next:` gives parts that can run at the same time, and each is long enough to save time, start a `worker` for each, at most three. Its brief is one line: the full command `plan.py brief <plan> <part>`, with "run this and do that part".
Read the diff and run the part's check yourself, because a report tells what the worker meant to do. After parallel parts, also build or type check all of them together.
Send a failure back to the same worker. After two failed tries, change the approach. After a third, note what you learned, tell the user and do the parts that do not need it.
Close a part with `plan.py done` only when its check passes. Commit it only if the user approved that.
Keep with `plan.py note`, at once, each decision, failed approach or surprise, and which parts have a worker. Do not note progress.
Change the open parts when the evidence changes. Never rewrite a finished one: add a part.

# End

When all parts are done, use the `ship-check` skill against `Done when`. Then run `plan.py close`.
If only the user can prove a line, note what is left, give them the exact steps and leave the plan open.

# Resume

If the user only wants to see the plan, run `plan.py show` and stop.
After a compaction or in a new session, run it, compare the plan with the working tree and run the check of the last finished part. Then go on with `Next:`.
The code wins over the plan, and the plan wins over your summary.
An approval in the plan covers only what the user's words name, and in a new session only local commits. Ask again for the rest.
