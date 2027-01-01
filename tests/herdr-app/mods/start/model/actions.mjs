#!/usr/bin/env node
// The actions of a worktree or a branch, the question before a loss, and the cleanup, with the requests that they send.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanupRequest, cleanupRows, gitLine, lossOf, lossText, rowsIn, sessionsLine, submoduleText, worktreeRequest } from "../../../../../herdr-app/mods/start/model/actions.js";
import { actionHints, branchFacts, cleanupCount, mergedCount, mergedWithChanges, pruneCandidates, pullRequests } from "../../../../../herdr-app/mods/start/model/branches.js";
import { choices, enters, hasActions, startAt } from "../../../../../herdr-app/mods/start/model/rows.js";
// The engine's own checks of a request, to hold the popup to the contract.
import { cleanupRemovals, remoteDeleteBlock, removeArgs, seenChanged, worktreeRequestError } from "../../../../../herdr-app/mods/spaces/git/model/worktree.js";

const src = "/Volumes/Test Disk/Private Workbench/projects/";
// The actions step of a linked worktree on feat/x, as the popup reads it.
const primary = `${src}kit/aspen/main`;
const featPath = `${src}kit/aspen/feat-x`;
const facts = (more = {}) => ({
  primary, path: featPath, branch: "feat/x", isPrimary: false, detached: false, head: "abc123", status: "",
  main: "main", notInMain: 6, upstream: { remote: "origin", gone: false, ahead: 0 }, repo: "kit/aspen", remoteHead: "abc123", remoteInMain: false, submodules: [], ...more,
});
const idle = { path: featPath, title: "fix login", status: "idle", pane: "p1", space: "s1" };
const rowsOf = (input) => choices("actions", { subject: { path: featPath, branch: "feat/x" }, facts: facts(), sessions: [], busy: [], merged: false, pr: null, gh: "ok", ...input });
const labels = (rows) => rows.map((r) => r.label ?? `session ${r.session.title}`);
const removal = (rows) => rows.filter((r) => r.act === "remove" || r.act === "delete-remote");

test("only linked worktrees and local branches have actions", () => {
  assert.equal(hasActions({ checkout: { path: primary, branch: "main", primary: true } }), false);
  assert.equal(hasActions({ checkout: { path: featPath, branch: "feat/x", primary: false } }), true);
  assert.equal(hasActions({ checkout: { path: `${src}kit/aspen/review`, branch: null, primary: false } }), true);
  assert.equal(hasActions({ branch: { branch: "topic", existing: true } }), true);
  assert.equal(hasActions({ remote: { branch: "fix/a", base: "origin/fix/a", remote: "origin" } }), false);
  assert.equal(hasActions({ action: "branch" }), false);
  assert.equal(hasActions(undefined), false);
});

test("git gives the actions step a branch's commit and upstream", () => {
  const refs = "refs/heads/feat/x\t\trefs/remotes/origin/feat/x\t[ahead 2]\tabc123\n";
  assert.deepEqual(branchFacts(refs, "origin\n", "feat/x"), { head: "abc123", upstream: { remote: "origin", head: "feat/x", gone: false, ahead: 2 } });
  assert.deepEqual(branchFacts("refs/heads/solo\t\t\t\tdef456\n", "origin\n", "solo"), { head: "def456", upstream: null });
  assert.equal(branchFacts("refs/heads/other\t\t\t\tdef456\n", "origin\n", "solo"), null);
});

test("wt and gh tell the actions step whether a branch is merged and what GitHub knows, once read", () => {
  const wt = new Map([["feat/x", { merged: true, changes: false }]]);
  const prs = new Map([["feat/x", { number: 131, state: "OPEN" }]]);
  assert.deepEqual(actionHints({ wt, prs, done: new Set() }, "feat/x"), { merged: true, pr: { number: 131, state: "OPEN" }, gh: "ok" });
  assert.deepEqual(actionHints({ wt, prs }, "topic"), { merged: false, pr: null, gh: "ok" });
  // Before a tool is read it is checking; a tool that failed is missing,
  // and a branch wt can't judge counts as unmerged, which asks first.
  assert.deepEqual(actionHints({ wt: null, prs: null, done: new Set() }, "feat/x"), { merged: null, pr: null, gh: "checking" });
  assert.deepEqual(actionHints({ wt: null, prs: null, done: new Set(["wt", "prs"]) }, "feat/x"), { merged: false, pr: null, gh: "missing" });
});

