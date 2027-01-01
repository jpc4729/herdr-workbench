#!/usr/bin/env node
// The delete of a remote branch: the right repository, commit and pull requests, with real Git.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SIGNED_OUT } from "../../../../support/herdr.mjs";
import { app, withStandIn } from "../../../../support/hosts/spaces.mjs";
import { withGithubRemote, withWt } from "../../support/repo.mjs";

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
    ["Cannot delete origin/feat/m", "error"],
    ["Cannot delete origin/feat/p: PR #7 is open", "warning"],
    ["Cannot delete origin/feat/p: cannot check its pull requests", "warning"],
    ["Cannot delete origin/feat/u: it is not merged and has no closed PR at its commit", "warning"],
    ["Deleted origin/feat/u", "success"],
  ]);
  assert.equal(app.notes.find((n) => n.title.endsWith("cannot check its pull requests")).body, SIGNED_OUT.trim(), "the first line of gh says what to do");
  assert.equal(logged().length, 3, "one line per push, none for a refusal");
  assert.equal(engine.net.size, 0);
});
