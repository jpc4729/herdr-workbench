#!/usr/bin/env node
// The worktree and branch removals of the sidebar: their requests, then with real Git and wt.
import { realWt } from "../../../../support/worktrunk.mjs";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  cleanupRemovals, cleanupToast, deleteRemoteArgs, prArgs, remoteDeleteBlock, removeArgs, removeOutcome, removedToast, seenChanged,
  spacesIn, worktreeRequestError, wtError,
} from "../../../../../../herdr-app/mods/spaces/git/model/worktree.js";
import {
  GitEngine, app, context, engineRepos, itemOf, main, panelOf, space, warningIcon, withSpaces, withStandIn, working,
} from "../../../../support/hosts/spaces.mjs";
import { closingSpace, withWt } from "../../support/repo.mjs";

const { placeGroups, repoGroups } = await import("../../../../../../herdr-app/mods/spaces/list/view/menu.js");
const { openActions, worktreeCommand } = await import("../../../../../../herdr-app/mods/spaces/git/state/worktree.js");

const removal = (fields = {}) => ({
  at: 1, primary: "/r", branch: "feat/x", path: "/r-x", action: "remove", deleteBranch: false, remote: "origin",
  accept: { changes: false, unmerged: false }, seen: { head: "a1", status: "" }, ...fields,
});

test("a worktree request with a name that a command could read as an option, or without what the popup saw, is refused", () => {
  assert.equal(worktreeRequestError(removal()), null);
  assert.equal(worktreeRequestError(removal({ path: null, deleteBranch: true, seen: { head: "a1" } })), null);
  assert.equal(worktreeRequestError(removal({ action: "delete-remote", path: null, seen: { remoteHead: "a1" } })), "no GitHub repository seen");
  assert.equal(worktreeRequestError(removal({ action: "delete-remote", path: null, seen: { remoteHead: "a1", repo: "kit/aspen" } })), null);
  for (const [fields, why] of [
    [{ branch: "-D" }, "not a branch name"], [{ branch: "--yes" }, "not a branch name"], [{ branch: "a..b" }, "not a branch name"], [{ branch: "x y" }, "not a branch name"],
    [{ action: "prune" }, "unknown action"], [{ primary: "r" }, "no primary checkout"], [{ path: "../x" }, "not a folder"], [{ path: "/r/../x" }, "not a folder"],
    [{ path: null }, "nothing to remove"], [{ seen: { head: "a1" } }, "no status seen"], [{ seen: { status: "" } }, "no commit seen"],
    [{ action: "delete-remote", remote: "--all", seen: { remoteHead: "a1" } }, "not a remote name"], [{ action: "delete-remote" }, "no remote commit seen"],
  ]) assert.equal(worktreeRequestError(removal(fields)), why, JSON.stringify(fields));
  assert.equal(worktreeRequestError(null), "no request");
});

// A cleanup request of the popup: one merged worktree and one branch with none.
const cleanup = (branches = [{ branch: "feat/x", path: "/r-x", seen: { head: "a1", status: "" } }, { branch: "topic", path: null, seen: { head: "b2", status: null } }]) =>
  ({ at: 1, primary: "/r", action: "cleanup", branches });

test("a cleanup's remove request deletes its branch with no -f or -D, and is checked as a remove is", () => {
  const smuggled = cleanup([{ branch: "feat/x", path: "/r-x", seen: { head: "a1", status: " M f\n" }, accept: { changes: true, unmerged: true }, deleteBranch: false }]);
  const [only] = cleanupRemovals(smuggled);
  assert.deepEqual(removeArgs("/r", only, true), ["-C", "/r", "remove", "--delete-branch", "--foreground", "--format", "json", "--", "/r-x"], "a branch's own accept never reaches wt");
  assert.equal(worktreeRequestError(cleanup()), null);
  for (const [req, why] of [
    [{ ...cleanup(), primary: "r" }, "no primary checkout"],
    [cleanup([]), "no branches"], [{ ...cleanup(), branches: "feat/x" }, "no branches"],
    [cleanup([{ branch: "-D", path: null, seen: { head: "a1" } }]), "not a branch name"],
    [cleanup([{ branch: "feat/x", path: "../x", seen: { head: "a1", status: "" } }]), "not a folder"],
    [cleanup([{ branch: "feat/x", path: "/r-x", seen: { head: "a1" } }]), "no status seen"],
    [cleanup([{ branch: "feat/x", path: null }]), "no commit seen"],
    [cleanup([null]), "not a branch name"],
  ]) assert.equal(worktreeRequestError(req), why, JSON.stringify(req));
});