test("an agent in the worktree or a folder in it is busy there", () => {
  const busy = [{ path: featPath, status: "working", title: "a" }, { path: `${featPath}/web`, status: "blocked", title: "b" }, { path: `${featPath}-2`, status: "working", title: "c" }];
  assert.deepEqual(rowsIn(busy, featPath).map((a) => a.title), ["a", "b"]);
  assert.deepEqual(rowsIn(undefined, featPath), []);
});

test("the facts of the actions step: one git line and the sessions there", () => {
  const pr = { number: 131, state: "OPEN" };
  assert.equal(gitLine(facts(), { merged: false, pr, gh: "ok" }), "Clean · pushed to origin · 6 commits not in main · PR #131 open");
  assert.equal(gitLine(facts({ status: " M a.js\n?? b.js\n", upstream: { remote: "origin", gone: false, ahead: 2 } }), { merged: false, pr: null, gh: "ok" }),
    "2 changed files · 2 not pushed to origin · 6 commits not in main · no PR");
  assert.equal(gitLine(facts({ path: null, status: null, upstream: null, notInMain: 1 }), { merged: false, pr: null, gh: "missing" }), "Local only · 1 commit not in main");
  assert.equal(gitLine(facts({ upstream: { remote: "origin", gone: true, ahead: 0 } }), { merged: true, pr: { number: 9, state: "MERGED" }, gh: "ok" }),
    "Clean · origin branch gone · merged into main · PR #9 merged");
  assert.equal(gitLine({ primary, path: featPath, branch: null, detached: true }, {}), "Detached HEAD");
  assert.equal(sessionsLine([idle, { ...idle, title: "build", status: "working" }]), "Sessions here: fix login (idle), build (working)");
});

test("a worktree's actions go to its sessions and the PR, then remove it, with the cursor on keeping the branch", () => {
  const rows = rowsOf({ sessions: [idle], pr: { number: 131, state: "OPEN" } });
  assert.deepEqual(labels(rows), ["session fix login", "Open PR #131 in browser", "Remove worktree, keep branch", "Remove and delete unmerged branch…", "Delete origin/feat/x"]);
  assert.equal(rows[3].meta, "6 not in main");
  assert.equal(rows[4].off, "PR is open");
  assert.equal(startAt(rows), 2);
  assert.deepEqual(labels(rowsOf({ facts: facts({ remoteHead: "" }) })), ["Remove worktree, keep branch", "Remove and delete unmerged branch…"]);
  assert.deepEqual(labels(rowsOf({ pr: null })).slice(0, 1), ["Create PR"]);
});

test("a merged worktree's actions start on deleting its branch, and changes make each removal ask", () => {
  const merged = rowsOf({ merged: true, pr: { number: 9, state: "MERGED", endedAt: ["abc123"] } });
  assert.deepEqual(labels(merged), ["Open PR #9 in browser", "Remove worktree, keep branch", "Remove and delete branch", "Delete origin/feat/x"]);
  assert.equal(merged[3].off, undefined);
  assert.equal(startAt(merged), 2);
  const dirty = rowsOf({ merged: true, facts: facts({ status: " M a.js\n" }) });
  assert.deepEqual(labels(removal(dirty)), ["Remove worktree, keep branch…", "Remove and delete branch…", "Delete origin/feat/x"]);
  const remote = rowsOf({ pr: { number: 4, state: "CLOSED", endedAt: ["abc123"] } }).at(-1);
  assert.equal(remote.off, undefined);
  // The branch list draws a row with `remote` as a remote branch.
  assert.deepEqual([remote.remote, remote.remoteName], [undefined, "origin"]);
  assert.equal(rowsOf({ facts: facts({ remoteHead: "abc123" }), pr: null, merged: false }).at(-1).off, "not merged");
});

