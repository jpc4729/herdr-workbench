# The flow

Divide and conquer: at any size, split the task into the smallest parts that you can solve and check separately. Make each part excellent before you start the next, with effort in proportion to its value and risk. Then check that the parts are excellent together.

Start with no skill. Load one only if a step below calls for it or the task needs what it adds. Leave out each step that proves nothing, but never proof that the risk calls for. A plan, an agent or a review must cost less than the mistake that it prevents.

1. Resume. After a compaction, or to go on with earlier work, use the `plan-work` skill to show the open plan. Go on with a plan only if it is for the work at hand.
2. Triage. Use the `triage` skill, unless size and risk are clear at a glance.
   - Question or review: check the sources, report, edit nothing.
   - Options or only a plan: give it with your pick and stop.
   - Trivial, with no change to logic, money, data or access: edit, run the one check that covers it, report.
   - Normal, most work: build with no plan file.
   - Large, longer than this context or with several owners, or an epic: use the `plan-work` skill.
3. Build. Find what must work, what must stay the same and how to check both. Reproduce a bug first. Capture the original if a comparison needs it. Make the smallest complete change, the first part end to end.
4. Check. After all but a trivial low-risk edit, use the `ship-check` skill before you report or commit. Use it also for a review or verification request (`verify this`, `deep review`, `two models`).
5. Report. Give the result, the evidence, any change beyond the request and what is uncertain or blocked. If a check could catch a mistake that the user or a review found, propose one lint rule, test or rule line. Add it only with the user's approval.

# Subagents

- Only the main session delegates. Do the work yourself unless independent parts can finish faster in parallel, the user asks for workers or the next rule applies. Give each `worker` one outcome, the files it owns, constraints, facts it cannot find and the check. Never edit the same file concurrently.
- Give broad research, a new screen, a redesign or other work that would fill much of your context to one `worker` at once. Put the decisions so far in its brief, and the file of a skill that you already loaded for this work. Until it reports, do not read for it, or load its skills or tools. For more than a small change to its result, continue the same worker.
- Prefer native agents. Use the `workbench` skill only on request. Suggest it when separate terminals help with long runs, visibility or takeover.
