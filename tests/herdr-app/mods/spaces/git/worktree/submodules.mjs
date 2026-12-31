#!/usr/bin/env node
// A removal keeps submodule commits that are on no remote, with real Git and wt.
import assert from "node:assert/strict";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, withStandIn } from "../../../../support/hosts/spaces.mjs";
import { closingSpace, withWt } from "./support/repo.mjs";

await withWt("opening or deleting a stale branch protects its retained submodule history", async ({ a, dir, git, worktree, removal, logged, run }) => {
  const { dropStale } = await import("../../../../../../herdr-app/mods/start/worktree/git.js");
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

await withWt("a failed submodule configuration read refuses removal before closing spaces", async ({ worktree, removal, logged, run }) => {
  const path = worktree("feat/s");
  const { exec } = globalThis.herdrStandIn;
  await withStandIn("exec", (cmd, args, opts) => args.includes("config") && args.includes("--file")
    ? Promise.resolve({ code: 128, stdout: "", stderr: "fatal: bad config line 1" })
    : exec(cmd, args, opts), () => closingSpace(path, () => {}, () => run(removal("feat/s", path))));
  assert.deepEqual(app.runs, [], "the session stays open on a failed read");
  assert.deepEqual(logged(), []);
  assert.equal(existsSync(path), true);
  assert.match(app.notes.at(-1).title, /cannot check its submodules/);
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
  const { actionFacts } = await import("../../../../../../herdr-app/mods/start/worktree/git.js");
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
    assert.match(app.notes.at(-1).title, /cannot check submodule lib/);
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
  const { actionFacts } = await import("../../../../../../herdr-app/mods/start/worktree/git.js");
  const head = (folder) => git(join(path, folder), ["rev-parse", "HEAD"]).trim();
  assert.deepEqual((await actionFacts(a, { path })).submodules, [
    { name: "lib", ids: [head("lib")] },
    { name: "lib/deep lib.v2", ids: [head("lib/my deep")] },
  ]);
  await run(removal("feat/n", path));
  assert.equal(existsSync(path), true, "nothing ran");
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["feat-n changed. Check it again.", "Submodules lib and lib/deep lib.v2 have commits on no remote."]]);
});