test("an agent there turns every removal off and keeps its session and PR", () => {
  const rows = rowsOf({ sessions: [idle], busy: [{ path: featPath, status: "blocked", title: "x" }], merged: true, pr: { number: 9, state: "MERGED" } });
  assert.deepEqual(removal(rows).map((r) => r.off), ["agent blocked", "agent blocked", "agent blocked"]);
  assert.deepEqual(rows.filter((r) => !r.off).map((r) => r.session?.title ?? r.act), ["fix login", "pr"]);
  assert.equal(startAt(rows), 0);
  assert.equal(removal(rowsOf({ busy: [{ path: featPath, status: "working", title: "x" }] }))[0].off, "agent working");
});

test("removal rows wait for git and wt, and say why they are off", () => {
  const loading = choices("actions", { subject: { path: featPath, branch: "feat/x" }, facts: null, sessions: [idle], busy: [], merged: null, pr: null, gh: "checking" });
  assert.deepEqual(labels(loading), ["session fix login", "Remove worktree, keep branch", "Remove and delete branch"]);
  assert.deepEqual(removal(loading).map((r) => r.off), ["checking", "checking"]);
  assert.deepEqual(removal(rowsOf({ merged: null, facts: facts({ remoteInMain: true }) })).map((r) => r.off), [undefined, "checking", undefined]);
  assert.equal(rowsOf({ gh: "checking" }).at(-1).off, "checking");
  assert.deepEqual(removal(rowsOf({ facts: facts({ isPrimary: true }) })).map((r) => r.off), ["primary checkout", "primary checkout", "primary checkout"]);
  assert.deepEqual(removal(rowsOf({ facts: facts({ branch: "main" }) })).map((r) => r.off), ["default branch", "default branch", "default branch"]);
  assert.deepEqual(removal(rowsOf({ facts: facts({ main: "" }) })).map((r) => r.off), ["no default branch", "no default branch", "no default branch"]);
  const detached = rowsOf({ subject: { path: featPath, branch: null }, facts: { primary, path: featPath, branch: null, detached: true, isPrimary: false } });
  assert.deepEqual(removal(detached).map((r) => [r.label, r.off]), [["Remove worktree", "detached HEAD"]]);
});

test("the PR row waits for git, which names the clone gh runs in, and stays off when git couldn't be read", () => {
  const hints = actionHints({ wt: null, prs: new Map([["feat/x", { number: 7, state: "OPEN" }]]), done: new Set() }, "feat/x");
  const subject = { path: featPath, branch: "feat/x" };
  const loading = choices("actions", { subject, facts: null, sessions: [], busy: [], ...hints });
  assert.deepEqual(loading.map((r) => [r.label, r.off]), [["Open PR #7 in browser", "checking"], ["Remove worktree, keep branch", "checking"], ["Remove and delete branch", "checking"]]);
  assert.equal(loading[startAt(loading)].off, "checking");
  const failed = choices("actions", { subject, facts: null, failed: "it is not a worktree of this repo", sessions: [idle], busy: [], ...hints });
  assert.deepEqual(failed.map((r) => r.off), [undefined, "cannot read Git", "cannot read Git", "cannot read Git"]);
  assert.equal(rowsOf({ pr: { number: 7, state: "OPEN" } })[0].off, undefined);
});

test("a missing or signed-out gh offers nothing remote", () => {
  const rows = rowsOf({ gh: "missing", merged: true });
  assert.deepEqual(labels(rows), ["Remove worktree, keep branch", "Remove and delete branch"]);
});

test("a branch with no worktree has delete rows in place of the remove rows", () => {
  const branchOnly = (input) => rowsOf({ subject: { path: null, branch: "topic" }, facts: facts({ path: null, branch: "topic", status: null }), ...input });
  const unmerged = branchOnly({ facts: facts({ path: null, branch: "topic", status: null, remoteHead: "" }) });
  assert.deepEqual(labels(unmerged), ["Delete unmerged branch…"]);
  assert.equal(unmerged[0].meta, "6 not in main");
  assert.equal(unmerged[0].sep, undefined);
  const merged = branchOnly({ merged: true, pr: { number: 3, state: "MERGED" } });
  assert.deepEqual(labels(merged), ["Open PR #3 in browser", "Delete branch", "Delete origin/topic"]);
  assert.equal(startAt(merged), 1);
});

