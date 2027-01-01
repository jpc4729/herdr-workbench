#!/usr/bin/env node
// The history of real repositories.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { changes, env, repo, staged } from "../../../support/hosts/changes.mjs";

const { amend, commit, undo } = await import("../../../../../herdr-app/mods/changes/data/commit.js");
const { stagedNow } = await import("../../../../../herdr-app/mods/changes/data/git.js");
const { history, messages } = await import("../../../../../herdr-app/mods/changes/data/history.js");

test("the history says what no remote has, and only that can be undone or amended", async () => {
  const { root, git, write, read, status, at } = repo();
  execFileSync("git", ["init", "-q", "--bare", `${root} remote`], { env });
  git("remote", "add", "origin", `${root} remote`);
  assert.deepEqual((await history(at, 5)).commits.map((c) => c.pushed), [false], "a remote without a fetch");
  git("push", "-qu", "origin", "main");
  write("a", "two");
  await commit(at, "second\n\nbody", "changes");
  write("a", "three");
  // Files that somebody staged after the panel looked mean a choice.
  git("add", "a");
  await assert.rejects(commit(at, "third", "changes"), /staged by now/);
  git("reset", "-q");
  await commit(at, "third\nwith a body", "changes");
  assert.equal(git("log", "-1", "--format=%s|%b").trim(), "third|with a body", "the first line is the subject");
  await amend(at, (await history(at, 1)).commits[0].id, "third", "");
  const { commits, more } = await history(at, 2);
  assert.deepEqual([commits.map((c) => [c.subject, c.pushed, c.author]), more], [[["third", false, "Ann"], ["second", false, "Ann"]], true]);
  assert.ok(Math.abs(commits[0].at - Date.now()) < 60000);
  assert.deepEqual((await history(at, 9)).commits.map((c) => c.pushed), [false, false, true]);
  assert.deepEqual(await messages(at), ["third", "second\n\nbody", "first"]);
  await assert.rejects(undo(at, commits[1].id), /changed/, "only the last one");
  assert.equal(await undo(at, commits[0].id), "third");
  assert.deepEqual([read("a"), status(), git("log", "--format=%s").trim()], ["three", ["M  a"], "second\nfirst"]);
  // Amend takes only what the question named.
  const [last] = (await history(at, 1)).commits, seen = await stagedNow(at);
  write("late", "late");
  git("add", "late");
  await assert.rejects(amend(at, last.id, "better", seen), /not the same/);
  git("rm", "-q", "--cached", "late");
  await amend(at, last.id, "better\n\nbody", seen);
  assert.deepEqual([git("log", "--format=%s").trim(), git("show", "HEAD:a"), status()], ["better\nfirst", "three", ["?? late"]]);
  git("push", "-q", "origin", "main");
  const [pushed] = (await history(at, 1)).commits;
  await assert.rejects(undo(at, pushed.id), /already/);
  await assert.rejects(amend(at, pushed.id, "x", ""), /already/);
  // The same without an upstream, because another branch of the remote has the commit.
  git("branch", "--unset-upstream");
  await assert.rejects(undo(at, pushed.id), /already/);
  assert.equal(git("rev-parse", "HEAD").trim(), pushed.id);
});
