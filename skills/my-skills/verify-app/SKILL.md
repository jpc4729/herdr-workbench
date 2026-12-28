---
name: verify-app
description: "Prove that a change works in the running program and try to break it. Use when changed behavior has more than low risk, or when the user or a brief asks for runtime proof. Not for plain docs or tests alone."
argument-hint: "[change or claim]"
---

Proof is what the running program showed. A test, a type check or a call to an inner function is not proof here.
Never start a path that deletes, sends, publishes or pays without the user's approval. Prove what is around it, and name what you did not run.
Edit nothing, and leave no new file in the project. Use local or test data, your own port and a scratch folder.

1. Read the diff and the claim. If they differ, that is a finding.
2. Start the program as the plan or the brief says. Else, from the project's folder, use the recipe of the repo, the `verify` or `run-*` skill of the repo or the changed package, or the docs. `python3 -I <the folder beside this skill's folder>/verify-recipe/scripts/recipe.py show` gives the recipe. Give the full path. Report steps that are out of date.
3. Use the changed path where the user meets it, from start to end. For an inner function, find the caller that the user reaches. For a library, that is the public import, and for a prompt or a skill, one small real task, with a fresh agent if you may start one. For a bug, repeat what failed before.
4. Try to break it, with the one to three tries that the change points at: an empty or wrong value, twice, two at once, old data, or a stop in the middle. Then look at one neighbor that must stay the same.
5. Give each step as what you did and what the program showed: its output, or a picture that you opened. Mark the tries to break it. Add what surprised you.

Close the proof with `PROOF: PASS`, `FAIL`, `BLOCKED` or `SKIP`, and why. If your role must end with a line of its own, such as a verdict, that line comes after it.
`FAIL`: one failed step, one result that you cannot explain, or a defect that this change brought, also if the claim does not name it. A defect that was there before is only a surprise, unless the claim covers it.
`BLOCKED`: you could not reach the change. Say where it stopped.
`SKIP`: only a change with nothing to run, such as docs.