test("only a choice that needs -f or -D asks first", () => {
  const [keep, del] = removal(rowsOf({}));
  assert.equal(lossOf(keep, facts()), null);
  assert.deepEqual(lossOf(keep, facts({ status: " M a.js\n" })), { files: [" M a.js"], unmerged: false, commits: 0, submodules: [] });
  assert.deepEqual(lossOf(del, facts()), { files: [], unmerged: true, commits: 6, submodules: [] });
  const [, mergedDelete, remote] = removal(rowsOf({ merged: true }));
  assert.equal(lossOf(mergedDelete, facts()), null);
  assert.equal(lossOf(remote, facts({ status: " M a.js\n" })), null);
});

test("the loss step names the exact loss, says what is saved, and starts on going back", () => {
  const [keep, del] = removal(rowsOf({}));
  const dirty = facts({ status: " M src/a.js\n?? b.txt\nD  c.js\n" });
  const changes = lossText(keep, lossOf(keep, dirty), dirty);
  assert.equal(changes.title, "Discard 3 changed files?");
  assert.equal(changes.detail, "Worktrunk saves them to refs/wt-backup/feat/x, then removes the folder. The branch stays.");
  assert.deepEqual(changes.files, ["M src/a.js", "?? b.txt", "D c.js"]);
  assert.equal(changes.label, "Discard 3 changed files and remove");
  const rows = choices("loss", { label: changes.label });
  assert.deepEqual(rows.map((r) => [r.act, r.label]), [["back", "Back, keep everything"], ["loss", "Discard 3 changed files and remove"]]);
  assert.equal(startAt(rows), 0);

  const unpushed = facts({ upstream: { remote: "origin", gone: false, ahead: 2 } });
  const commits = lossText(del, lossOf(del, unpushed), unpushed);
  assert.equal(commits.title, "Delete 6 commits not in main?");
  assert.equal(commits.detail, "Worktrunk removes the folder and deletes feat/x. 2 of its commits are on no remote.");
  assert.equal(commits.label, "Delete 6 commits not in main and remove");
  const one = facts({ upstream: { remote: "origin", gone: false, ahead: 1 } });
  assert.match(lossText(del, lossOf(del, one), one).detail, / 1 of its commits is on no remote\.$/);
  const pushed = lossText(del, lossOf(del, facts()), facts());
  assert.equal(pushed.detail, "Worktrunk removes the folder and deletes feat/x. origin/feat/x keeps its commits.");

  const both = lossText(del, lossOf(del, dirty), { ...dirty, upstream: null });
  assert.equal(both.title, "Discard 3 changed files and delete 6 commits not in main?");
  assert.equal(both.detail, "Worktrunk saves the changes to refs/wt-backup/feat/x, then removes the folder and deletes feat/x. Its commits are on no remote.");
  assert.equal(both.label, "Discard 3 changed files, delete 6 commits not in main and remove");

  const branchFacts = facts({ path: null, branch: "topic", status: null, notInMain: 1, upstream: null });
  const [branchDelete] = removal(rowsOf({ subject: { path: null, branch: "topic" }, facts: branchFacts }));
  const branch = lossText(branchDelete, lossOf(branchDelete, branchFacts), branchFacts);
  assert.equal(branch.label, "Delete 1 commit not in main");
  assert.equal(branch.detail, "Worktrunk deletes topic. Its commits are on no remote.");

  const many = facts({ status: Array.from({ length: 10 }, (_, i) => ` M f${i}.js`).join("\n") });
  const long = lossText(keep, lossOf(keep, many), many);
  assert.equal(long.files.length, 8);
  assert.equal(long.files.at(-1), "and 3 more");
});

