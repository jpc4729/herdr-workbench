---
name: triage
description: "Rate the size and risk of a task. Use before a plan, when the size or risk is not clear at a glance, or when a task grows. Not for an obvious edit."
argument-hint: "[task]"
---

Rate from facts, not from how the request sounds: the places that must change, who calls them, what is unknown and how the result can be checked.
Take a few quick searches at most, edit nothing and start no agent. If you still cannot tell, give `Size: unknown` and what to find out first.

# Size

How much work it is. Large and Epic use the `plan-work` skill, the others no plan file.
Trivial: one obvious edit in a known place that changes no logic.
Normal: fits in this context, also with several files or parts.
Large: can outlast this context, or needs several owners.
Epic: large work that gives several results, which the user can try one by one.
Between two sizes, take the smaller. Many equal edits are long, not hard. A bug with an unknown cause is at least Normal.

# Risk

What a mistake costs. The `ship-check` skill turns it into proof and review, also for a trivial edit with more than low risk.
Low: seen at once and easy to undo.
Medium: can break other code or a deployed system, also by one changed setting, and the checks may not show it.
High: saved data, money, login, permissions, concurrency, an API that code outside this repo or an already released client calls, or hard to undo.
Between two risks, take the higher. Never raise the size because of the risk: a one-line change to a payment is small work with a deep review.

# Answer

Give one line and go on without waiting, unless the user asked only for the rating or a question below needs an answer:
`Size: Normal. Risk: low. Because: 3 files, 1 caller, tests cover it.`
If several approaches would work and the wrong one means doing the work again, ask the user which one before the build, with your pick. For Large and Epic, `plan-work` asks.
For Large, Epic or a request for several results, add the number of parts or milestones, the largest unknown, and what the user could leave out to make it much smaller.
Give no hours or days unless you have a measured base.
Rate again when the facts break the rating, up or down: many more places than you counted, a second failed try, a new risk, or simpler work. Say in one line what changed.
