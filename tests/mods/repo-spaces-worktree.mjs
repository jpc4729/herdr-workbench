#!/usr/bin/env node
// The worktree and branch removals of the sidebar, with real Git and wt.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  space, cases, warningIcon, working, app, GitEngine, withStandIn, testAsync, engineRepos, duringFirstScan, withSpaces, confirmFinish,
} from "./support/repo-spaces-host.mjs";

// The worktree engine runs real wt; without it on PATH its cases say so and skip.
const hasWt = (() => {
  try {
    execFileSync("wt", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

// The real wt, for a stand-in on the scratch PATH that hands it the rest.
const realWt = hasWt ? execFileSync("sh", ["-c", "command -v wt"], { encoding: "utf8" }).trim() : null;

let skipped = 0;

async function withWt(name, fn) {
  if (!hasWt) {
    skipped++;
    console.log(`skipped, as wt is not on PATH: ${name}`);
    return;
  }
  await testAsync(name, () => engineRepos(async (repos) => {
    // A linked worktree of `branch` beside `a`, and what the popup shows of it.
    const worktree = (branch, folder = branch.replaceAll("/", "-")) => {
      const path = join(repos.dir, folder);
      repos.git(repos.a, ["worktree", "add", "-q", "-b", branch, path]);
      return path;
    };
    const head = (branch) => repos.git(repos.a, ["rev-parse", `refs/heads/${branch}`]).trim();
    const status = (path) => repos.git(path, ["status", "--porcelain", "--untracked-files=all"]);
    const removal = (branch, path, fields = {}) => ({
      at: Date.now(), primary: repos.a, branch, path, action: "remove", deleteBranch: false, remote: "origin",
      accept: { changes: false, unmerged: false }, seen: { head: head(branch), status: path ? status(path) : undefined }, ...fields,
    });
    const log = join(repos.dir, "herdr-app/git.log");
    const logged = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
    const notes = () => app.notes.map((n) => [n.title, n.level]);
    const run = async (req) => {
      await repos.engine.runWorktreeRequest(req, repos.cx);
      await repos.cx.settle();
    };
    await fn({ ...repos, worktree, head, status, removal, logged, notes, run });
  }));
}

// Only remote discovery sees GitHub. Git itself pushes to local files.
function withGithubRemote(dir, fn) {
  const { exec } = globalThis.herdrStandIn;
  return withStandIn("exec", async (cmd, args, opts) => {
    const r = await exec(cmd, args, opts);
    if (args.includes("get-url")) r.stdout = r.stdout.replaceAll(join(dir, "remote.git"), "git@github.com:kit/aspen.git")
      .replaceAll(join(dir, "other.git"), "https://github.com/other/aspen.git");
    return r;
  }, fn);
}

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

await withWt("a successful move reports the worktree, PR and backup and invalidates its PR cache", async ({ dir, a, write, git, engine, cx, logged }) => {
  write(a, "moved");
  const repo = "kit/aspen";
  engine.prs.set(repo, {});
  writeFileSync(join(dir, "prs.json"), "https://github.com/kit/aspen/pull/123\n");
  await withGithubRemote(dir, async () => {
    await engine.openFinish({ folder: a, branch: "main", git: engine.git.get(a) });
    confirmFinish(engine, cx, "pr", "feat/add-search");
    await cx.settle();
  });
  assert.equal(app.notes.at(-1).level, "success", JSON.stringify(app.notes));
  assert.match(app.notes.at(-1).title, /#123/);
  assert.match(app.notes.at(-1).body, /stash|backup/i);
  assert.equal(engine.prs.has(repo), false);
  assert.equal(git(a, ["show", "HEAD:f"]), "1\n");
  assert.doesNotMatch(JSON.stringify(logged()), /private title|git@github/);
  const calls = () => readFileSync(join(dir, "gh-args"), "utf8");
  assert.doesNotMatch(calls(), /pr view/);
  engine.gitCommand(app.notes.at(-1).action.name.slice("workbench-spaces.".length), cx);
  await cx.settle();
  assert.match(calls(), /pr view 123 --web --repo github.com\/kit\/aspen/);
});

await withWt("a remove keeps the branch, logs one wt line, toasts and frees the lock", async ({ a, git, engine, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/x");
  await run(removal("feat/x", path));
  assert.equal(existsSync(path), false);
  assert.match(git(a, ["branch", "--list", "feat/x"]), /feat\/x/);
  assert.deepEqual(notes(), [["Removed feat-x · branch kept", "success"]]);
  const [line, ...more] = logged();
  assert.deepEqual([more.length, line.argv.slice(0, 6), line.argv.includes("--no-delete-branch"), line.argv.includes("-f"), line.argv.includes("--yes")], [0, ["env", "GIT_TERMINAL_PROMPT=0", "wt", "-C", a, "remove"], true, false, false]);
  assert.equal(engine.net.size, 0);
});

await withWt("Delete branch refuses while a worktree holds the branch, and deletes it once that worktree's folder was deleted by hand", async ({ a, git, worktree, removal, notes, run }) => {
  const path = worktree("feat/x");
  await run(removal("feat/x", null, { deleteBranch: true }));
  assert.match(git(a, ["branch", "--list", "feat/x"]), /feat\/x/);
  rmSync(path, { recursive: true, force: true });
  await run(removal("feat/x", null, { deleteBranch: true }));
  assert.equal(git(a, ["branch", "--list", "feat/x"]), "");
  assert.equal(git(a, ["worktree", "list", "--porcelain"]).includes(path), false, "wt prunes its entry");
  assert.deepEqual(notes(), [["Can't delete feat/x: it is checked out in ~/feat-x", "warning"], ["Deleted branch feat/x", "success"]]);
});

await withWt("opening or deleting a stale branch protects its retained submodule history", async ({ a, dir, git, worktree, removal, logged, run }) => {
  const { dropStale } = await import("../../herdr-app/mods/repo-start/git.js");
  const path = worktree("feat/lost", "custom");
  git(path, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", join(dir, "remote.git"), "lib"]);
  git(join(path, "lib"), ["commit", "--allow-empty", "-qm", "private"]);
  const repo = git(join(path, "lib"), ["rev-parse", "--absolute-git-dir"]).trim();
  rmSync(path, { recursive: true });
  const req = removal("feat/lost", null, { deleteBranch: true });
  await run(req);
  assert.deepEqual(logged(), [], "a branch-only delete must not prune retained modules");
  await assert.rejects(dropStale(a, "feat/lost"), /submodule/);
  assert.ok(existsSync(repo));
});

await withWt("an unmerged branch stays without accept.unmerged and goes with it", async ({ a, git, commit, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/y");
  commit(path, "y");
  await run(removal("feat/y", path, { deleteBranch: true }));
  assert.equal(existsSync(path), false);
  assert.match(git(a, ["branch", "--list", "feat/y"]), /feat\/y/, "the unmerged branch stays");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level, n.icon]), [["Removed feat-y · branch kept", "Worktrunk kept feat/y: unmerged.", "warning", warningIcon]]);
  await run(removal("feat/y", null, { deleteBranch: true, accept: { changes: false, unmerged: true } }));
  assert.equal(git(a, ["branch", "--list", "feat/y"]), "");
  assert.deepEqual(notes().at(-1), ["Deleted branch feat/y", "success"]);
  assert.deepEqual(logged().map((l) => l.argv.includes("-D")), [false, true], "-D only with accept.unmerged");
});

await withWt("changes refuse without accept.changes, and with it wt saves them to refs/wt-backup/<branch>", async ({ a, git, write, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/z");
  write(path, "dirty");
  await run(removal("feat/z", path));
  assert.equal(existsSync(path), true, "nothing ran");
  assert.deepEqual(notes(), [["feat-z changed. Check it again.", "warning"]]);
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: path, branch: "feat/z" }], "the popup opens at the actions again");
  assert.deepEqual(logged(), []);
  await run(removal("feat/z", path, { accept: { changes: true, unmerged: false } }));
  assert.equal(existsSync(path), false);
  assert.match(git(a, ["for-each-ref", "refs/wt-backup/"]), /refs\/wt-backup\/feat\/z/);
  assert.deepEqual(logged().map((l) => l.argv.includes("-f")), [true]);
});

await withWt("the primary checkout, the default branch, a working agent, a moved head and a held lock refuse and run nothing", async ({ a, git, commit, engine, worktree, head, removal, logged, notes, run, view }) => {
  await run(removal("main", a));
  const path = worktree("feat/x");
  await run({ ...removal("feat/x", null, { action: "delete-remote", seen: { remoteHead: head("main"), repo: "kit/aspen" } }), branch: "main" });
  view.items = [working(path)];
  await run(removal("feat/x", path));
  assert.deepEqual(app.notes.at(-1).body, "◐ Fix", "the warning names each agent");
  // A repo of its own inside the worktree, such as a gitignored clone.
  const nested = join(path, "vendor/lib");
  mkdirSync(nested, { recursive: true });
  git(nested, ["init", "-q"]);
  view.items = [working(nested)];
  await withSpaces([space("Idle", [[{ cwd: path }]])], [], () => run(removal("feat/x", path, { accept: { changes: true, unmerged: false } })));
  assert.deepEqual([app.runs, existsSync(nested)], [[], true], "an agent in a repo nested in the worktree refuses too, and no space closes");
  // A worktree inside its own checkout, as Claude Code makes them: the row is
  // the checkout's, and only the agent's live folder is in the worktree.
  view.items = [working(a, join(path, "src"))];
  await withSpaces([space("Fix", [[{ cwd: join(path, "src") }]])], [], () => run(removal("feat/x", path, { accept: { changes: true, unmerged: false } })));
  assert.deepEqual([app.runs, existsSync(path), app.notes.at(-1).title], [[], true, "Can't remove feat-x: an agent works there"], "an agent whose live folder is in the worktree refuses, though its row is elsewhere");
  view.items = [];
  const seen = removal("feat/x", path);
  commit(path, "moved");
  await run(seen);
  engine.net.set(engine.git.get(a).common, { op: "fetch", path: a });
  await run(removal("feat/x", path));
  engine.net.delete(engine.git.get(a).common);
  assert.deepEqual(notes(), [
    ["Can't remove a: it is the primary checkout", "warning"],
    ["Can't delete origin/main: it is the default branch", "warning"],
    ["Can't remove feat-x: an agent works there", "warning"],
    ["Can't remove feat-x: an agent works there", "warning"],
    ["Can't remove feat-x: an agent works there", "warning"],
    ["feat-x changed. Check it again.", "warning"],
    ["Can't remove feat-x: another git operation runs in this repo", "warning"],
  ]);
  assert.equal(existsSync(path), true);
  assert.deepEqual(logged(), []);
});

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

await withWt("remove and cleanup refuse a branch switch even when both branches point to the reviewed commit", async ({ a, git, worktree, removal, logged, run }) => {
  for (const action of ["remove", "cleanup"]) {
    const path = worktree(action);
    const req = removal(action, path, { deleteBranch: true });
    const replacement = `other-${action}`;
    await duringHookCheck(() => git(path, ["switch", "-qc", replacement]), () => run(action === "remove" ? req
      : { action, primary: a, at: req.at, branches: [{ branch: action, path, seen: req.seen }] }));
    assert.deepEqual(logged(), [], "wt never ran on the new branch");
    assert.equal(git(path, ["branch", "--show-current"]).trim(), replacement);
  }
});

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

// A space can change its checkout while its terminal shuts down.
function closingSpace(path, change, fn) {
  const list = [space("Idle", [[{ cwd: path }]])];
  const { run } = globalThis.herdrStandIn;
  return withSpaces(list, [], () => withStandIn("run", (command, args) => {
    run(command, args);
    if (command === "space.close") {
      list.length = 0;
      change();
    }
  }, fn));
}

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

await withWt("a remove closes the idle spaces there first, and refuses while one also has a terminal elsewhere or they don't stop", async ({ a, worktree, removal, notes, run }) => {
  const path = worktree("feat/x");
  const idle = space("Idle", [[{ cwd: path }, { cwd: join(path, "web") }]]);
  const mixed = space("Mixed", [[{ cwd: path }, { cwd: a }]]);
  await withSpaces([idle, mixed], [], () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [], "no space closes");
  const now = Date.now;
  let clock = now();
  Date.now = () => (clock += 1000);
  try {
    await withSpaces([idle], [{ address: "Idle-t0", state: "live" }], () => run(removal("feat/x", path, { at: now() })));
  } finally {
    Date.now = now;
  }
  assert.equal(existsSync(path), true);
  await closingSpace(path, () => {}, () => run(removal("feat/x", path)));
  assert.deepEqual(app.runs, [["space.close", { id: "Idle", confirmed: true }], ["space.close", { id: "Idle", confirmed: true }]]);
  assert.equal(existsSync(path), false);
  assert.deepEqual(notes(), [
    ["Can't remove feat-x: its space Mixed also has a terminal in ~/a", "warning"],
    ["Can't remove feat-x: its sessions haven't stopped yet", "warning"],
    ["Removed feat-x · branch kept", "success"],
  ]);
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
  assert.deepEqual(notes(), [["Can't remove feat-x: an agent works there", "warning"], ["Can't remove feat-x: an agent works there", "warning"]]);
});

await withWt("a failed submodule configuration read refuses removal before closing spaces", async ({ worktree, removal, logged, run }) => {
  const path = worktree("feat/s");
  const { exec } = globalThis.herdrStandIn;
  await withStandIn("exec", (cmd, args, opts) => args.includes("config") && args.includes("--file")
    ? Promise.resolve({ code: 128, stdout: "", stderr: "fatal: bad config line 1" })
    : exec(cmd, args, opts), () => closingSpace(path, () => {}, () => run(removal("feat/s", path))));
  assert.deepEqual(app.runs, [], "the session stays open on a failed read");
  assert.deepEqual(logged(), []);
  assert.equal(existsSync(path), true);
  assert.match(app.notes.at(-1).title, /couldn't check its submodules/);
});

await withWt("git rm leaves a retained submodule with local commits that removal must protect", async ({ a, dir, git, worktree, removal, logged, run }) => {
  const path = worktree("feat/s");
  git(path, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", join(dir, "remote.git"), "lib"]);
  git(join(path, "lib"), ["commit", "--allow-empty", "-qm", "only in this checkout"]);
  const local = git(join(path, "lib"), ["rev-parse", "HEAD"]).trim();
  git(path, ["add", "lib"]);
  git(path, ["commit", "-qm", "pin lib"]);
  git(path, ["rm", "-q", "lib"]);
  git(path, ["commit", "-qm", "remove lib"]);
  const req = removal("feat/s", path);
  assert.equal(req.seen.status, "");
  await run(req);
  assert.deepEqual(logged(), [], "retained commits still require approval");
  const { actionFacts } = await import("../../herdr-app/mods/repo-start/git.js");
  assert.deepEqual((await actionFacts(a, { path })).submodules, [{ name: "lib", ids: [local] }]);
});

await withWt("a submodule commit on no remote is a loss: Remove runs only when the request names and accepts it, Clean up keeps it", async ({ a, dir, git, worktree, head, status, removal, logged, notes, run }) => {
  git(dir, ["config", "--global", "protocol.file.allow", "always"]);
  git(dir, ["init", "-q", "--bare", "-b", "main", "lib.git"]);
  git(dir, ["clone", "-q", "lib.git", "lib"]);
  const lib = join(dir, "lib");
  writeFileSync(join(lib, "l"), "1\n");
  git(lib, ["add", "l"]);
  git(lib, ["commit", "-qm", "l"]);
  git(lib, ["push", "-q", "origin", "main"]);
  git(a, ["submodule", "add", "-q", "../lib.git", "lib"]);
  git(a, ["commit", "-qm", "lib"]);
  const path = worktree("feat/s");
  git(path, ["submodule", "update", "-q", "--init"]);
  // A commit in the worktree's submodule that its branch pins and no remote has.
  writeFileSync(join(path, "lib/l"), "local\n");
  git(join(path, "lib"), ["commit", "-qam", "local"]);
  git(path, ["commit", "-qam", "bump lib"]);
  assert.equal(status(path), "", "the worktree looks clean");
  await run(removal("feat/s", path));
  assert.equal(existsSync(path), true, "nothing ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["feat-s changed. Check it again.", "Submodule lib has commits on no remote."]]);
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: path, branch: "feat/s" }]);
  await run({ at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/s", path, seen: { head: head("feat/s"), status: "" } }] });
  assert.equal(existsSync(path), true);
  assert.deepEqual([notes().at(-1), app.notes.at(-1).body], [["Removed nothing, kept 1", "warning"], "Kept feat/s: submodule lib has commits on no remote"]);
  assert.deepEqual(logged(), []);
  const sub = join(path, "lib");
  const pinned = git(sub, ["rev-parse", "HEAD"]).trim();
  const side = (name) => git(sub, ["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", name]).trim();
  const first = side("first"), second = side("second");
  git(sub, ["branch", "extra", first]);
  const approved = (id) => removal("feat/s", path, {
    accept: { changes: false, unmerged: false, submodules: true },
    seen: { head: head("feat/s"), status: "", submodules: [{ name: "lib", ids: [pinned, id].sort() }] },
  });
  await closingSpace(path, () => git(sub, ["branch", "-f", "extra", second]), () => run(approved(first)));
  assert.equal(status(path), "", "the parent still looks clean");
  assert.deepEqual(logged(), [], "another unpushed commit in the same submodule requires new approval");
  assert.equal(app.starts.length, 2);
  const { exec } = globalThis.herdrStandIn;
  for (const probe of ["rev-parse", "ls-tree", "rev-list"]) {
    await withStandIn("exec", (cmd, args, opts) => args.some((arg) => arg.endsWith("/modules/lib")) && args.includes(probe)
      ? Promise.resolve({ code: 128, stdout: "", stderr: "I/O error" })
      : exec(cmd, args, opts), () => run(removal("feat/s", path)));
    assert.deepEqual(logged(), [], `a failed ${probe} must not hide the unpushed commits`);
    assert.match(app.notes.at(-1).title, /couldn't check submodule lib/);
    assert.equal(app.notes.at(-1).body, "I/O error");
  }
  await run(approved(second));
  assert.equal(existsSync(path), false, "the loss step named it");
});

await withWt("a nested submodule's commit on no remote counts too, named under its parent", async ({ a, dir, git, worktree, removal, status, run }) => {
  git(dir, ["config", "--global", "protocol.file.allow", "always"]);
  const bare = (name, file) => {
    git(dir, ["init", "-q", "--bare", "-b", "main", `${name}.git`]);
    git(dir, ["clone", "-q", `${name}.git`, name]);
    const clone = join(dir, name);
    writeFileSync(join(clone, file), "1\n");
    git(clone, ["add", file]);
    git(clone, ["commit", "-qm", file]);
    return clone;
  };
  const deep = bare("deep", "d");
  git(deep, ["push", "-q", "origin", "main"]);
  const lib = bare("lib", "l");
  git(lib, ["submodule", "add", "-q", "--name", "deep lib.v2", "../deep.git", "my deep"]);
  git(lib, ["commit", "-qm", "deep"]);
  git(lib, ["push", "-q", "origin", "main"]);
  git(a, ["submodule", "add", "-q", "../lib.git", "lib"]);
  git(a, ["commit", "-qm", "lib"]);
  const path = worktree("feat/n");
  git(path, ["submodule", "update", "-q", "--init", "--recursive"]);
  // Only the nested submodule holds a commit that no remote has; its parents pin it.
  writeFileSync(join(path, "lib/my deep/d"), "local\n");
  git(join(path, "lib/my deep"), ["commit", "-qam", "local"]);
  git(join(path, "lib"), ["commit", "-qam", "bump deep"]);
  git(path, ["commit", "-qam", "bump lib"]);
  assert.equal(status(path), "", "the worktree looks clean");
  const { actionFacts } = await import("../../herdr-app/mods/repo-start/git.js");
  const head = (folder) => git(join(path, folder), ["rev-parse", "HEAD"]).trim();
  assert.deepEqual((await actionFacts(a, { path })).submodules, [
    { name: "lib", ids: [head("lib")] },
    { name: "lib/deep lib.v2", ids: [head("lib/my deep")] },
  ]);
  await run(removal("feat/n", path));
  assert.equal(existsSync(path), true, "nothing ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["feat-n changed. Check it again.", "Submodules lib and lib/deep lib.v2 have commits on no remote."]]);
});

// A project hook in the primary checkout `a` that runs on each remove.
function removeHook(a, git) {
  mkdirSync(join(a, ".config"));
  writeFileSync(join(a, ".config/wt.toml"), '[pre-remove]\ncleanup = "true"\n');
  git(a, ["add", ".config"]);
  git(a, ["commit", "-qm", "hook"]);
}

await withWt("a locked worktree or a hook that needs approval refuses before any space closes, the hook's toast opens its approval", async ({ a, git, worktree, removal, logged, notes, run }) => {
  const path = worktree("feat/h");
  const idle = space("Idle", [[{ cwd: path }]]);
  git(a, ["worktree", "lock", "--reason", "on a disk", path]);
  await withSpaces([idle], [], () => run(removal("feat/h", path)));
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["Can't remove feat-h: it is locked", "on a disk"]]);
  git(a, ["worktree", "unlock", path]);
  removeHook(a, git);
  await withSpaces([idle], [], () => run(removal("feat/h", path)));
  assert.equal(existsSync(path), true);
  assert.deepEqual(app.runs, [], "no space closes");
  assert.deepEqual(logged(), [], "wt never ran");
  const note = app.notes.at(-1);
  assert.deepEqual([note.title, note.level], ["Can't remove feat-h: a project hook needs approval", "warning"]);
  assert.deepEqual(note.action, { name: "space.new", args: { folder: a, machine: "", argv: ["wt", "-C", a, "config", "approvals", "add"] } });
  await run({ at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/h", path, seen: { head: removal("feat/h", path).seen.head, status: "" } }] });
  assert.deepEqual(notes().at(-1), ["Removed nothing, kept 1", "warning"]);
  assert.equal(app.notes.at(-1).body, "Kept feat/h: a project hook needs approval");
  assert.deepEqual(logged(), []);
});

await withWt("a late hook approval always reopens the worktree for a fresh loss check", async ({ a, dir, git, write, commit, engine, cx, worktree, removal, logged, run }) => {
  // The hooks changed after the engine's check: it finds none, wt then asks.
  writeFileSync(join(dir, "bin/wt"), `#!/bin/sh\ncase " $* " in *" hook show "*) echo '[]'; exit 0 ;; esac\nexec '${realWt}' "$@"\n`, { mode: 0o755 });
  removeHook(a, git);
  const path = worktree("feat/h");
  await run(removal("feat/h", path));
  assert.equal(existsSync(path), true);
  let note = app.notes.at(-1);
  assert.deepEqual([note.title, note.level], ["Remove failed in feat-h", "error"]);
  assert.match(note.action.name, /^workbench-spaces\.worktree-actions-/, "even a clean worktree can gain unpushed submodule commits before retry");
  assert.equal(note.action.args, undefined);
  write(path, "dirty");
  await run(removal("feat/h", path, { accept: { changes: true, unmerged: false } }));
  assert.equal(existsSync(path), true);
  note = app.notes.at(-1);
  assert.deepEqual([note.title, note.body, note.action.args], ["Remove failed in feat-h", "A project hook needs approval. Click to confirm the removal again.", undefined]);
  assert.match(note.action.name, /^workbench-spaces\.worktree-actions-/);
  engine.worktreeCommand(note.action.name.slice("workbench-spaces.".length), cx);
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: path, branch: "feat/h" }], "the popup opens at that worktree's actions, to confirm again on fresh facts");
  commit(path, "unmerged");
  await run(removal("feat/h", path, { deleteBranch: true, accept: { changes: false, unmerged: true } }));
  assert.equal(existsSync(path), true);
  note = app.notes.at(-1);
  assert.match(note.action.name, /^workbench-spaces\.worktree-actions-/, "an accepted -D reopens too");
  assert.equal(logged().filter((l) => l.argv.includes("-f") || l.argv.includes("-D")).length, 2, "wt got them, the toast never does");
});

await withWt("a remote delete during the first scan updates the known worktree paths", async ({ a, dir, git, engine, worktree, head, removal, run }) => {
  const path = worktree("feat/merged");
  git(path, ["push", "-qu", "origin", "feat/merged"]);
  git(a, ["branch", "--set-upstream-to=origin/feat/merged", "main"]);
  writeFileSync(join(dir, "prs.json"), "[]");
  const req = removal("feat/merged", path, { action: "delete-remote", seen: { remoteHead: head("feat/merged"), repo: "kit/aspen" } });
  await duringFirstScan(engine, [a, path], () => withGithubRemote(dir, () => run(req)));
  assert.equal(app.notes.at(-1).level, "success");
  assert.deepEqual([a, path].map((p) => engine.git.get(p).gone), [true, true]);
});

await withWt("a remote delete refuses unknown, mismatched, multiple and changed push destinations", async ({ a, dir, git, removal, logged, run }) => {
  const remote = join(dir, "remote.git"), other = join(dir, "other.git");
  git(a, ["push", "-q", "origin", "main:refs/heads/feat/x"]);
  git(dir, ["clone", "-q", "--bare", remote, other]);
  writeFileSync(join(dir, "prs.json"), "[]");
  const req = removal("main", null, { action: "delete-remote", branch: "feat/x", seen: { repo: "kit/aspen", remoteHead: git(a, ["rev-parse", "main"]).trim() } });
  await run(req);
  await withGithubRemote(dir, async () => {
    git(a, ["config", "remote.origin.pushurl", other]);
    await run(req);
    git(a, ["config", "remote.origin.pushurl", remote]);
    git(a, ["config", "--add", "remote.origin.pushurl", other]);
    await run(req);
    assert.ok(!existsSync(join(dir, "gh-args")), "no PR check until the repository is known");
    git(a, ["config", "--unset-all", "remote.origin.pushurl"]);
    git(a, ["config", "remote.origin.url", other]);
    await run(req);
    assert.deepEqual(logged(), [], "the same commit on another repository does not authorize a delete");
    git(a, ["config", "remote.origin.url", remote]);
    const { exec } = globalThis.herdrStandIn;
    await withStandIn("exec", async (cmd, args, opts) => {
      if (cmd === "gh") git(a, ["config", "remote.origin.pushurl", other]);
      return exec(cmd, args, opts);
    }, () => run(req));
  });
  assert.equal(app.notes.length, 5);
  assert.ok(app.notes.every((n) => n.level === "warning"));
  assert.deepEqual(logged(), [], "none of the requests may push");
  for (const path of [remote, other]) assert.match(git(path, ["branch", "--list", "feat/x"]), /feat\/x/);
});

await withWt("a full page of closed PRs cannot hide an older open PR during deletion", async ({ a, dir, git, removal, logged, run }) => {
  git(a, ["push", "-q", "origin", "main:refs/heads/feat/old"]);
  const remoteHead = git(a, ["rev-parse", "main"]).trim();
  const req = removal("main", null, { branch: "feat/old", action: "delete-remote", seen: { remoteHead, repo: "kit/aspen" } });
  const closed = Array.from({ length: 100 }, (_, i) => ({ number: i + 2, state: "CLOSED" }));
  const { exec } = globalThis.herdrStandIn;
  await withStandIn("exec", (cmd, args, opts) => cmd === "gh"
    ? Promise.resolve({ code: 0, stderr: "", stdout: JSON.stringify(args.includes("open") ? [{ number: 1, state: "OPEN" }] : closed) })
    : exec(cmd, args, opts), () => withGithubRemote(dir, () => run(req)));
  assert.deepEqual(logged(), [], "the branch with an open PR must stay");
  assert.match(app.notes.at(-1).title, /PR #1 is open/);
});

await withWt("a merged remote branch goes with a lease on the commit seen, and stays after the remote moved or while a PR is open", async ({ a, b, dir, git, commit, engine, removal, logged, notes, run: request }) => {
  const run = (req) => withGithubRemote(dir, () => request(req));
  const remote = join(dir, "remote.git");
  const push = (branch) => git(a, ["push", "-q", "origin", `main:refs/heads/${branch}`]);
  const tip = (branch) => git(a, ["rev-parse", `refs/remotes/origin/${branch}`]).trim();
  const deletion = (branch) => removal("main", null, { action: "delete-remote", branch, seen: { remoteHead: tip(branch), repo: "kit/aspen" } });
  const onRemote = (branch) => git(remote, ["branch", "--list", branch]).trim();
  writeFileSync(join(dir, "prs.json"), "[]");
  push("feat/x");
  await run(deletion("feat/x"));
  assert.equal(onRemote("feat/x"), "");
  assert.match(logged()[0].argv.join(" "), new RegExp(`push --force-with-lease=refs/heads/feat/x:${git(a, ["rev-parse", "main"]).trim()} -- origin :refs/heads/feat/x$`));
  assert.match(readFileSync(join(dir, "gh-args"), "utf8"), /pr list --head feat\/x --state all .*--repo github\.com\/kit\/aspen/);
  push("feat/m");
  const stale = deletion("feat/m");
  git(b, ["fetch", "-q"]);
  git(b, ["switch", "-q", "feat/m"]);
  commit(b, "theirs");
  git(b, ["push", "-q"]);
  await run(stale);
  assert.equal(onRemote("feat/m"), "feat/m", "the lease keeps a remote branch that moved");
  push("feat/p");
  writeFileSync(join(dir, "prs.json"), '[{"number":7,"state":"OPEN"},{"number":5,"state":"CLOSED"}]');
  await run(deletion("feat/p"));
  rmSync(join(dir, "prs.json"));
  await run(deletion("feat/p"));
  assert.equal(onRemote("feat/p"), "feat/p");
  git(a, ["switch", "-q", "-c", "feat/u"]);
  commit(a, "unmerged");
  git(a, ["push", "-q", "-u", "origin", "feat/u"]);
  git(a, ["switch", "-q", "main"]);
  writeFileSync(join(dir, "prs.json"), "[]");
  await run(deletion("feat/u"));
  assert.equal(onRemote("feat/u"), "feat/u");
  writeFileSync(join(dir, "prs.json"), `[{"number":9,"state":"CLOSED","isCrossRepository":false,"headRefOid":"${tip("feat/u")}"}]`);
  await run(deletion("feat/u"));
  assert.equal(onRemote("feat/u"), "");
  assert.deepEqual(notes(), [
    ["Deleted origin/feat/x", "success"],
    ["Delete failed in origin/feat/m", "error"],
    ["Can't delete origin/feat/p: PR #7 is open", "warning"],
    ["Can't delete origin/feat/p: couldn't check its pull requests", "warning"],
    ["Can't delete origin/feat/u: it is not merged and has no closed PR at its commit", "warning"],
    ["Deleted origin/feat/u", "success"],
  ]);
  assert.equal(logged().length, 3, "one line per push, none for a refusal");
  assert.equal(engine.net.size, 0);
});

await withWt("only the named copy takes a worktree request, once, and not after its window", async ({ git, a, engine, cx, worktree, removal, notes }) => {
  const path = worktree("feat/x");
  const other = new GitEngine(() => ({ items: [], shown: null }), () => {}, () => {}, () => {});
  const key = `workbench-spaces.worktree-${engine.copyId}`;
  app.requests[key] = removal("feat/x", path);
  other.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "another copy leaves it alone");
  app.requests[key] = removal("feat/x", path, { at: Date.now() - 61_000 });
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "an expired request runs nothing");
  assert.equal(app.requests[key], null, "an expired request is consumed");
  app.requests[key] = removal("feat/x", path, { at: Date.now() + 61_000 });
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "a future timestamp cannot authorize removal or block a later request");
  app.requests[key] = removal("feat/x", path);
  const second = `workbench-spaces.worktree-${other.copyId}`;
  app.requests[second] = removal("feat/y", worktree("feat/y"));
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(app.requests[second].path), true, "a second popup cannot replace the first request");
  assert.equal(app.requests[key], null);
  git(a, ["worktree", "add", "-q", path, "feat/x"]);
  engine.worktreeCommand(`worktree-${engine.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "the same request runs once");
  const expired = ["Confirmation expired. Nothing ran.", "warning"];
  assert.deepEqual(notes(), [expired, expired, ["Removed feat-x · branch kept", "success"]]);
});

await withWt("a cleanup removes each merged worktree and branch under one lock, with a remove's refusals, and keeps one with a session", async ({ a, git, commit, engine, worktree, head, status, logged, run, view }) => {
  const done = worktree("feat/done");
  const busy = worktree("feat/busy");
  const open = worktree("feat/open");
  const moved = worktree("feat/moved");
  git(a, ["branch", "topic"]);
  const item = (branch, path) => ({ branch, path, seen: { head: head(branch), status: path ? status(path) : null } });
  const req = {
    at: Date.now(), primary: a, action: "cleanup",
    branches: [item("feat/done", done), item("feat/busy", busy), item("feat/open", open), item("feat/moved", moved), item("topic", null), item("main", a)],
  };
  commit(moved, "moved");
  view.items = [working(busy)];
  const idle = space("Idle", [[{ cwd: open }]]);
  await withStandIn("spaces", () => [idle.s], () => withStandIn("panes", () => idle.ps, () => run(req)));
  assert.deepEqual([done, busy, open, moved].map(existsSync), [false, true, true, true]);
  assert.deepEqual(git(a, ["branch", "--list", "feat/done", "topic"]), "", "both merged branches go");
  assert.deepEqual(app.runs, [], "it closes no space");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body, n.level, n.icon]), [[
    "Removed 1 worktree and 1 branch, kept 4",
    "Removed feat/done and topic\nKept feat/busy: an agent works there\nKept feat/open: a session is open there\nKept feat/moved: it changed since the list showed\nKept main: it is the primary checkout",
    "warning", warningIcon,
  ]]);
  assert.deepEqual(logged().map((l) => [l.argv.includes("--delete-branch"), l.argv.includes("-f") || l.argv.includes("-D") || l.argv.includes("--yes")]), [[true, false], [true, false]], "one wt line per removal");
  assert.equal(engine.net.size, 0);
});

await withWt("a cleanup runs nothing while the repo's lock is held or when the request is malformed", async ({ a, engine, worktree, head, status, logged, notes, run }) => {
  const path = worktree("feat/x");
  const req = { at: Date.now(), primary: a, action: "cleanup", branches: [{ branch: "feat/x", path, seen: { head: head("feat/x"), status: status(path) } }] };
  engine.net.set(engine.git.get(a).common, { op: "fetch", path: a });
  await run(req);
  engine.net.delete(engine.git.get(a).common);
  await run({ ...req, branches: [] });
  assert.equal(existsSync(path), true);
  assert.deepEqual(logged(), []);
  assert.deepEqual(notes(), [["Can't clean up merged: another git operation runs in this repo", "warning"], ["Can't clean up merged: no branches", "warning"]]);
});

console.log(`herdr-app workbench-spaces-worktree: ${cases} cases passed${skipped ? `, ${skipped} skipped` : ""}`);
