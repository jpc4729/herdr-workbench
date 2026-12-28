# Workflows

Workbench installs four skills that guide an agent from a request to a proven result. They are in `<root>/skills/`. Make them available to your agent, as for [Checks and Visuals](../README.md#use-the-tabs-and-right-panel).

- **`triage`** rates how big and how risky a task is, and chooses the lightest process that still gives a correct result. It edits nothing and answers in one line.
- **`plan-work`** keeps the plan of large work in a file, so that a new session or another account can go on from it. Its `plan.py` checks the plan, says which parts are ready and prints the brief of one part for a worker.
- **`verify-app`** uses the running program as you do and tries to break it. Tests do not count there. It starts the program with your [verify recipe](checks.md#verify-recipe) if there is one.
- **`ship-check`** closes the work. It runs the checks of the repository and adds `verify-app` and a reviewer by risk. Review stops when only lesser findings remain or after three rounds, or five for security, permissions or data loss. The agent reports what is still open.

## Size and risk

The size decides the plan. The risk decides the proof, at every size: a one-line change to a payment is small work with a deep review.

| Size    | When                                                              | Plan                                 |
| ------- | ----------------------------------------------------------------- | ------------------------------------ |
| Trivial | One obvious edit that changes no logic                            | None                                 |
| Normal  | Most work. It fits in one context, also with several files        | None                                 |
| Large   | It can outlast the context, or it needs several owners            | One file                             |
| Epic    | Large work with several results that you can try one by one       | One file, and one for each milestone |

| Risk   | When                                                                               | Proof                                                     |
| ------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Low    | A mistake shows at once and is easy to undo                                        | The checks that cover it and one real run                 |
| Medium | It can break other code, and the checks may not show it                            | Also `verify-app`, and one reviewer if a doubt stays      |
| High   | Saved data, money, login, permissions, concurrency, a shared API or hard to undo   | Also a deep reviewer. In large work, for the risky parts  |

For a question or a review, the agent checks the sources and edits nothing.

For large work, just ask or name the skill. To go on after `/clear` or in a new session, say “continue the plan” with its name. Agents use your quota, and `plan-work` can start up to three workers at once.

## Plan files

A plan is `<root>/state/plans/<owner>/<repo>/<name>.md`, never in the repository. The owner and repository come from the `origin` remote. Without one, the folder is `local/<name>-<code>`, where the code comes from the path of the main checkout. All accounts and worktrees share the plans of a repository.

- If the folder gets Git, an `origin` or another `origin` later, its earlier plans stay in use where they are. `plan.py` knows them by the path of the checkout and the commit that they started from. If that commit is gone, or if another repository without commits had the same path before, check the plan file yourself.
- To go on in another worktree or on another branch, ask the agent to run `plan.py move <name>` there. Until then, `plan.py` gives no brief in the wrong checkout.
- If you move a checkout that has no `origin`, its plans are no longer found. Ask the agent to run `plan.py show <name>`, which prints the new folder. Move the plan files there, then run `plan.py move <name>`.

The files are plain Markdown with your request in your own words, the approvals you gave and the results. Do not put secrets in them. You can edit a plan at any time. If an edit breaks its form, `plan.py` says what to fix before it goes on. A part with `user` in its `After` line waits for your answer. Closing a plan keeps its file. To remove a plan, delete the file.