test("a run sends the engine the request it checks, with what the popup showed and the loss confirmed", () => {
  const [keep, del, remote] = removal(rowsOf({ merged: false, pr: { number: 4, state: "CLOSED" } }));
  const clean = worktreeRequest(keep, facts(), lossOf(keep, facts()), 1000);
  assert.deepEqual(clean, {
    at: 1000, primary, branch: "feat/x", path: featPath, action: "remove", deleteBranch: false, remote: null,
    accept: { changes: false, unmerged: false, submodules: false }, seen: { head: "abc123", status: "", remoteHead: null, submodules: [] },
  });
  assert.equal(worktreeRequestError(clean), null);
  assert.equal(seenChanged(clean, { head: "abc123", status: "" }), false);
  assert.deepEqual(removeArgs(primary, clean, false).slice(2, 5), ["remove", "--no-delete-branch", "--foreground"]);

  const dirty = facts({ status: " M a.js\n" });
  const discard = worktreeRequest(del, dirty, lossOf(del, dirty), 1000);
  assert.deepEqual(discard.accept, { changes: true, unmerged: true, submodules: false });
  assert.equal(worktreeRequestError(discard), null);
  assert.equal(seenChanged(discard, { head: "abc123", status: " M a.js\n" }), false);
  assert.deepEqual(removeArgs(primary, discard, true).slice(3, 6), ["--delete-branch", "-f", "-D"]);

  const gone = worktreeRequest(remote, facts(), lossOf(remote, facts()), 1000);
  assert.equal(gone.seen.repo, "kit/aspen");
  assert.deepEqual([gone.action, gone.remote, gone.seen.remoteHead, gone.deleteBranch], ["delete-remote", "origin", "abc123", false]);
  assert.equal(worktreeRequestError(gone), null);

  const branchFacts = facts({ path: null, branch: "topic", status: null });
  const [branchDelete] = removal(rowsOf({ subject: { path: null, branch: "topic" }, facts: branchFacts, merged: true }));
  const branch = worktreeRequest(branchDelete, branchFacts, null, 1000);
  assert.deepEqual([branch.path, branch.deleteBranch, branch.seen.status], [null, true, null]);
  assert.equal(worktreeRequestError(branch), null);
});

test("a remove that loses submodule commits on no remote asks first, names them, and sends what the engine checks", () => {
  const lib = facts({ submodules: [{ name: "lib", ids: ["a", "b"] }] });
  const [keep, del] = removal(rowsOf({ merged: true, facts: lib }));
  assert.deepEqual([keep.label, del.label], ["Remove worktree, keep branch…", "Remove and delete branch…"]);
  const loss = lossOf(keep, lib);
  assert.deepEqual(loss, { files: [], unmerged: false, commits: 0, submodules: [{ name: "lib", ids: ["a", "b"] }] });
  const text = lossText(keep, loss, lib);
  assert.equal(text.title, "Lose 2 commits in submodule lib?");
  assert.equal(text.detail, "Worktrunk removes the folder. The branch stays. Submodule lib has 2 commits on no remote, which the remove deletes.");
  assert.equal(text.label, "Lose 2 commits in submodule lib and remove");
  const confirmed = worktreeRequest(keep, lib, loss, 1000);
  assert.deepEqual([confirmed.accept.submodules, confirmed.seen.submodules], [true, [{ name: "lib", ids: ["a", "b"] }]]);
  assert.equal(worktreeRequestError(confirmed), null);
  assert.equal(seenChanged(confirmed, { head: "abc123", status: "", submodules: lib.submodules }), false);
  assert.equal(seenChanged(confirmed, { head: "abc123", status: "", submodules: [{ name: "lib", ids: ["a", "c"] }] }), true);
  // A remove that confirmed none goes back to the popup when the engine finds some.
  const clean = worktreeRequest(keep, facts(), lossOf(keep, facts()), 1000);
  assert.equal(seenChanged(clean, { head: "abc123", status: "", submodules: [] }), false);
  assert.equal(seenChanged(clean, { head: "abc123", status: "", submodules: lib.submodules }), true);
  const branchOnly = facts({ path: null, branch: "topic", status: null, submodules: undefined });
  assert.deepEqual(worktreeRequest(del, branchOnly, null, 1000).seen.submodules, []);
  const two = [...lib.submodules, { name: "lib/vendor", ids: ["c"] }];
  assert.equal(submoduleText(two), "Submodules lib and lib/vendor have 3 commits on no remote");
  const nested = facts({ submodules: two });
  const [, unmergedDelete] = removal(rowsOf({ facts: nested }));
  const both = lossText(unmergedDelete, lossOf(unmergedDelete, nested), nested);
  assert.equal(both.title, "Delete 6 commits not in main and lose 3 commits in 2 submodules?");
});

