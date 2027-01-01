---
name: verify-recipe
description: "Show, write or change this repo's verification recipe, the user's own steps to try a change. Only on request. Main session only."
---

The user edits the recipe in the Rules & skills panel of Herdr, and all worktrees of a repo share it. Never put it in the repo. Write a `verify` skill in a repo only if the user owns that repo and asks for the skill.
Run `/usr/bin/python3 -ISB <this skill's folder>/scripts/recipe.py` in the checkout, with the full path of the folder that has this file: `show` prints the recipe and its version, and `save` reads a new one from stdin.

# Write

Write or change it only when the user asks for that.
Read how the repo starts, previews and tests its app, and check that the commands that are safe to run work.
Give 3 to 5 short numbered steps: start the changed part with local or test data, go through the changed path, try the most likely ways to break it here, then what to report and stop.
Name files by their path from the root of the repo. Put no secret in it.
Name what must not run without approval, such as real mail, a paid call or live data.

# Change

Start from the text of `show`, keep the user's words and use `save --replace <version>`.
If it says that the version changed, the user edited the recipe: start again from `show`.
