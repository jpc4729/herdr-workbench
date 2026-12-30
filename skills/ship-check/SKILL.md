---
name: ship-check
description: "Check a change against the request, with a review by risk. Use before you report or commit it, or when asked to review or verify it. Not for an obvious low-risk edit or a design review. Main session only."
---

For a review or verification alone, follow Review, run read-only checks as needed, report and stop. Do not edit or install.
This skill never commits, pushes or opens a pull request.
Checks, runtime proof and review can run at the same time when they cannot interfere.
Reuse a result, also a worker's, when it covers the same code, inputs and environment. Rerun what a change invalidated or the evidence cannot settle.

# Checks

Read the combined task diff against each requested outcome and the important existing behavior. Remove unnecessary changes, leftovers and code that repeats what the repo already has. Update affected docs.
Run the checks that the repo requires, once, on the combined work. Run each one without a pipe or another command after it, because that can hide a failure.
Agent instructions are behavior. For plain documentation, check the rendered text, links and examples.
Cover fixes and new behavior with regression tests where useful. For a bug, show the same reproduction failing before the fix and passing after it.
If behavior changed, use the changed path in the real program. One run is enough for low risk.
Use the `verify-app` skill if other code depends on the change, tests do not cover it or a failure is costly. If it is costly, ask the deep `reviewer` for that proof instead. With `no review`, do it yourself.
`FAIL` or `BLOCKED` leaves the task open. Report unrelated failures separately.

# Review

Respect `no review`. Otherwise choose by risk. A request can raise the depth, but not lower it.
None: clear low-risk work with decisive evidence.
One fresh `reviewer`: a doubt that the evidence leaves, such as interacting behavior or a large refactor that tests do not cover, or a review request such as `verify this`.
One with `depth: deep`: stored data or its schema, money, login, permissions, concurrency, an API that code outside this repo or an already released client calls, other costly failures, or the request `deep review`. In large work, only for the risky parts.
Two in parallel with separate assignments: distinct exceptional risks or `two models`. For `two models`, use different permitted models or efforts, else report the limit.
Give the original request, changed paths, revision or working tree, constraints, evidence and any specific risk. Omit your verdict.
Judge each finding on the evidence.

# Repairs

Fix confirmed problems in scope, and recheck the affected behavior with the same reviewer.
Stop when only `P2` findings remain, when repairs make no progress, or after three rounds with the first review included (five for security, permissions or data loss). Say what is still open.

# Delivery

Complete required builds and installs and check the delivered result.
Leave the task open if a required outcome lacks proof, or a `P1` or another consequential defect remains.

# Proof

When proof is asked for, or a picture proves more than text, save what you claim, each claim with the picture or the command that shows it. The user sees the claims in the Checks panel.
`python3 -I <this skill's folder>/scripts/claims.py --help` gives the file and the two commands. Give the full path of the folder that has this file, and run it in the checkout that you changed.
Save after the last edit. Never include secrets or personal data, and look at each picture before you save it. If a claim comes back with no evidence or a hidden result, run its command as `--help` says and save again. If the script says that it saved nothing, give the evidence in your answer.
For a longer document with pictures, diagrams or video, use the `artifact` skill.