test("Delete origin/<branch> shows only when the engine runs it: no open PR, and the remote head in main or a merged or closed PR ended there", () => {
  const remoteOff = (pr, remoteInMain) => rowsOf({ merged: true, pr, facts: facts({ remoteInMain }) }).find((r) => r.act === "delete-remote")?.off;
  const ended = (number, state, headRefOid) => ({ number, state, headRefOid, headRefName: "feat/x", isCrossRepository: false, isDraft: false, url: `u${number}` });
  const fork = { ...ended(11, "OPEN", "abc123"), isCrossRepository: true };
  const prs = (list) => pullRequests(JSON.stringify(list)).get("feat/x");
  assert.equal(prs([fork, ended(3, "OPEN", "abc123")]).number, 3, "a newer fork PR must not displace our PR");
  assert.equal(rowsOf({ pr: prs([fork]) }).some((r) => r.act === "pr"), false, "a fork cannot supply a link");
  assert.equal(remoteOff(prs([fork]), true), "PR is open", "it still blocks deletion");
  const cases = [
    [[ended(9, "MERGED", "abc123")], false],
    [[ended(9, "CLOSED", "abc123")], false],
    [[{ ...ended(9, "MERGED", "abc123"), isCrossRepository: true }], false],
    [[{ ...ended(9, "CLOSED", "abc123"), isCrossRepository: true }], false],
    [[{ ...ended(9, "CLOSED", "abc123"), isCrossRepository: undefined }], false],
    [[ended(9, "CLOSED", "abc123"), { ...ended(10, "OPEN", "abc123"), isCrossRepository: true }], false],
    [[ended(9, "MERGED", "old456")], false],
    [[ended(9, "MERGED", "abc123"), ended(12, "CLOSED", "old456")], false],
    [[], true],
    [[], false],
    [[ended(9, "MERGED", "abc123"), ended(12, "OPEN", "abc123")], true],
  ];
  for (const [list, inMain] of cases) {
    const pr = pullRequests(JSON.stringify(list)).get("feat/x") ?? null;
    const engine = remoteDeleteBlock(list, inMain, "abc123");
    assert.equal(remoteOff(pr, inMain) === undefined, engine === null, JSON.stringify({ list, inMain, engine }));
  }
  assert.equal(remoteOff(pullRequests(JSON.stringify([ended(9, "MERGED", "old456")])).get("feat/x"), false), "not merged");
});

test("a held Enter never runs or confirms an action", () => {
  for (const step of ["loss", "cleanup", "actions"]) {
    assert.equal(enters({ at: 1, count: 2, held: true, step }), false, step);
    assert.equal(enters({ at: 1, count: 2, step }), true, step);
  }
  assert.equal(enters({ at: 1, count: 2, held: true, step: "checkouts" }), true);
});

// The cleanup step of kit/aspen, as cleanupFacts reads it.
const merged = (branch, more = {}) => ({ branch, path: `${src}kit/aspen/${branch.replaceAll("/", "-")}`, head: `h-${branch}`, status: "", ...more });
const cleanupFacts = (candidates, changed = []) => ({ primary, main: "main", candidates, changed });

test("wt's prune preview gives each merged branch and its worktree, if any", () => {
  const json = JSON.stringify([
    { branch: "feat/a", path: `${src}kit/aspen/feat-a`, kind: "worktree", branch_deleted: true, reason: "ancestor of", target: "main" },
    { branch: "topic", path: null, kind: "branch_only", branch_deleted: true },
    { branch: "feat/gone", path: `${src}kit/aspen/feat-gone`, kind: "branch_only", branch_deleted: true },
    { path: "/stale", kind: "worktree" },
  ]);
  assert.deepEqual(pruneCandidates(json), [{ branch: "feat/a", path: `${src}kit/aspen/feat-a` }, { branch: "topic", path: null }, { branch: "feat/gone", path: null }]);
  assert.deepEqual(pruneCandidates("[]"), []);
  assert.throws(() => pruneCandidates("{}"));
  assert.throws(() => pruneCandidates("not json"));
});

