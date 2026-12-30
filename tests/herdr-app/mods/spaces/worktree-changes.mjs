#!/usr/bin/env node
// A removal when a branch, commit, file, agent or session changes after the question, with real Git and wt.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GitEngine, app, space, withSpaces, withStandIn, working } from "../../support/spaces-host.mjs";
import { closingSpace, withWt } from "../../support/spaces-worktree.mjs";

// A checkout or its spaces can change during the asynchronous hook check.
function duringHookCheck(change, fn) {
  const { exec } = globalThis.herdrStandIn;
  let pending = true;
  return withStandIn("exec", async (cmd, args, opts) => {
    const r = await exec(cmd, args, opts);
    if (pending && cmd === "wt" && args.includes("hook")) {
      pending = false;
      change();
    }
    return r;
  }, fn);
}

await withWt("remove and cleanup recheck the branch after looking up another agent's checkout", async ({ a, b, git, worktree, removal, logged, run, view }) => {
  const { exec } = globalThis.herdrStandIn;
  for (const action of ["remove", "cleanup"]) {
    const path = worktree(action);
    const req = removal(action, path, { deleteBranch: true });
    const replacement = `other-${action}`;
    let switched = false;
    view.items = [];
    await withStandIn("exec", async (cmd, args, opts) => {
      const result = await exec(cmd, args, opts);
      if (cmd === "wt" && args.includes("hook")) view.items = [working(b)];
      if (!switched && opts?.cwd === b && args.includes("--absolute-git-dir")) {
        git(path, ["switch", "-qc", replacement]);
        switched = true;
      }
      return result;
    }, () => run(action === "remove" ? req
      : { action, primary: a, at: req.at, branches: [{ branch: action, path, seen: req.seen }] }));
    assert.equal(switched, true, "an uncached checkout required a Git lookup");
    assert.deepEqual(logged(), [], "wt never ran after the switch during the agent check");
    assert.equal(git(path, ["branch", "--show-current"]).trim(), replacement);
  }
});

await withWt("a new commit during the final agent lookup invalidates forced removal", async ({ b, git, commit, worktree, removal, logged, run, view }) => {
  const path = worktree("feat/later");
  commit(path, "reviewed");
  const req = removal("feat/later", path, { deleteBranch: true, accept: { changes: false, unmerged: true } });
  const { exec } = globalThis.herdrStandIn;
  await withStandIn("exec", async (cmd, args, opts) => {
    const result = await exec(cmd, args, opts);
    if (cmd === "wt" && args.includes("hook")) view.items = [working(b)];
    if (opts?.cwd === b && args.includes("--absolute-git-dir")) {
      commit(path, "not reviewed");
      view.items = [];
    }
    return result;
  }, () => run(req));
  assert.deepEqual(logged(), [], "no forced deletion of a later commit");
  assert.equal(git(path, ["log", "-1", "--format=%s"]).trim(), "not reviewed");
});

await withWt("remove and cleanup refuse a new terminal after checking the space", async ({ a, worktree, removal, logged, run }) => {
  const path = worktree("feat/x");
  const req = removal("feat/x", path);
  const list = [space("Idle", [[{ cwd: path }]])];
  await withSpaces(list, [], () => duringHookCheck(() => list[0].ps.push({ tab: "Idle-tab0", terminal: "late", cwd: a }), () => run(req)));
  assert.deepEqual(app.runs, [], "the unrelated terminal stays open");
  list.length = 0;
  await withSpaces(list, [], () => duringHookCheck(() => list.push(space("Late", [[{ cwd: path }]])), () =>
    run({ action: "cleanup", primary: a, at: req.at, branches: [{ branch: req.branch, path, seen: req.seen }] })));
  assert.deepEqual(logged(), [], "wt never ran with the new session");
  assert.equal(existsSync(path), true);
});

await withWt("removal checks the worktree and loss approval again after its spaces close", async ({ git, a, write, commit, worktree, removal, logged, run }) => {
  const path = worktree("feat/x");
  write(path, "accepted");
  const remove = () => run(removal("feat/x", path, { deleteBranch: true, accept: { changes: true, unmerged: true } }));
  mkdirSync(join(path, "drafts"));
  writeFileSync(join(path, "drafts", "reviewed"), "accepted");
  await closingSpace(path, () => writeFileSync(join(path, "drafts", "new"), "not accepted"), remove);
  assert.equal(existsSync(path), true, "an additional file was never approved");
  await closingSpace(path, () => commit(path, "new commit"), remove);
  assert.equal(existsSync(path), true, "a new commit was never approved");
  assert.equal(app.starts.length, 2, "both changes reopen the review");
  await closingSpace(path, () => git(a, ["worktree", "lock", path]), remove);
  assert.match(app.notes.at(-1).title, /it is locked/);
  assert.deepEqual(logged(), [], "no wt remove ran");
});

await withWt("an agent that starts working after the check refuses before any space closes, and after the closes before wt runs", async ({ worktree, removal, logged, notes, run, view }) => {
  const path = worktree("feat/x");
  const idle = space("Idle", [[{ cwd: path }]]);
  let reads = 0;
  Object.defineProperty(view, "items", { configurable: true, get: () => (reads++ ? [working(path)] : []) });
  await withSpaces([idle], [], () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [], "no space closes");
  Object.defineProperty(view, "items", { configurable: true, get: () => (app.runs.length ? [working(path)] : []) });
  await withSpaces([idle], [], () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [["space.close", { id: "Idle", confirmed: true }]]);
  assert.equal(existsSync(path), true);
  assert.deepEqual(logged(), [], "wt never ran");
  assert.deepEqual(notes(), [["Cannot remove feat-x: an agent works or waits there", "warning"], ["Cannot remove feat-x: an agent works or waits there", "warning"]]);
});

await withWt("a second sidebar cannot stash in a checkout during cleanup", async ({ a, git, write, worktree, head, run, view, cx }) => {
  const path = worktree("feat/done");
  const other = new GitEngine(() => view, () => {}, () => {}, () => {});
  const { exec } = globalThis.herdrStandIn;
  const req = { at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/done", path, seen: { head: head("feat/done"), status: "" } }] };
  await withStandIn("exec", async (cmd, args, opts) => {
    if (args.includes("wt") && args.includes("remove")) {
      write(path, "late");
      await other.request("stash", path, cx);
      return { code: 1, stdout: "", stderr: "worktree changed" };
    }
    return exec(cmd, args, opts);
  }, () => run(req));
  assert.equal(git(a, ["stash", "list"]), "");
  assert.equal(readFileSync(join(path, "f"), "utf8"), "late\n");
});
