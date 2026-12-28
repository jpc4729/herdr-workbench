# Epic

An epic is a plan whose parts are milestones, `M1`, `M2` and so on. Each one leaves a working product that the user can try.

# Start

Find how the area works today, who depends on it and how to test it for real. Only if that is too wide to read yourself, send up to three read-only workers with different questions, then draw the conclusions yourself.
Write milestones, not their parts. A milestone has `After` and `Check`, but no `Files`. `M1` is the thinnest version that a user can try. Then come the largest unknowns, the rest and the cleanup of what the epic replaces.
Keep in the epic's `Rules` only what every milestone needs, because each brief repeats them. Put the rest in the text of its milestone.
If a wrong plan would be costly to undo, give a fresh `reviewer` the request and the epic. Ask for a missing requirement, a simpler way and a hidden dependency. Fix the epic, not the reviewer's wording.
Ask the user once for all that only they can decide. Include if you may commit after each milestone. Without that, warn that the changes stay uncommitted.
If they asked only for a plan, follow the last step of `# Plan` in `SKILL.md` and stop.

# Each milestone

Plan only the next milestone, with `plan.py new <name> --parent <epic>:M1`. Later ones will change.
Build it as any plan and use the `ship-check` skill. The risk of this milestone decides its review.
Commit if the user approved it. Then close the plan, and save in the epic what now works, how it was proved and what stays open.
Read the open milestones again with what you learned. Change, join or drop them.
Tell the user in at most five lines what works now, what changed in the plan and what you need. Go on without waiting, unless you need an answer.

# The same edit in many places

Do one place by hand and prove it. Write the steps and the traps into `Rules`.
Cut the rest into parts of about the same size by folder. Finish with a search that shows that no old place is left.

# End

Prove each line of the epic's `Done when` on the whole product, not from the results of the milestones.
Use one fresh `reviewer` for the whole diff, deep if a failure is costly. Name what earlier reviews covered.
Ask it also what is missing: a requirement with no milestone, a path that nobody tried or a claim with no proof.
Say what you left out or only sampled.