test("a merged worktree whose submodules hold commits on no remote shows as skipped", () => {
  const rows = cleanupRows({ facts: cleanupFacts([merged("feat/a", { submodules: [{ name: "lib", ids: ["a", "b"] }] }), merged("feat/b", { submodules: [] })]) });
  assert.deepEqual(rows.map((r) => [r.prune?.branch ?? r.act, r.off]), [["feat/b", undefined], ["feat/a", "submodule lib has commits on no remote"], ["cleanup", undefined]]);
  const two = [{ name: "lib", ids: ["a", "b"] }, { name: "lib/vendor", ids: ["c"] }];
  assert.equal(cleanupRows({ facts: cleanupFacts([merged("feat/a", { submodules: two })]) })[0].off, "submodules lib and lib/vendor have commits on no remote");
});

test("a merged worktree with changes, which prune leaves out, shows as skipped", () => {
  const listed = [
    { path: primary, branch: "main", primary: true }, { path: `${src}kit/aspen/feat-a`, branch: "feat/a", primary: false },
    { path: `${src}kit/aspen/feat-d`, branch: "feat/d", primary: false }, { path: `${src}kit/aspen/feat-e`, branch: "feat/e", primary: false },
  ];
  const wt = new Map([["main", { merged: true, changes: true }], ["feat/a", { merged: true, changes: false }], ["feat/d", { merged: true, changes: true }], ["feat/e", { merged: false, changes: true }]]);
  assert.deepEqual(mergedWithChanges(listed, wt, [{ branch: "feat/a" }]), [{ branch: "feat/d", path: `${src}kit/aspen/feat-d` }]);
  assert.deepEqual(mergedWithChanges(listed, null, []), []);
});

test("the cleanup checks each merged branch that can go and skips, with why, the primary, the default branch, agents, sessions and changes", () => {
  const facts = cleanupFacts([
    merged("feat/a"), merged("topic", { path: null, status: null }), merged("main", { path: primary }), merged("feat/w"), merged("feat/b2"), merged("feat/s"), merged("feat/c", { status: " M a.js\n" }),
  ], [{ branch: "feat/d", path: `${src}kit/aspen/feat-d` }]);
  const busy = [{ path: `${src}kit/aspen/feat-w/web`, status: "working", title: "w" }, { path: `${src}kit/aspen/feat-b2`, status: "blocked", title: "b" }];
  const sessions = [{ path: `${src}kit/aspen/feat-s`, title: "idle one", status: "idle", pane: "p", space: "s" }];
  const prs = new Map([["feat/a", { number: 127, state: "MERGED" }], ["topic", { number: 3, state: "OPEN" }]]);
  const rows = choices("cleanup", { facts, sessions, busy, prs, unchecked: new Set() });
  assert.deepEqual(rows.map((r) => [r.prune?.branch ?? r.act, r.checked ?? null, r.off ?? null, r.meta ?? null, r.header ?? null]), [
    ["feat/a", true, null, "merged · PR #127", null],
    ["topic", true, null, "merged", null],
    ["main", null, "primary", null, "Skipped"],
    ["feat/w", null, "agent working", null, null],
    ["feat/b2", null, "agent blocked", null, null],
    ["feat/s", null, "session open", null, null],
    ["feat/c", null, "changes", null, null],
    ["feat/d", null, "changes", null, null],
    ["cleanup", null, null, null, null],
  ]);
  assert.equal(rows.at(-1).label, "Remove 1 worktree and 2 branches");
  assert.equal(rows.at(-1).sep, true);
  assert.equal(startAt(rows), 0);
  assert.deepEqual(cleanupRows({ facts: cleanupFacts([merged("main", { path: null, status: null })]) }).map((r) => r.off), ["default branch"], "the default branch never goes");
  assert.deepEqual(cleanupRows({ facts: cleanupFacts([merged("feat/a")]), busy: [{ path: `${src}kit/aspen/feat-a`, status: "working", title: "a" }] }).map((r) => r.off), ["agent working"]);
  assert.deepEqual(cleanupRows({ facts: null }), [], "nothing until git and wt are read");
});

