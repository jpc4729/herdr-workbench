# Workflows

Workbench installs six skills that guide an agent from a request to a proven result. They are in `<root>/skills/`. Each session that you start from Workbench loads them, and [the flow](../../rules/flow.md) tells a main session when to use each one. You can [turn the flow off](../sources.md#switches). [`skills/AGENTS.md`](../../skills/AGENTS.md) says when to use a skill and when to add one. No session loads that page by itself.

- **`triage`** rates how big and how risky a task is. It edits nothing and answers in one line.
- **`plan-work`** keeps the plan of large work in a file, so that a new session or another account can go on from it. Its `plan.py` checks the plan, says which parts are ready and prints the brief of one part for a worker.
- **`verify-app`** uses the running program as you do and tries to break it. A unit test does not count there. For a migration, it starts from the old schema with rows in it. It starts the program with your [verify recipe](../sources.md#verify-recipe) if there is one.
- **`dev-sandbox`** runs only the needed parts of a project on this Mac, with their own ports and test database, so that several worktrees and sessions can run it at the same time. It keeps production credentials and data out, and stops only what it started. A reviewer can use the same sandbox.
- **`ship-check`** closes the work. It runs the checks of the repository and adds `verify-app` and a reviewer by risk. Review stops when only lesser findings remain or after three rounds, or five for security, permissions or data loss. The agent reports what is still open.
- **`report-checks`** says in the [Checks](../checks.md) panel what the session checked, what is missing and a rate out of 10, each check with its proof. `ship-check` uses it at the end of all work that is not trivial.

## Size and risk

The size decides the plan. The risk decides the proof, at every size, and only `ship-check` holds those rules: a one-line change to a payment is small work with a deep review.

| Size    | When                                                        | Plan                                 |
| ------- | ----------------------------------------------------------- | ------------------------------------ |
| Trivial | One obvious edit that changes no logic                      | None                                 |
| Normal  | Most work. It fits in one context, also with several files  | None                                 |
| Large   | It can outlast the context, or it needs several owners      | One file                             |
| Epic    | Large work with several results that you can try one by one | One file, and one for each milestone |

| Risk   | When                                                                                                                                       | Proof                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| Low    | A mistake shows at once and is easy to undo                                                                                                | The checks that cover it and one real run                |
| Medium | It can break other code or a deployed system, and the checks may not show it                                                               | Also `verify-app`, and one reviewer if a doubt stays     |
| High   | Saved data, money, login, permissions, concurrency, an API that code outside the repo or an already released client calls, or hard to undo | Also a deep reviewer. In large work, for the risky parts |

For a question or a review, the agent checks the sources and edits nothing.

For large work, just ask or name the skill. To go on after `/clear` or in a new session, say “continue the plan” with its name. Agents use your quota, and `plan-work` can start up to three workers at once.

## Plan files

A plan is `<root>/state/plans/<owner>/<repo>/<name>.md`, never in the repository. The owner and repository come from the `origin` remote. Without one, the folder is `local/<name>-<code>`, where the code comes from the path of the main checkout. All accounts and worktrees share the plans of a repository.

- If the folder gets Git, an `origin` or another `origin` later, its earlier plans stay in use where they are. `plan.py` knows them by the path of the checkout and the commit that they started from. If that commit is gone, or if another repository without commits had the same path before, check the plan file yourself.
- To go on in another worktree or on another branch, ask the agent to run `plan.py move <name>` there. Until then, `plan.py` gives no brief in the wrong checkout.
- If you move a checkout that has no `origin`, its plans are no longer found. Ask the agent to run `plan.py show <name>`, which prints the new folder. Move the plan files there, then run `plan.py move <name>`.

The files are plain Markdown with your request in your own words, the approvals you gave and the results. Do not put secrets in them. You can edit a plan at any time. If an edit breaks its form, `plan.py` says what to fix before it goes on. A part with `user` in its `After` line waits for your answer. Closing a plan keeps its file. To remove a plan, delete the file.