test("a cleanup's toast names a branch that wt kept after it removed the worktree", () => {
  assert.deepEqual(cleanupToast([{ branch: "feat/a", path: "/r-a", outcome: "retained_unmerged" }]),
    { title: "Removed 1 worktree, kept 1", body: "Kept feat/a: its worktree is removed, Worktrunk says unmerged", level: "warning" });
});

test("wt removes with -f only for changes the request accepts and -D only for an unmerged branch it accepts, never with --yes or --no-hooks", () => {
  const tail = ["--foreground", "--format", "json", "--"];
  assert.deepEqual(removeArgs("/r", removal(), true), ["-C", "/r", "remove", "--no-delete-branch", ...tail, "/r-x"], "changes without accept.changes take no -f");
  assert.deepEqual(removeArgs("/r", removal({ accept: { changes: true, unmerged: true } }), false), ["-C", "/r", "remove", "--no-delete-branch", ...tail, "/r-x"], "no -f without changes, no -D while the branch stays");
  assert.deepEqual(removeArgs("/r", removal({ deleteBranch: true, accept: { changes: true, unmerged: true } }), true), ["-C", "/r", "remove", "--delete-branch", "-f", "-D", ...tail, "/r-x"]);
  assert.deepEqual(removeArgs("/r", removal({ path: null, deleteBranch: true, accept: { changes: "yes", unmerged: 1 } }), true), ["-C", "/r", "remove", "--delete-branch", ...tail, "feat/x"], "only true accepts");
  assert.deepEqual(deleteRemoteArgs(false, "origin", "feat/x", "a1").slice(0, 2), ["-c", "core.sshCommand=ssh -o BatchMode=yes"]);
});

test("a request runs only while the engine's fresh read matches what the popup showed and accepts its changes", () => {
  assert.equal(seenChanged(removal(), { head: "a1", status: "" }), false);
  assert.equal(seenChanged(removal(), { head: "b2", status: "" }), true, "a moved head");
  assert.equal(seenChanged(removal(), { head: "", status: "" }), true, "a deleted branch");
  assert.equal(seenChanged(removal(), { head: "a1", status: " M f\n" }), true, "new changes");
  assert.equal(seenChanged(removal({ seen: { head: "a1", status: " M f\n" } }), { head: "a1", status: " M f\n" }), true, "changes that accept.changes does not name");
  assert.equal(seenChanged(removal({ seen: { head: "a1", status: " M f" }, accept: { changes: true } }), { head: "a1", status: " M f\n" }), false);
  assert.equal(seenChanged(removal({ seen: { head: "a1", status: " M f" }, accept: { changes: true } }), { head: "a1", status: " M f\n?? g\n" }), true, "more changes than accepted");
  const seen = { head: "a1", status: "", submodules: [{ name: "lib", ids: ["abc"] }] };
  const approved = removal({ seen, accept: { submodules: true } });
  assert.equal(seenChanged(removal(), seen), true, "a submodule commit on no remote that the popup did not show");
  assert.equal(seenChanged(removal({ seen }), seen), true, "one that accept.submodules does not name");
  assert.equal(seenChanged(approved, { ...seen, submodules: [{ name: "lib", ids: ["def"] }] }), true, "same submodule and count with another commit");
  assert.equal(seenChanged(approved, { ...seen, submodules: [...seen.submodules, { name: "web", ids: ["def"] }] }), true, "more than accepted");
  assert.equal(worktreeRequestError(removal({ seen: { head: "a1", status: "", submodules: "lib" } })), "no submodules seen");
  for (const invalid of ["lib", { name: "lib" }, { name: "lib", ids: [] }, { name: "lib", ids: [1] }]) {
    assert.equal(worktreeRequestError(removal({ seen: { ...seen, submodules: [invalid] } })), "no submodules seen");
  }
  const remote = removal({ action: "delete-remote", seen: { remoteHead: "a1" } });
  assert.equal(seenChanged(remote, { remoteHead: "a1" }), false);
  assert.equal(seenChanged(remote, { remoteHead: "b2" }), true);
  assert.equal(seenChanged(remote, { remoteHead: "" }), true);
});

