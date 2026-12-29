# A brief

A brief for the worker `limits`, which owns `src/api` and `tests/api`:

    Goal: a client that sends too many requests gets a clear answer, not a timeout.
    Deliver: `POST /import` gives 429 with `Retry-After` after 10 requests in a minute.
    Checkout: /path/to/checkout, as it is. Another worker edits `docs/`.
    Change only `src/api` and `tests/api`. Add no dependency.
    Facts: the limiter in `src/api/limit.ts` works for `/export`. Do it the same way.
    Check: `npm test api`, with a new test that fails without your change. Wait for it.
    Approvals: none. No commit.

# The task list

`logs/run.md` keeps what a compaction can lose. Update it when a task starts, when you checked its result and when the user decides something:

    Request: the user's words
    Decided: 10 requests a minute, same as `/export` (user)
    - limits: checked, `npm test api` passes
    - client: running, retries after a 429
    - docs: waits for client
    - rollout: waits for the user, for which customers first?
    Next: check client, then start docs

With a plan, use `plan.py note` and `plan.py done` instead, so that there is one memory.

# Common kinds of run

- Parallel parts: one worker for each part of a plan that shares no file with another. Check each one, then all of them together.
- Build and review: one worker, then a fresh reviewer with the user's request and the diff, but not your verdict. Send confirmed findings to the worker, and the fix to the same reviewer. Stop as `ship-check` says.
- Second opinion: the same read-only brief to two tools. Compare what they found, not how sure they sound, and settle each difference in the code.
- Long job: one worker that starts it, waits for it and reports the result. The brief says what to do if it fails.
