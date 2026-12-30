# How to use these skills

Start with no skill. Each one costs context and pushes you toward its own way of working. Load one only if a step below calls for it or the task needs what it adds. Leave out each step that proves nothing, but never proof that the risk calls for.

1. **Rate:** `triage`, if the size or the risk is not clear at a glance.
2. **Plan:** `plan-work`, if the work can outlast this context or needs several owners, or to resume a plan.
3. **Build:** none of these. If you must run an app that opens a port or uses a database, use `dev-sandbox`.
4. **Check:** `ship-check`, except after an obvious low-risk edit. It decides if you need `verify-app` or a `reviewer`, and ends with `report-checks`.
5. **Report:** in the terminal. Use `artifact` only if a diagram or a comparison is clearer than text.

Only on request: `workbench`, `verify-recipe`, `sharpen-prompt` and, in the source checkout, `run-herdr-app`. No skill replaces the user's approval.

# Before you add or change a skill

- Add one only for a mistake that came back in real tasks, and that a test, a lint rule or a line in an existing skill cannot stop.
- Give the same task to a fresh agent with and without it. If the result is the same, delete it.
- Keep each rule in one skill. If two skills overlap, cut or merge.
- Description: what it does, when to use it and what it is not for, in at most 40 words. Body: only what a capable agent gets wrong without it.