test("an unmerged remote branch goes only when a merged or closed PR of its own repository ends at its commit", () => {
  const sameRepo = { number: 3, state: "CLOSED", headRefOid: "a1", isCrossRepository: false };
  for (const state of ["CLOSED", "MERGED"]) {
    assert.equal(remoteDeleteBlock([{ ...sameRepo, state, isCrossRepository: true }], false, "a1"), "it is not merged and has no closed PR at its commit", "a fork cannot authorize deletion");
    assert.equal(remoteDeleteBlock([{ number: 3, state, headRefOid: "a1" }], false, "a1"), "it is not merged and has no closed PR at its commit", "the head repository must be known");
    assert.equal(remoteDeleteBlock([{ ...sameRepo, state }], false, "a1"), null);
  }
  assert.deepEqual(prArgs("feat/x", "kit/aspen"), ["pr", "list", "--head", "feat/x", "--state", "all", "--json", "number,state,headRefOid,isCrossRepository", "--limit", "100", "--repo", "github.com/kit/aspen"]);
  assert.equal(remoteDeleteBlock([{ ...sameRepo, state: "MERGED", headRefOid: "old" }], false, "a1"), "it is not merged and has no closed PR at its commit", "a reused branch name: the PR ended at an older commit");
  assert.equal(remoteDeleteBlock([{ ...sameRepo, headRefOid: undefined }], false, "a1"), "it is not merged and has no closed PR at its commit", "a PR without its head commit is not sure");
  assert.equal(remoteDeleteBlock([sameRepo, { ...sameRepo, number: 4, state: "OPEN" }], true, "a1"), "PR #4 is open");
});

test("unreadable wt output has no outcome, a branch that wt kept is a warning, and wt's error line is its reason", () => {
  assert.equal(removeOutcome("not json"), null);
  assert.deepEqual(removedToast(removal({ deleteBranch: true }), "deleted"), { title: "Removed feat/x and its branch", level: "success" });
  assert.equal(removedToast(removal({ path: null, deleteBranch: true }), "retained_unmerged").level, "warning");
  assert.equal(wtError({ stderr: "▲ x\n✗ Cannot remove worktree: feat/z has uncommitted changes\n  ?? u\n", stdout: "" }), "Cannot remove worktree: feat/z has uncommitted changes");
});

test("a remove closes the spaces whose terminals are all in the worktree, and none when one also has a terminal elsewhere", () => {
  const sp = [
    { id: "s1", name: "Fix", machine: null, tabs: [{ id: "s1-t" }] },
    { id: "s2", name: "Other", machine: null, tabs: [{ id: "s2-t" }] },
    { id: "s3", name: "Far", machine: "box", tabs: [{ id: "s3-t" }] },
  ];
  const ps = [
    { tab: "s1-t", terminal: "t1", cwd: "/r-x" }, { tab: "s1-t", terminal: "t2", cwd: "/r-x/web" }, { tab: "s1-t", terminal: null, cwd: null },
    { tab: "s2-t", terminal: "t3", cwd: "/r-xy" }, { tab: "s3-t", terminal: "t4", cwd: "/r-x" },
  ];
  assert.deepEqual(spacesIn(sp, ps, "/r-x"), { close: [{ id: "s1", terminals: ["t1", "t2"] }], blocker: null });
  assert.deepEqual(spacesIn(sp, [...ps, { tab: "s1-t", terminal: "t5", cwd: "/r" }], "/r-x"), { close: [], blocker: { space: "Fix", cwd: "/r" } });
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
  assert.deepEqual(notes(), [["Cannot delete feat/x: it is checked out in ~/feat-x", "warning"], ["Deleted branch feat/x", "success"]]);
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
  assert.deepEqual(app.notes.at(-1).body, "Claude Code, “Fix”, is working", "the warning names each agent");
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
  assert.deepEqual([app.runs, existsSync(path), app.notes.at(-1).title], [[], true, "Cannot remove feat-x: an agent works or waits there"], "an agent whose live folder is in the worktree refuses, though its row is elsewhere");
  view.items = [];
  const seen = removal("feat/x", path);
  commit(path, "moved");
  await run(seen);
  engine.net.set(engine.git.get(a).common, { op: "fetch", path: a });
  await run(removal("feat/x", path));
  engine.net.delete(engine.git.get(a).common);
  assert.deepEqual(notes(), [
    ["Cannot remove a: it is the primary checkout", "warning"],
    ["Cannot delete origin/main: it is the default branch", "warning"],
    ["Cannot remove feat-x: an agent works or waits there", "warning"],
    ["Cannot remove feat-x: an agent works or waits there", "warning"],
    ["Cannot remove feat-x: an agent works or waits there", "warning"],
    ["feat-x changed. Check it again.", "warning"],
    ["Cannot remove feat-x: another Git operation runs in this repo", "warning"],
  ]);
  assert.equal(existsSync(path), true);
  assert.deepEqual(logged(), []);
});