test("space unchecks a branch, the run row names what it removes, and it is off with nothing checked", () => {
  const facts = cleanupFacts([merged("feat/a"), merged("feat/b")]);
  assert.equal(cleanupRows({ facts }).at(-1).label, "Remove 2 worktrees and branches");
  assert.equal(cleanupRows({ facts, unchecked: new Set(["feat/b"]) }).at(-1).label, "Remove 1 worktree and its branch");
  assert.equal(cleanupRows({ facts: cleanupFacts([merged("x", { path: null }), merged("y", { path: null })]) }).at(-1).label, "Delete 2 branches");
  const none = cleanupRows({ facts, unchecked: new Set(["feat/a", "feat/b"]) });
  assert.deepEqual([none.at(-1).off, none.slice(0, 2).map((r) => r.checked)], ["nothing checked", [false, false]]);
  assert.deepEqual(cleanupRows({ facts: cleanupFacts([merged("feat/a")]), sessions: [{ path: `${src}kit/aspen/feat-a`, title: "s", status: "idle" }] }).map((r) => r.act ?? r.off), ["session open"], "no run row with nothing ready");
});

test("the cleanup sends one request with each checked branch and what the popup saw, which the engine turns into removes with no -f or -D", () => {
  const facts = cleanupFacts([merged("feat/a"), merged("topic", { path: null, status: null }), merged("feat/b"), merged("feat/s")]);
  const sessions = [{ path: `${src}kit/aspen/feat-s`, title: "s", status: "idle" }];
  const rows = cleanupRows({ facts, sessions, unchecked: new Set(["feat/b"]) });
  const req = cleanupRequest(facts, rows, 1000);
  assert.deepEqual(req, {
    at: 1000, primary, action: "cleanup", branches: [
      { branch: "feat/a", path: `${src}kit/aspen/feat-a`, seen: { head: "h-feat/a", status: "" } },
      { branch: "topic", path: null, seen: { head: "h-topic", status: null } },
    ],
  });
  assert.equal(worktreeRequestError(req), null);
  for (const removal of cleanupRemovals(req)) {
    assert.equal(seenChanged(removal, { head: removal.seen.head, status: "" }), false);
    const args = removeArgs(primary, removal, false);
    assert.deepEqual([args.includes("--delete-branch"), args.includes("-f"), args.includes("-D")], [true, false, false]);
  }
});

test("the branch list pins Clean up N merged… only with an empty filter and something merged", () => {
  const main = { path: `${src}kit/aspen/main`, branch: "main", primary: true };
  const feat = { path: `${src}kit/aspen/feat-x`, branch: "feat/x", primary: false };
  const list = { local: [main, feat], branches: [{ branch: "topic", existing: true }, { branch: "wip", existing: true }], remote: [] };
  const rows = choices("checkouts", list, "", undefined, 2);
  assert.deepEqual(rows.slice(-2), [{ action: "branch" }, { action: "cleanup", count: 2 }]);
  assert.equal(startAt(rows), 0);
  assert.equal(choices("checkouts", list, "feat", undefined, 2).some((r) => r.action === "cleanup"), false);
  assert.equal(choices("checkouts", list, "", undefined, 0).some((r) => r.action === "cleanup"), false);
});

test("the count of the Clean up row is the number of rows that it opens", () => {
  const main = { path: primary, branch: "main", primary: true }, dirty = { path: `${src}kit/aspen/feat-d`, branch: "feat/d", primary: false };
  const local = [main, { path: `${src}kit/aspen/feat-a`, branch: "feat/a", primary: false }, dirty], list = { local, branches: [], remote: [] };
  const wt = new Map([["main", { merged: true }], ["feat/a", { merged: true }], ["feat/d", { merged: true, changes: true }], ["young", { merged: true }]]);
  const prune = [{ branch: "feat/a", path: `${src}kit/aspen/feat-a` }, { branch: "topic", path: null }];
  assert.equal(cleanupCount(list, { wt, prune }), 3);
  const facts = cleanupFacts(prune.map((c) => merged(c.branch, c)), mergedWithChanges(local, wt, prune));
  assert.equal(cleanupRows({ facts }).filter((r) => r.prune).length, 3);
  assert.deepEqual([cleanupCount(list, { wt, prune: null }), cleanupCount(null, { wt, prune })], [0, 0], "nothing before the preview is read");
  // Worktrunk leaves the ones of today out of its preview, so the cleanup can say that they are too new.
  assert.equal(mergedCount(wt, { main: "main", primary, local }), 3);
});
