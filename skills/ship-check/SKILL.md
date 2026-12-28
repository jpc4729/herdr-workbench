---
name: ship-check
description: "Check a change against the request, with a fresh review by risk. Use before you report or commit it, or when asked to review or verify a change. Not for a design review. It never commits, pushes or opens a PR. Main session only."
---

For a review or verification alone, follow Review, run read-only checks as needed, report and stop. Do not edit or install.
Checks, runtime proof and review can run at the same time when they cannot interfere.
Reuse a result, also a worker's, when it covers the same code, inputs and environment. Rerun what a change invalidated or the evidence cannot settle.

# Checks

Read the combined task diff against each requested outcome and the important existing behavior. Remove unnecessary changes and update affected docs.
Run the checks that the repo requires, once, on the combined work. Run each one without a pipe or another command after it, because that can hide a failure.
Agent instructions are behavior. For plain documentation, check the rendered text, links and examples.
Cover fixes and new behavior with regression tests where useful. For a bug, show the same reproduction failing before the fix and passing after it.
If behavior changed, use the changed path in the real program. One run is enough for low risk.
Use the `verify-app` skill if other code depends on the change, tests do not cover it or a failure is costly. If it is costly, ask a fresh `reviewer` for that proof.
`FAIL` or `BLOCKED` leaves the task open. Report unrelated failures separately.

# Review

Respect `no review`. Otherwise choose by risk. A request can raise the depth, but not lower it.
None: clear low-risk work with decisive evidence.
One fresh `reviewer`: interacting behavior, substantial refactors, uncertain coverage, or a review request such as `verify this`.
One with `depth: deep`: stored data, schemas, money, login, permissions, concurrency, shared APIs, other costly failures, or the request `deep review`.
Two in parallel with separate assignments: distinct exceptional risks or `two models`. For `two models`, use different permitted models or efforts, else report the limit.
Give the original request, changed paths, revision or working tree, constraints, evidence and any specific risk. Omit your verdict.
Judge each finding on the evidence.

# Repairs

Fix confirmed problems in scope, and recheck the affected behavior with the same reviewer.
Stop when only `P2` findings remain, when repairs make no progress, or after three rounds with the first review included (five for security, permissions or data loss). Say what is still open.

# Delivery

Complete required builds and installs and check the delivered result.
Leave the task open if a required outcome lacks proof, or a `P1` or another consequential defect remains.
Use the `demo` skill only on request or when a visual helps prove the result.