await withWt("a remove closes the idle spaces there first, and refuses while one also has a terminal elsewhere or they don't stop", async ({ a, worktree, removal, notes, run }) => {
  const path = worktree("feat/x");
  const idle = space("Idle", [[{ cwd: path }, { cwd: join(path, "web") }]]);
  const vim = space("Vim", [[{ cwd: path, program: { name: "Vim" } }]]);
  const mixed = space("Mixed", [[{ cwd: path }, { cwd: a }]]);
  for (const other of [mixed, vim]) await withSpaces([idle, other], [], () => run(removal("feat/x", path)));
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
    ["Cannot remove feat-x: its space Mixed also has a terminal in ~/a", "warning"],
    ["Cannot remove feat-x: a program runs there", "warning"],
    ["Cannot remove feat-x: its sessions haven't stopped yet", "warning"],
    ["Removed feat-x · branch kept", "success"],
  ]);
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
  assert.deepEqual(app.notes.map((n) => [n.title, n.body]), [["Cannot remove feat-h: it is locked", "on a disk"]]);
  git(a, ["worktree", "unlock", path]);
  removeHook(a, git);
  await withSpaces([idle], [], () => run(removal("feat/h", path)));
  assert.equal(existsSync(path), true);
  assert.deepEqual(app.runs, [], "no space closes");
  assert.deepEqual(logged(), [], "wt never ran");
  const note = app.notes.at(-1);
  assert.deepEqual([note.title, note.level], ["Cannot remove feat-h: a project hook needs approval", "warning"]);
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
  assert.deepEqual([note.title, note.level], ["Cannot remove feat-h", "error"]);
  assert.match(note.action.name, /^workbench-spaces\.worktree-actions-/, "even a clean worktree can gain unpushed submodule commits before retry");
  assert.equal(note.action.args, undefined);
  commit(path, "unmerged");
  write(path, "dirty");
  await run(removal("feat/h", path, { deleteBranch: true, accept: { changes: true, unmerged: true } }));
  assert.equal(existsSync(path), true);
  note = app.notes.at(-1);
  assert.deepEqual([note.title, note.body, note.action.args], ["Cannot remove feat-h", "A project hook needs approval. Click to confirm the removal again.", undefined]);
  assert.match(note.action.name, /^workbench-spaces\.worktree-actions-/);
  worktreeCommand(engine, note.action.name.slice("workbench-spaces.".length), cx);
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: path, branch: "feat/h" }], "the popup opens at that worktree's actions, to confirm again on fresh facts");
  assert.equal(logged().filter((l) => l.argv.includes("-f") && l.argv.includes("-D")).length, 1, "wt got them, the toast never does");
});

await withWt("only the named copy takes a worktree request, once, and not after its window", async ({ git, a, engine, cx, worktree, removal, notes }) => {
  const path = worktree("feat/x");
  const other = new GitEngine(() => ({ items: [], shown: null }), () => {}, () => {}, () => {});
  const key = `workbench-spaces.worktree-${engine.questions.copyId}`;
  app.requests[key] = removal("feat/x", path);
  worktreeCommand(other, `worktree-${engine.questions.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "another copy leaves it alone");
  app.requests[key] = removal("feat/x", path, { at: Date.now() - 61_000 });
  worktreeCommand(engine, `worktree-${engine.questions.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "an expired request runs nothing");
  assert.equal(app.requests[key], null, "an expired request is consumed");
  app.requests[key] = removal("feat/x", path, { at: Date.now() + 61_000 });
  worktreeCommand(engine, `worktree-${engine.questions.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(path), true, "a future timestamp cannot authorize removal or block a later request");
  app.requests[key] = removal("feat/x", path);
  const second = `workbench-spaces.worktree-${other.copyId}`;
  app.requests[second] = removal("feat/y", worktree("feat/y"));
  worktreeCommand(engine, `worktree-${engine.questions.copyId}`, cx);
  await cx.settle();
  assert.equal(existsSync(app.requests[second].path), true, "a second popup cannot replace the first request");
  assert.equal(app.requests[key], null);
  git(a, ["worktree", "add", "-q", path, "feat/x"]);
  worktreeCommand(engine, `worktree-${engine.questions.copyId}`, cx);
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
    "Removed feat/done and topic\nKept feat/busy: an agent works or waits there\nKept feat/open: a session is open there\nKept feat/moved: it changed since the list showed\nKept main: it is the primary checkout",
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
  assert.deepEqual(notes(), [["Cannot clean up merged worktrees: another Git operation runs in this repo", "warning"], ["Cannot clean up merged worktrees: no branches", "warning"]]);
});

await test("Clean up merged worktrees… opens the popup at the cleanup of the shown checkout's repo, or of a repo row, and warns outside git", () => engineRepos(async ({ a, dir, git, engine, cx, view }) => {
  const linked = join(dir, "feat-x");
  git(a, ["worktree", "add", "-q", "-b", "feat/x", linked]);
  mkdirSync(join(linked, "web"));
  for (const item of [working(join(linked, "web")), working(dir), null]) {
    Object.assign(view, { items: item ? [item] : [], shown: item?.place.entries[0] });
    worktreeCommand(engine, "worktree-cleanup", cx);
    await cx.settle();
  }
  assert.deepEqual(app.starts, [{ step: "cleanup", repo: null, path: a }]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [
    ["Cannot clean up merged worktrees in main: this folder is not in a Git repo", "warning"],
    ["No checkout shown", "info"],
  ]);
  const panel = panelOf();
  const starts = [];
  panel.openStart = (props) => starts.push(props);
  itemOf(repoGroups(panel, { key: "kit/aspen", path: main }, false), "cleanup").run(cx);
  assert.deepEqual(starts, [{ step: "cleanup", repo: "kit/aspen", path: main }]);
}));

await test("Resume a session… opens the search popup with a filter for the repo, the checkout or the folder", () => {
  const panel = panelOf(), opened = [], cx = context();
  panel.showOverlay = (spec) => opened.push([spec.mod, spec.props]);
  itemOf(repoGroups(panel, { key: "kit/aspen", path: main }, false), "resume").run(cx);
  for (const path of [main, "/tmp/other", "/tmp/my notes"]) itemOf(placeGroups(panel, { path, entries: [] }, null, null, null), "resume").run(cx);
  assert.deepEqual(opened, ["kit/aspen/", "kit/aspen/main/", "/tmp/other/", '"/tmp/my notes/"'].map((folder) =>
    ["workbench-start", { step: "search", recent: true, query: `repo:${folder} ` }]));
});

await test("Remove worktree… opens the popup at a linked worktree's actions and warns on the primary or a folder outside git", () => engineRepos(async ({ a, dir, git, engine, cx }) => {
  const linked = join(dir, "feat-x");
  git(a, ["worktree", "add", "-q", "-b", "feat/x", linked]);
  mkdirSync(join(linked, "web"));
  await openActions(engine, join(linked, "web"));
  await openActions(engine, a);
  await openActions(engine, dir);
  await cx.settle();
  assert.deepEqual(app.starts, [{ step: "actions", repo: null, path: a, worktree: linked }]);
  assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [
    ["Cannot remove a: it is the primary checkout", "warning"],
    [`Cannot remove ${dir.split("/").pop()}: this folder is not in a Git repo`, "warning"],
  ]);
}));

await test("worktree notification actions are bounded, one-shot and expire even between timer ticks", async () => {
  const opened = [], engine = new GitEngine(null, null, (props) => opened.push(props.branch)), cx = context();
  const commands = Array.from({ length: 100 }, (_, i) => `worktree-actions-${i}`);
  for (const command of commands) engine.questions.remember(command, { step: "actions", branch: command });
  worktreeCommand(engine, commands[0], cx);
  worktreeCommand(engine, commands.at(-1), cx);
  worktreeCommand(engine, commands.at(-1), cx);
  const now = Date.now;
  try {
    Date.now = () => now() + 61_000;
    worktreeCommand(engine, commands.at(-2), cx);
  } finally {
    Date.now = now;
  }
  assert.deepEqual(opened, ["worktree-actions-99"]);
});
