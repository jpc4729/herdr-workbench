#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  build, pinnedRepos, reorder, moves, counts, nextWaiting, sessionsIn, sessionCounts, waitingIn, savedSessions, liveSessionKey, resumeArgs, placeAt,
  startContext,
} from "../../herdr-app/mods/repo-spaces/model.js";
import { readyRows } from "../../herdr-app/shared/live.js";
import {
  sidebarLayout, rowLanes, placeKind, factsPath, countTip, placeLabel, menuHeader, repoMenu, remoteMenu, sessionMenu, kidMenu, savedMenu,
  checkoutMenu, MENU_WIDTH, checkoutItems, menuRows, checkoutParts, gitActions, withActions,
} from "../../herdr-app/mods/repo-spaces/menus.js";
import { srcRepo } from "../../herdr-app/shared/git-state.js";
import { orderedRows } from "../../herdr-app/mods/repo-spaces/outline.js";
import {
  liveSessions, trackSessions, toolTerminals, sessionIds, SESSION_IDS, closedRow as matchClosed, closedRecord, keptClosed, addClosed, closedIn,
  closedItems, withClosed, CLOSED_HEADER,
} from "../../herdr-app/mods/repo-spaces/closed.js";
import {
  worktreeRequestError, seenChanged, removeArgs, deleteRemoteArgs, prArgs, remoteDeleteBlock, removeOutcome, removedToast, wtError, spacesIn,
  cleanupRemovals, cleanupToast,
} from "../../herdr-app/mods/repo-spaces/worktree.js";
import {
  home, root, appDir, src, bin, aspen, main, space, agent, sidebar, run, cases, test, warningIcon, app, storage, SessionHistory, RepoSpaces,
  context, withStandIn, testAsync, panelOf, nodes, getRow, frameContext,
} from "./support/repo-spaces-host.mjs";

const setup = `${src}kit/setup/main`;

const titles = (items) => items.flatMap(({ group, place }) =>
  (group?.places ?? [place]).map((x) => [group?.label ?? null, x.label, x.entries.map((e) => e.title)]));

test("a checkout under src has an owner and repo key", () => {
  assert.equal(srcRepo(`${aspen}/feat-x`, appDir), "kit/aspen");
  assert.equal(srcRepo(`${home}/.dotfiles`, appDir), null);
});

test("counts read in words in the tooltip and as ↑n ↓m in the menu caption", () => {
  const git = { branch: "main", upstream: "origin/main", gone: false, behind: 3, ahead: 1 };
  assert.equal(countTip(git), "1 commit to push to origin/main, 3 commits to pull, as of the last fetch");
  assert.equal(countTip({ ...git, ahead: 0 }), "3 commits to pull from origin/main, as of the last fetch");
  assert.equal(menuHeader(git, null), "main → origin/main · ↑1 ↓3");
});

const labels = (items) => items.map((item) => item?.[1] ?? "|");

function assertSpacesIcon(path) {
  assert.match(path, /^mods\/workbench-spaces\/icons\/[^/]+\.svg$/);
  assert.ok(existsSync(new URL(`../../herdr-app/${path.replace("workbench-spaces", "repo-spaces")}`, import.meta.url)), path);
}

test("each row kind's menu has its items in order", () => {
  assert.equal(MENU_WIDTH, 260);
  assert.deepEqual(labels(repoMenu({ pinned: false })), ["New session in a checkout…", "New worktree…", "Clean up merged…", "|", "Fetch all remotes", "|", "Copy repo path", "|", "Pin repo", "|", "Open git settings…"]);
  assert.deepEqual(labels(repoMenu({ pinned: true }))[8], "Unpin repo");
  assert.deepEqual(labels(remoteMenu({ machine: "studio", path: "/w" })), ["New or saved session…", "Terminal on studio", "|", "Copy path"]);
  assert.deepEqual(labels(sessionMenu({ kids: 0, herdOpen: true })), ["Show", "Rename space…", "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 2, herdOpen: true })), ["Show", "Rename space…", "Hide sub-agents", "|", "Close space"]);
  assert.deepEqual(labels(sessionMenu({ kids: 2, herdOpen: false }))[2], "Show sub-agents");
  assert.deepEqual(labels(kidMenu({ kept: false })), ["Show", "Peek"]);
  assert.deepEqual(labels(kidMenu({ kept: true })), ["Show", "Peek", "Send back to parent"]);
  assert.deepEqual(labels(savedMenu({ claude: true })), ["Resume in a new space", "Continue in another profile…", "|", "Copy session ID"]);
  assert.deepEqual(labels(savedMenu({ claude: false })), ["Resume in a new space", "|", "Copy session ID"]);
  const git = { conflict: null };
  const primary = { conflict: null, gitDir: "/r/.git", common: "/r/.git" };
  for (const items of [checkoutMenu(null), checkoutMenu(git), checkoutMenu(primary)]) {
    assert.equal(items.some((item) => item?.[1].startsWith("Remove")), false, "a folder outside git or the primary checkout has no Remove worktree…");
  }
  const linked = checkoutMenu({ conflict: null, gitDir: "/r/.git/worktrees/feat-x", common: "/r/.git" });
  assert.deepEqual(linked.slice(-2), [null, ["remove", "Remove worktree…", "mods/workbench-spaces/icons/trash-2.svg"]], "a linked worktree's menu ends with Remove worktree…");
  for (const items of [repoMenu({ pinned: false }), sessionMenu({ kids: 1, herdOpen: true }), kidMenu({ kept: true }), savedMenu({ claude: true }), linked]) {
    for (const [, label, icon] of items.filter(Boolean)) {
      assert.match(icon, /^mods\/.+\.svg$/, `${label} has an icon`);
      if (!icon.startsWith("mods/workspace-chrome/")) assertSpacesIcon(icon);
    }
  }
});

test("a checkout's menu ends its stash group with Abort while a merge or rebase is stopped", () => {
  const stopped = checkoutMenu({ conflict: { op: "merge", files: 1 } });
  assert.deepEqual(labels(stopped).slice(11, 15), ["Stash changes", "Pop stash", "Abort merge", "|"]);
  assert.equal(stopped[13][0], "abort");
  assert.equal(labels(checkoutMenu({ conflict: { op: "rebase", files: 1 } }))[13], "Abort rebase");
});

test("a checkout's menu keeps each item that is off, with its reason at its right, where the arrows reach it", () => {
  const git = {
    branch: "main", upstream: "origin/main", gone: false, behind: 0, ahead: 0, detached: false, conflict: null, common: "/r/.git", gitDir: "/r/.git",
    pushTarget: { remote: "origin", remoteRef: "refs/heads/main", commit: "c1" },
  };
  const acts = gitActions({ git, config: { ffOnly: false }, net: null, busy: null, path: "/r", repo: "kit/r", facts: { dirty: false, stash: "" }, fetchedAgo: null });
  const rows = menuRows(checkoutItems(git, acts, true));
  assert.deepEqual(rows.map((row) => row && row.key), [
    "new", "terminal", "saved", null, "finish", "code", "fetch", "pull", "push", "sync", null, "stash", "pop", null, "copy-path", "copy-name", null, "output", "settings",
  ]);
  assert.deepEqual(rows.filter(Boolean).map((row) => [row.stop, row.said]), [
    [0, "New session…"], [1, "Terminal here"], [2, "Saved sessions, on"],
    [3, "Commit changes…"], [4, "Open in VS Code"], [5, "Fetch all remotes"], [6, "Pull"], [7, "Push, nothing to push"], [8, "Sync"],
    [9, "Stash changes, clean"], [10, "Pop stash, no stash"],
    [11, "Copy path"], [12, "Copy name"], [13, "Show git output"], [14, "Open git settings…"],
  ]);
  const pop = rows.find((row) => row?.key === "pop");
  assert.deepEqual([pop.action.enabled, pop.action.hint], [false, "no stash"], "an item that is off shows its reason as its meta");
  assert.equal(rows.find((row) => row?.key === "saved").action.hint, "✓");
  const folder = menuRows(checkoutItems(null, null, false));
  assert.deepEqual(folder.map((row) => row && [row.key, row.said, row.action.enabled]), [
    ["new", "New session…", true], ["terminal", "Terminal here", true], ["saved", "Saved sessions", true], null,
    ["copy-path", "Copy path", true], ["copy-name", "Copy name", true],
  ]);
});

test("pane navigation can give the sidebar the keyboard", () => {
  const mod = JSON.parse(readFileSync(new URL("../../herdr-app/mods/repo-spaces/mod.json", import.meta.url), "utf8"));
  assert.equal(mod.focusable, true);
});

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

test("a checkout with changes to tracked files shows the pencil after its counts, and says so", () => {
  const git = { branch: "main", upstream: "origin/main", gone: false, behind: 3, ahead: 1, dirty: true };
  assert.deepEqual(checkoutParts(git, false), ["counts", "changes"]);
  assert.deepEqual(checkoutParts(git, true), ["alert", "counts", "changes"]);
  assert.deepEqual(checkoutParts({ ...git, dirty: false }, false), ["counts"]);
  assert.deepEqual(checkoutParts({ ...git, ahead: 0, behind: 0, dirty: null }, false), [], "no pencil while the read failed");
  assert.deepEqual(rowLanes("checkout", { inline: true, parts: ["herd", ...checkoutParts(git, false)] }).status, ["counts", "changes", "herd"]);
  assert.equal(placeLabel("main", "main", git), "main, 1 to push, 3 to pull, uncommitted changes");
});

test("a row's kind follows its machine, folder and git", () => {
  assert.equal(placeKind({ machine: "studio", path: "/w" }, null), "remote");
  assert.equal(placeKind({ machine: "studio", path: null }, null), "space");
  assert.equal(placeKind({ machine: "", path: null }, null), "space");
  assert.equal(placeKind({ machine: "", path: "/w" }, { branch: "main" }), "checkout");
  assert.equal(placeKind({ machine: "", path: "/w" }, null), "folder");
  assert.equal(placeKind({ machine: "", path: "/w" }, undefined), "folder");
});

test("a place row's menu loads Stash and Pop facts unless its folder is outside git", () => {
  const x = { path: "/w" };
  assert.equal(factsPath(x, null), null, "a folder outside git loads none");
  assert.equal(factsPath(x, undefined), "/w", "a checkout not read yet loads them, for when its read lands");
  assert.equal(factsPath(x, { branch: "main" }), "/w");
});

test("the popup gets each session in a local folder and each working or blocked agent there", () => {
  const { items } = sidebar([
    agent("Lead", main, { status: "working" }),
    agent("Idle", `${aspen}/feat-x`, { branch: "feat/x", status: "idle" }),
    agent("Far", main, { machine: "box", status: "working" }),
    space("e", [], { name: "empty" }),
  ], [{ address: "K", parent: "Lead-t0", state: "live", name: "worker", status: "error" }]);
  assert.deepEqual(startContext(items), {
    sessions: [
      { path: main, title: "Lead", status: "working", pane: "Lead-p0", space: "Lead" },
      { path: `${aspen}/feat-x`, title: "Idle", status: "idle", pane: "Idle-p0", space: "Idle" },
    ],
    busy: [{ path: main, cwd: main, status: "working", title: "Lead" }, { path: main, cwd: null, status: "blocked", title: "worker" }],
  });
  assert.deepEqual(startContext([]), { sessions: [], busy: [] });
});

// A Claude session in its own space, in `terminal`.
const claudeIn = (id, cwd, terminal, props = {}) =>
  space(id, [[{ cwd, branch: "main", title: id, agent: true, terminal, program: { agent: true, key: "claude", name: "Claude Code" } }]], props);

const feat = `${aspen}/feat-x`;
const DAY = 24 * 60 * 60_000;

// A recently closed record of the session `id`, closed at `at`.
const closedRec = (id, at, { repo = "kit/aspen", path = main } = {}) => ({
  id, kind: "r", target: `${root}/accounts/claude-default/.claude/projects/x/${id}.jsonl`, tool: "claude", profile: "claude-default",
  title: id, folder: path, path, repo, checkout: path.split("/").pop(), at,
});

// A Codex session in its own space, in `terminal`.
const codexIn = (id, cwd, terminal, props = {}) =>
  space(id, [[{ cwd, branch: "main", title: id, agent: true, terminal, program: { agent: true, key: "codex", name: "Codex" } }]], props);

test("a session closes when its terminal runs its agent in no space, not when it moves to another space", () => {
  const agy = space("Plan", [[{ cwd: main, title: "Plan", agent: true, terminal: "t3", program: { agent: true, key: "antigravity", name: "Antigravity" } }]]);
  const first = liveSessions(run([claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2"), agy, agent("Other", main)]), new Map([["t2", 500]]));
  assert.deepEqual([...first.values()], [
    { terminal: "t1", tool: "claude", title: "Fix", cwd: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", activeAt: null },
    { terminal: "t2", tool: "codex", title: "Audit", cwd: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", activeAt: 500 },
    { terminal: "t3", tool: "agy", title: "Plan", cwd: main, path: main, repo: "kit/aspen", checkout: "main", activeAt: null },
  ], "only local Claude, Codex and agy sessions are followed, each with when its state last changed");
  assert.equal(liveSessions(run([claudeIn("Far", "/w", "t9", { machine: "studio" })])).size, 0, "a remote one is not followed");
  let { tracked } = trackSessions(null, first);
  Object.assign(tracked.get("t1"), { id: "s1", home: `${root}/accounts/claude-default/.claude`, folder: feat, idAt: 150 });
  ({ tracked } = trackSessions(tracked, liveSessions(run([claudeIn("Elsewhere", feat, "t1")]))));
  assert.deepEqual([tracked.get("t1").id, tracked.get("t1").folder, tracked.get("t1").idAt], ["s1", feat, 150], "and its session ID and folder");
  const replacement = trackSessions(tracked, liveSessions(run([codexIn("Audit", feat, "t1")]))).tracked.get("t1");
  assert.deepEqual([replacement.id, replacement.folder, replacement.idAt], [null, null, null], "a different tool in that shell starts with no ID");
  assert.deepEqual(trackSessions(tracked, liveSessions(run([space("Fix", [[{ cwd: feat, terminal: "t1" }]])]))).gone.map((s) => [s.terminal, s.id]), [["t1", "s1"]], "its agent exited, its shell stays");
});

test("a Claude's session ID is read again after each change of its state, as after a /clear", () => {
  const live = (at) => liveSessions(run([claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2")]), new Map([["t1", at], ["t2", at]]));
  let { tracked } = trackSessions(null, live(100));
  Object.assign(tracked.get("t1"), { id: "s1", idAt: 150 });
  Object.assign(tracked.get("t2"), { id: "c1", profile: "codex-work" });
  ({ tracked } = trackSessions(tracked, live(100)));
  assert.deepEqual([...tracked.values()].map((s) => [s.id, s.idAt, s.profile]), [["s1", 150, null], ["c1", null, "codex-work"]], "no change, no read");
  ({ tracked } = trackSessions(tracked, live(200)));
  for (const s of tracked.values()) {
    assert.deepEqual([s.id, s.profile, s.idAt, s.activeAt], [null, null, null, 200], "a new state needs a new identity");
  }
});

test("session IDs come only from Claude metadata, never resume arguments", () => {
  const ids = sessionIds([
    `t1\targv\tclaude\t--resume\told`, `t1\tclaude\t${root}/accounts/claude-regular/.claude\ts1\t${feat}\tclaude-regular`, `t2\tclaude\t${root}/accounts/claude-default/.claude\t\t${feat}\tclaude-default`, "t3\tclaude\tnot-a-home\ts3\t/w",
    "t4\targv\tcodex\t--no-daemon\tresume\tc1", "t5\targv\t/opt/bin/agy\t--conversation\ta1", "t6\targv\tcodex\t--no-daemon", "t7\targv\tcodex\tresume\t--last", "short", "",
  ].join("\n"));
  assert.deepEqual([...ids], [
    ["t1", { id: "s1", home: `${root}/accounts/claude-regular/.claude`, folder: feat, profile: "claude-regular" }],
  ]);
});

const closedRow = (listing, ...args) => matchClosed(savedSessions(listing, Infinity), ...args);

test("a closed Claude session is kept as the saved session workbench lists in its own Claude home", () => {
  const older = Array.from({ length: 11 }, (_, i) => `r\t${root}/accounts/claude-default/.claude/projects/x/o${i}.jsonl\tclaude\tclaude-default\t1h\t${feat}\tOld ${i}`);
  const others = [`x\ts1\tcodex\tcodex-default\t1m\t${feat}\tA Codex thread`, `r\t${root}/accounts/claude-default/.claude/projects/x/s1.jsonl\tclaude\tclaude-default\t1m\t${feat}\tIn another home`];
  const own = `r\t${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl\tclaude\tclaude-regular\t1m\t${feat}\t`;
  const snap = { id: "s1", tool: "claude", home: `${root}/accounts/claude-regular/.claude`, folder: feat, title: "Fix login", path: feat, repo: "kit/aspen", checkout: "feat-x" };
  assert.equal(closedRow([...older, ...others].join("\n"), snap), null, "not while workbench does not list it, as while it runs");
  assert.equal(closedRow(`r\t${root}/accounts/claude-default/.claude/projects/x/n.jsonl\tclaude\tclaude-default\t0m\t${feat}\tNew`, { ...snap, id: null }), null, "a Claude without its ID is never guessed");
  assert.equal(closedRow([...older, ...others, own.replace("\t1m\t", "\t10m\t")].join("\n"), snap)?.target, `${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl`, "one idle for 10 minutes before it closed");
  const row = closedRow([...older, ...others, own].join("\n"), snap);
  const record = closedRecord(row, snap, 1000);
  assert.deepEqual(record, {
    id: "s1", kind: "r", target: `${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl`, tool: "claude", profile: "claude-regular",
    title: "Fix login", folder: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", at: 1000,
  }, "an untitled saved session keeps its live title");
  assert.deepEqual(resumeArgs(record, bin), [bin, "--here", "--session", `${root}/accounts/claude-regular/.claude/projects/x/s1.jsonl`, "--account", "claude-regular"]);
});

test("a closed Codex or agy session requires a verified account and session ID", () => {
  for (const tool of ["codex", "agy"]) {
    const kind = tool === "codex" ? "x" : "a";
    const row = (account, age) => [kind, "same", tool, account, age, feat, "Audit"].join("\t");
    const shared = [row(tool + "-1", "1m"), row(tool + "-2", "2h")];
    const snap = { tool, cwd: feat, path: feat, repo: "kit/aspen", checkout: "feat-x", activeAt: Date.now() - 80_000 };
    assert.equal(closedRow(shared.join("\n"), { ...snap, id: "same" }), null, "age cannot determine which account owns the closed session");
    const verified = { ...snap, id: "same", profile: tool + "-2" };
    assert.equal(closedRow(shared[0], verified), null, "the owner may be busy or missing from a partial session list");
    assert.equal(closedRow(shared[0], { ...verified, profile: null }), null, "one listed account does not prove who owns the session");
    assert.equal(closedRow(shared[0], { ...snap, profile: tool + "-1" }), null, "activity cannot identify a fresh session");
    const match = closedRow(shared.join("\n"), verified);
    assert.equal(match?.profile, tool + "-2");
    const record = closedRecord(match, verified, 1000);
    assert.deepEqual([record.id, record.kind, record.folder, record.title], ["same", kind, feat, "Audit"]);
    assert.deepEqual(resumeArgs(record, bin), [bin, "--here", "--session", "same", "--account", tool + "-2"]);
  }
});

test("the session lookup script reads hc's foreground process and a Claude's config home", () => {
  const dir = mkdtempSync(join(tmpdir(), "closed-"));
  try {
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, "accounts/claude-regular/.claude/sessions"), { recursive: true });
    mkdirSync(join(dir, ".claude/sessions"), { recursive: true });
    const fg = { t1: { pid: 4242, argv: ["claude"] }, t2: { pid: 4343, argv: ["claude"] }, t4: { pid: 4444, argv: ["codex", "--no-daemon", "resume", "c1"] } };
    writeFileSync(join(dir, "bin/hc"), `#!/bin/sh\ncase "$2" in\n${Object.entries(fg).map(([t, f]) => `${t}) echo '${JSON.stringify({ foreground: f })}' ;;`).join("\n")}\n*) exit 1 ;;\nesac\n`, { mode: 0o755 });
    writeFileSync(join(dir, "accounts/claude-regular/.claude/sessions/4242.json"), JSON.stringify({ pid: 4242, sessionId: "s1", cwd: feat }));
    writeFileSync(join(dir, ".claude/sessions/4343.json"), JSON.stringify({ pid: 4343, sessionId: "external", cwd: feat }));
    const accounts = join(dir, "accounts");
    symlinkSync(dir, join(accounts, "claude-linked"));
    mkdirSync(join(accounts, "claude-home"));
    symlinkSync(join(dir, ".claude"), join(accounts, "claude-home/.claude"));
    mkdirSync(join(accounts, "claude-dir/.claude"), { recursive: true });
    symlinkSync(join(dir, ".claude/sessions"), join(accounts, "claude-dir/.claude/sessions"));
    symlinkSync(join(dir, ".claude/sessions/4343.json"), join(accounts, "claude-regular/.claude/sessions/4343.json"));
    const lookup = () => sessionIds(execFileSync("zsh", ["-fc", SESSION_IDS, "zsh", dir, "t1", "", "t2", "", "t3", "", "t4", ""], { env: { ...process.env, HOME: dir, PATH: `${join(dir, "bin")}:${process.env.PATH}` }, encoding: "utf8" }));
    assert.deepEqual([...lookup()], [
      ["t1", { id: "s1", home: join(dir, "accounts/claude-regular/.claude"), folder: feat, profile: "claude-regular" }],
    ], "t2 runs outside Workbench, t3 is not live and t4 runs Codex");
    mkdirSync(join(accounts, "claude-work/.claude/sessions"), { recursive: true });
    writeFileSync(join(accounts, "claude-work/.claude/sessions/4242.json"), JSON.stringify({ pid: 4242, sessionId: "old", cwd: feat }));
    assert.equal(lookup().has("t1"), false, "two managed homes claim the same PID");
    rmSync(join(accounts, "claude-work/.claude/sessions/4242.json"));
    for (const fields of [{ pid: 100 }, { kind: "background" }, { entrypoint: "sdk" }]) {
      writeFileSync(join(accounts, "claude-regular/.claude/sessions/4242.json"), JSON.stringify({ pid: 4242, sessionId: "s1", cwd: feat, ...fields }));
      assert.equal(lookup().has("t1"), false, "the record must belong to this interactive Claude process");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recently closed keeps one record per session, 30 per repo, for 7 days", () => {
  const now = 100 * DAY;
  let list = addClosed([], closedRec("a", now - 3000), now);
  list = addClosed(list, closedRec("b", now - 2000), now);
  list = addClosed(list, closedRec("a", now - 1000), now);
  assert.deepEqual(list.map((r) => [r.id, r.at]), [["a", now - 1000], ["b", now - 2000]], "newest first, one per session ID");
  let many = [];
  for (let i = 0; i < 31; i++) many = addClosed(many, closedRec(`s${i}`, now - 40_000 + i * 1000), now);
  many = addClosed(many, closedRec("other", now - 50_000, { repo: "kit/setup", path: setup }), now);
  many = addClosed(many, closedRec("loose", now - 60_000, { repo: null, path: "/w" }), now);
  assert.equal(many.filter((r) => r.repo === "kit/aspen").length, 30);
  assert.equal(many.some((r) => r.id === "s0"), false, "the repo's oldest goes");
  assert.deepEqual(many.filter((r) => r.repo !== "kit/aspen").map((r) => r.id), ["other", "loose"], "other repos and folders keep theirs");
  assert.deepEqual(keptClosed([closedRec("old", now - 7 * DAY), closedRec("new", now - 7 * DAY + 1), { id: "broken" }, null], now).map((r) => r.id), ["new"]);
  assert.deepEqual(keptClosed({ not: "a list" }, now), []);
});

test("a checkout's and a repo's menu show their recently closed sessions after the starts, a removed folder's off", () => {
  const now = 100 * DAY, h = 60 * 60_000;
  const list = keptClosed([
    ...Array.from({ length: 6 }, (_, i) => ({ ...closedRec(`f${i}`, now - (i + 2) * h, { path: feat }), title: `Feat ${i}` })),
    { ...closedRec("m", now - 90 * 60_000), title: "Fix login" },
  ], now);
  assert.deepEqual(closedIn(list, { path: feat }).map((r) => r.id), ["f0", "f1", "f2", "f3", "f4"], "the 5 newest of the folder");
  assert.deepEqual(closedIn(list, { repo: "kit/aspen" }).map((r) => r.id), ["m", "f0", "f1", "f2", "f3"], "the 5 newest of the repo");
  assert.deepEqual(closedIn(list, { repo: "kit/setup" }), []);
  const checkout = menuRows(withClosed(checkoutItems(null, null, false), closedItems(closedIn(list, { path: main }), { now })));
  assert.deepEqual(checkout.map((row) => row && (row.header ?? [row.key, row.said, row.action.hint, row.stop])), [
    ["new", "New session…", "", 0], ["terminal", "Terminal here", "", 1], ["saved", "Saved sessions", "", 2], null,
    CLOSED_HEADER, ["closed:claude-default:m", "Fix login", "1h", 3], null,
    ["copy-path", "Copy path", "", 4], ["copy-name", "Copy name", "", 5],
  ]);
  assert.equal(checkout[5].icon, "mods/workbench-spaces/icons/history.svg");
  const repo = withClosed(withActions(repoMenu({ pinned: false })), closedItems(closedIn(list, { repo: "kit/aspen" }).slice(0, 2), { now, repo: true, missing: new Set([feat]) }));
  assert.deepEqual(repo.slice(0, 8).map((item) => (typeof item === "string" ? item : item?.[1] ?? "|")), ["New session in a checkout…", "New worktree…", "Clean up merged…", "|", "Recently closed", "Fix login", "Feat 0", "|"]);
  const [fix, removed] = menuRows(repo).filter((row) => row?.key?.startsWith("closed:"));
  assert.deepEqual([fix.action.enabled, fix.action.hint], [true, "main · 1h"], "a repo's names the checkout");
  assert.deepEqual([removed.action.enabled, removed.action.hint, removed.said], [false, "folder removed", "Feat 0, folder removed"]);
  const plain = checkoutItems(null, null, false);
  assert.equal(withClosed(plain, []), plain, "no group without closed sessions");
});

test("each tab follows its own checkout and a focused shell leaves its tab's agent selected", () => {
  const items = run([space("sp", [
    [{ cwd: main, agent: true, title: "Review" }],
    [{ cwd: `${aspen}/feat-x`, branch: "feat/x", agent: true, title: "Fix" }, { cwd: main, focused: true }],
  ], { active: true, activeTab: 1 })]);
  assert.deepEqual(titles(items), [["aspen", "main", ["Review"]], ["aspen", "feat-x", ["Fix"]]]);
  const [first, second] = items[0].group.places;
  assert.equal(second.branch, "feat/x");
  assert.equal(second.key, "repo:kit/aspen/feat-x", "the saved list reopens under its stored checkout key");
  assert.deepEqual([first.selected, second.selected], [false, true]);
});

test("sessions share checkouts in first-seen order and space.move uses one-based positions", () => {
  const { items, order } = sidebar([
    agent("A", main),
    agent("B", setup),
    agent("C", `${aspen}/feat-x/sub`, { branch: "feat/x" }),
    agent("D", `${main}/web`),
  ]);
  assert.deepEqual(titles(items), [
    ["aspen", "main", ["A", "D"]],
    ["aspen", "feat-x", ["C"]],
    ["setup", "main", ["B"]],
  ]);
  assert.deepEqual(order, ["A", "D", "C", "B"]);
  assert.deepEqual(moves(["A", "B", "C", "D"], order), [{ id: "D", index: 2 }, { id: "C", index: 3 }]);
});

test("spaces without agents remain reachable through their first terminal or the space itself", () => {
  const items = run([
    space("a", [[{ cwd: main }, { cwd: "/tmp" }]]),
    space("n", [], { folder: `${aspen}/feat-x`, name: "aspen" }),
    space("e", [], { name: "empty" }),
  ]);
  assert.deepEqual(titles(items), [["aspen", "main", ["zsh"]], ["aspen", "feat-x", ["aspen"]], [null, "empty", ["empty"]]]);
  const [shell, bare] = items[0].group.places.map((x) => x.entries[0]);
  assert.deepEqual([shell.pane, bare.pane, bare.space], ["a-p0", null, "n"]);
  assert.equal(items[1].place.path, null, "no folder, so no + on it");
});

test("live workers appear depth first and a blocked worker takes priority in a folded checkout", () => {
  const { items } = sidebar([agent("Lead", main, { status: "working" })], [
    { address: "w1", parent: "Lead-t0", state: "live", name: "auth-tests", status: "working" },
    { address: "w2", parent: "Lead-t0", state: "live", template: "codex-worker", status: "error" },
    { address: "w3", parent: "w1", state: "live", program: { name: "Grok" }, status: "done" },
    { address: "w4", parent: "Lead-t0", state: "live", name: "review", status: "working" },
    { address: "w5", parent: "Lead-t0", state: "finished", name: "gone" },
  ]);
  const [place] = items[0].group.places;
  const { kids } = place.entries[0];
  assert.deepEqual(kids.map((k) => [k.depth, k.title, k.status]), [
    [0, "auth-tests", "working"],
    [1, "Grok", "idle"],
    [0, "codex-worker", "blocked"],
    [0, "review", "working"],
  ]);
  assert.deepEqual(counts(kids), [["blocked", 1], ["working", 2], ["idle", 1]]);
  assert.equal(place.status, "blocked");
});

test("a Workbench child shows its task name and puts its settings in its detail; other children keep their names", () => {
  const { items } = sidebar([agent("Lead", main, { status: "working" })], [
    { address: "wb-1a2b", parent: "Lead-t0", state: "live", name: "w-1a2b", status: "working", labels: {
      herd: "/tmp/run", name: "fix-login", role: "worker", tool: "codex", model: "gpt-5", effort: "high", depth: "1", attempt: "2",
    } },
    { address: "wb-short", parent: "Lead-t0", state: "live", status: "working", labels: { herd: "/tmp/run", name: "docs", role: "reviewer" } },
    { address: "plain", parent: "Lead-t0", state: "live", name: "plain-name", status: "working", labels: { name: "not-workbench", tool: "grok" } },
  ]);
  const [full, short, plain] = items[0].group.places[0].entries[0].kids;
  assert.equal(full.title, "fix-login");
  assert.match(full.detail, /^fix-login · worker · codex · gpt-5 · high · depth 1 · attempt 2 · /);
  assert.match(short.detail, /^docs · reviewer · /);
  assert.equal(plain.title, "plain-name");
  assert.doesNotMatch(plain.detail, /not-workbench|grok/);
});

test("a kept worker follows its parent in space order", () => {
  const { order } = sidebar([
    agent("Lead", main),
    agent("Other", setup),
    agent("Worker", main),
  ], [{ address: "Worker-t0", parent: "Lead-t0", state: "live", status: "working" }]);
  assert.deepEqual(order, ["Lead", "Worker", "Other"]);
});

test("outside src, sessions group by root and branch", () => {
  const dot = `${home}/.dotfiles`;
  const items = run([
    agent("A", dot, { name: ".dotfiles" }),
    agent("B", `${dot}/scripts`, { name: ".dotfiles" }),
    agent("C", dot, { name: ".dotfiles", branch: "feat/x" }),
    agent("D", `${dot}/scripts`, { named: true }),
  ]);
  assert.deepEqual(titles(items), [
    [null, ".dotfiles", ["A", "B"]],
    [null, ".dotfiles", ["C"]],
    [null, "scripts", ["D"]],
  ]);
});

test("a repo opens its primary checkout when available, otherwise its first checkout", () => {
  const items = run([
    agent("A", `${aspen}/feat-x/sub`),
    agent("B", `${aspen}/master/web`),
    agent("C", `${src}kit/setup/feat-y`),
  ]);
  assert.deepEqual(items.map(({ group }) => group.path), [`${aspen}/master`, `${src}kit/setup/feat-y`]);
});

const aspenPin = { key: "kit/aspen", path: main };
const setupPin = { key: "kit/setup", path: setup };

test("idle repos keep pin order, take part in local drags and never count as sessions or open checkouts", () => {
  const pins = [setupPin, aspenPin];
  const idle = sidebar([], [], [], pins);
  assert.deepEqual(idle.items.map(({ group }) => [group.label, group.path, group.places]), [
    ["setup", setup, []], ["aspen", main, []],
  ]);
  assert.deepEqual([idle.order, idle.open, idle.rows, idle.waiting], [[], [], [], []]);
  assert.equal(placeAt(idle.items, main), null);
  const order = reorder(idle.siblings, "repo-kit/aspen", "repo-kit/setup");
  const active = [agent("A", `${aspen}/feat-x`, { active: true, status: "blocked" })];
  const view = sidebar(active, [], order, pins);
  assert.deepEqual(view.items.map(({ group }) => [group.label, group.path, group.count]), [
    ["aspen", `${aspen}/feat-x`, 1], ["setup", setup, 0],
  ]);
  assert.deepEqual(view.open, [`${aspen}/feat-x`]);
  assert.deepEqual(view.order, ["A"]);
  assert.equal(view.shown.title, "A");
  assert.deepEqual(sidebar(active, [], order, []).items, [view.items[0]], "unpinning leaves the live group alone");
  assert.deepEqual(sidebar([], [], order, pins).items, idle.items.toReversed(), "closing the last session restores its pin in drag order");
});

test("a pin only merges with a local repo of the same owner", () => {
  const live = [agent("B", `${src}other/aspen/main`), agent("Remote", main, { machine: "box" })];
  const view = sidebar(live, [], [], [aspenPin]);
  assert.deepEqual(view.items.map(({ group, place }) => (group ?? place).label), ["other/aspen", "kit/aspen", "Remote"]);
  assert.deepEqual(view.open, [`${src}other/aspen/main`]);
  assert.equal(reorder(view.siblings, "repo-kit/aspen", "place-id:Remote"), null);
});

test("waiting jumps visit blocked rows first and advance after a worker preview leaves focus unchanged", () => {
  const list = (active) => sidebar([
    agent("Done", main, { status: "done" }),
    agent("Blocked", main, { status: "blocked", active: active === "Blocked" }),
    agent("Lead", setup, { status: "working", active: active === "Lead" }),
  ], [
    { address: "K1", parent: "Lead-t0", state: "live", status: "error" },
    { address: "K2", parent: "Lead-t0", state: "live", status: "error" },
  ]);
  const lead = list("Lead");
  assert.equal(nextWaiting(list()).row.title, "Blocked");
  const first = nextWaiting(lead);
  const second = nextWaiting(lead, first.jump);
  assert.equal(second.row.terminal, "K2");
  assert.equal(nextWaiting(lead, second.jump).row.title, "Blocked");
  assert.equal(nextWaiting(list("Blocked"), first.jump).row.terminal, "K1", "changing focus resets the preview");
});

test("every saved session names its owner even when accounts share a thread", () => {
  const bin = `${root}/bin/workbench`;
  const [second, primary, claude, agy] = savedSessions([
    "x\t0194\tcodex\t\t1m\t/repo\tMissing account",
    "x\t0194\tcodex\tcodex-1\t1m\t/repo\tReview",
    "x\t0194\tcodex\tcodex-default\t2m\t/repo\tReview",
    "r\t/h/a b.jsonl\tclaude\tclaude-1\t3m\t/repo\tFix login",
    "a\tagent-id\tagy\tagy-default\t4m\t/repo\tFollow up",
  ].join("\n"));
  assert.deepEqual(resumeArgs(second, bin), [bin, "--here", "--session", "0194", "--account", "codex-1"]);
  assert.deepEqual(resumeArgs(primary, bin), [bin, "--here", "--session", "0194", "--account", "codex-default"]);
  assert.equal(claude.title, "Fix login");
  assert.deepEqual(resumeArgs(claude, bin), [bin, "--here", "--session", "/h/a b.jsonl", "--account", "claude-1"]);
  assert.deepEqual(resumeArgs(agy, bin), [bin, "--here", "--session", "agent-id", "--account", "agy-default"]);
});

test("saved rows must identify one session of the displayed provider", () => {
  const saved = savedSessions([
    "a\tbare\tagy\tagy\t1m\t/repo\tNo account",
    "r\tblank\tclaude\tclaude-\t1m\t/repo\tEmpty suffix",
    "r\toutside\tclaude\tclaude-../other\t1m\t/repo\tInvalid home",
    "a\tshared\tagy\tagy-team\t1m\t/repo\tExpected a numbered account",
    "a\tshared\tagy\tagy-4294967296\t1m\t/repo\tInvalid account number",
    "x\tshared\tcodex\tagy-1\t1m\t/repo\tWrong account",
    "a\tshared\tcodex\tcodex-1\t1m\t/repo\tWrong kind",
    "x\tshared\tcodex\tcodex-1\t1m\t/repo\tLatest",
    "x\tshared\tcodex\tcodex-1\t2m\t/repo\tDuplicate",
    "a\tshared\tagy\tagy-1\t3m\t/repo\tOther provider",
  ].join("\n"));
  assert.deepEqual(saved.map((row) => row.title), ["Latest", "Other provider"]);
});

test("the ten newest valid saved sessions keep workbench order, including untitled sessions", () => {
  const lines = Array.from({ length: 11 }, (_, i) => `a\tt${i + 1}\tagy\tagy-default\t${i + 1}m\t/repo\t`);
  const saved = savedSessions(["r\tshort\tclaude", "", ...lines].join("\n"));
  assert.deepEqual(saved[0], { kind: "a", target: "t1", tool: "agy", profile: "agy-default", age: "1m", folder: "/repo", title: "" });
  assert.deepEqual(saved.map((s) => s.target), ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8", "t9", "t10"]);
});

const { StartData } = await import("../../herdr-app/mods/repo-spaces/start-data.js");
const images = (row) => [...nodes(row)].filter((x) => typeof x.file === "string").map((x) => x.file.split("/").at(-1).slice(0, -4));

const drawPanel = () => Object.assign(panelOf(), {
  startData: { pins: [], refreshPins() {} }, folded: new Set(), herds: new Set(), eyes: new Set(),
  scroll: { scroll_to_item() {}, offset: () => ({ y: 0 }), viewport_size: () => ({ height: 0 }) },
  engine: { git: new Map(), show() {} },
});

await testAsync("a long sidebar keeps all tab stops, labels, menus and saved tracking while only drawing nearby rows", async () => {
  const list = Array.from({ length: 200 }, (_, n) => agent(`Task ${n}`, main, { active: n === 150 }));
  list.push(agent("Another", setup));
  const [{ group }, { group: last }] = run(list);
  const panel = drawPanel();
  panel.agents = [];
  panel.sessions.refresh = () => { panel.sessions.staleAt = Infinity; };
  const place = group.places[0];
  panel.eyes.add(place.key);
  const saved = savedSessions(`x\t0194\tcodex\tcodex-default\t5m\t${main}\tHistory`);
  panel.sessions.saved.set(place.key, { list: saved, at: Date.now(), live: liveSessionKey(place.entries) });
  panel.folded.add(last.key);
  let focused, reads = 0, notifications = 0, height = 78, y = 0, visible = true;
  const requests = [];
  const { cx, tick } = frameContext({
    notify() { notifications++; }, stop_propagation() {},
    focus_handle: () => handle(Symbol()),
  });
  const handle = (id) => ({ is_focused: () => id === focused, focus: () => { focused = id; }, release() {} });
  panel.focus.menuFocus = handle("menu");
  panel.scroll = { offset: () => ({ y }), viewport_size: () => ({ height }), scroll_to_item: (i) => requests.push(i) };
  const sessions = place.entries.map((e) => e.id);
  const keys = [group.id, place.id, ...sessions, `saved-${place.key}-codex-default-0194`, last.id, `summary-${last.id}`];
  for (const id of keys) panel.focus.handles.set(id, handle(id));
  app.zoom = 1.5;
  const draw = () => panel.render(cx);
  const scroller = (tree) => [...nodes(tree)].find((el) => el.scroll === panel.scroll);
  const paint = (tree, id) => images(getRow(tree, id)).length > 0;
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("window", () => ({ visible }), () =>
      withStandIn("layout", () => { reads++; return { children: [{ id: "sidebar", size: { px: 300 } }] }; }, () => {
        let tree = draw();
        assert.ok(images(tree).length < 110, "the first frame bounds row contents before measuring");
        assert.deepEqual(requests, [152]);
        assert.equal(scroller(tree).length, 204);
        assert.deepEqual(panel.focus.listed, keys);
        assert.ok(Number.isFinite(panel.sessions.staleAt));
        assert.equal(getRow(tree, sessions[70]).tabIndex, 0);
        assert.match(getRow(tree, sessions[70]).label, /Task 70/);
        assert.match(getRow(tree, keys.at(-1)).label, /Show waiting/);
        assert.ok(!paint(tree, sessions[70]));
        tree.resize({ width: 450 }, cx);
        y = 150 * 26;
        scroller(tree).resize({ height: 117 }, cx);
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[150]));
        assert.ok(!paint(tree, sessions[0]));
        assert.ok(images(tree).length < 40);
        assert.equal(reads, 1);
        assert.deepEqual(requests, [152]);
        const before = notifications;
        scroller(tree).hovered(true, cx);
        tick();
        assert.equal(notifications, before, "unchanged positions do not repaint");
        scroller(tree).wheel({}, cx);
        y = 70 * 26 + 3;
        tick(16);
        assert.ok(notifications > before, "a wheel jump takes priority over a pending hover check");
        scroller(tree).hovered(false, cx);
        tree = draw();
        assert.ok(paint(tree, sessions[71]));
        assert.ok(!paint(tree, sessions[150]));
        focused = sessions[70];
        tree.keyDown({ keystroke: "tab" }, cx);
        tree = draw();
        getRow(tree, focused).keyDown({ keystroke: "shift-f10" }, cx);
        assert.ok(getRow(draw(), `menu-${sessions[70]}`));
        tree.move({ pressed_button: "left" }, cx);
        y = 0;
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[0]));
        assert.ok(getRow(tree, `menu-${sessions[70]}`), "scrolling preserves the menu anchor");
        panel.closeMenu(cx);
        focused = keys.at(-1);
        tree.keyUp({ keystroke: "shift-tab" }, cx);
        tick();
        tree = draw();
        assert.equal(requests.at(-1), 203, "a folded count shares its parent's direct child index");
        assert.equal(getRow(tree, focused).focusHandle, panel.focus.handles.get(focused));
        panel.pressed = last.id;
        panel.over = group.id;
        tree = draw();
        assert.equal(getRow(tree, group.id).at(-1).height, 2);
        panel.pressed = panel.over = null;
        focused = null;
        tick();
        visible = false;
        const hidden = notifications;
        list[150].s.active = false;
        list[90].s.active = true;
        draw();
        y = 90 * 26;
        tick();
        assert.equal(notifications, hidden);
        visible = true;
        draw();
        tick();
        tree = draw();
        assert.ok(paint(tree, sessions[89]), "returning to a visible window reads the new scroll position without a wheel event");
        focused = sessions[180];
        tree.resize({ width: 285 }, cx);
        tree = draw();
        tick();
        tree = draw();
        assert.equal(scroller(tree).length, 201);
        assert.equal(requests.at(-1), 90, "a disappearing tab stop cannot cancel the rail's reveal");
        assert.match(getRow(tree, "space-Task 0").label, /^1\. Task 0/);
        assert.ok(!paint(tree, "space-Task 0"));
        assert.ok(images(tree).length < 40);
        height = 520;
        scroller(tree).resize({ height: 780 }, cx);
        tick();
        assert.ok(paint(draw(), "space-Task 108"));
      })))));
  delete app.zoom;
});

test("the seven session states use Lucide, a fixed dot and the same folded state at each level", () => {
  for (const [s, glyph, dot, color] of [
    [agent("Review", main, { status: "blocked" }), "message-square-warning", "blocked", "#F14C4C"],
    [agent("Review", main, { status: "done" }), "circle-check", "done", "#23D18B"],
    [agent("Review", main, { status: "working" }), "activity", "working", "#BD93F9"],
    [agent("Review", main, { status: "idle" }), "moon", "idle", "#A6A7AA"],
    [agent("Review", main), "circle-help", "unreported", "#A6A7AA"],
    [space("Shell", [[{ cwd: main }]]), "square-terminal", "unreported", "#A6A7AA"],
    [space("Space", [], { folder: main }), "panels-top-left", "unreported", "#A6A7AA"],
  ]) {
    const panel = drawPanel();
    const [{ group }] = run([s]);
    const [place] = group.places;
    const session = panel.sessionRow(place.entries[0], place, 2, true, null, {});
    assert.deepEqual(images(session), [glyph, `dot-${dot}`]);
    assert.deepEqual(images(panel.repoRow(group, false, {})), ["chevron-down", "folder", "ellipsis"]);
    panel.folded = new Set([group.key, place.key]);
    for (const row of [session, panel.repoRow(group, false, {}), panel.placeRow(place, 1, group.key, false, {})]) {
      const [icon, point] = [...nodes(row)].filter((x) => typeof x.file === "string" && images(x).some((n) => n === glyph || n === `dot-${dot}`));
      assert.deepEqual([row.height, icon.pxSize, point.pxSize, icon.color], [26, 12, 12, color]);
      for (const x of [icon, point]) assertSpacesIcon(x.file);
      assert.equal(row.tip.includes("Done, unread"), dot === "done");
    }
  }
  const [{ group }] = run([space("Shell", [[{ cwd: main }]]), space("Space", [], { folder: main })]);
  const panel = drawPanel();
  panel.folded.add(group.key);
  assert.ok(images(panel.repoRow(group, false, {})).includes("circle-help"));
  const idle = sidebar([], [], [], [setupPin]).items[0].group;
  assert.ok(!images(panel.repoRow(idle, false, {})).some((name) => name.startsWith("dot-")));
});

test("a shell keeps its terminal icon beside the status of its children", () => {
  const shell = space("Shell", [[{ cwd: main }]]);
  const child = { address: "worker", parent: "Shell-t0", state: "live", status: "working" };
  const [{ group }] = run([shell], [child]);
  const [place] = group.places;
  const panel = drawPanel();
  const session = panel.sessionRow(place.entries[0], place, 2, true, null, {});
  assert.deepEqual(images(session), ["square-terminal", "activity", "chevron-down", "dot-unreported"]);
  const [mixed] = run([shell], [{ ...child, status: null }]);
  panel.folded.add(mixed.group.key);
  assert.ok(images(panel.repoRow(mixed.group, false, {})).includes("circle-help"));
});

test("long titles, deep children, the focused menu and Git controls keep the state slots at every width", () => {
  const title = "Restore the last filter for each workspace | main";
  const workers = Array.from({ length: 100 }, (_, n) => ({
    address: `k${n}`, parent: n ? `k${n - 1}` : `${title}-t0`, name: "Review", state: "live", status: n === 99 ? "error" : "idle",
  }));
  const lead = agent(title, main, { status: "working" });
  lead.ps[0].program.icon = "icons/claude.svg";
  workers.at(-1).program = { name: "Antigravity", icon: "icons/antigravity.svg" };
  const [{ group }] = run([lead, ...Array.from({ length: 99 }, (_, i) => agent(`s${i}`, main))], workers);
  const [place] = group.places;
  const [e] = place.entries;
  const panel = drawPanel();
  panel.engine.git.set(main, { branch: "main", upstream: "origin/main", ahead: 3, behind: 2, dirty: true });
  Object.assign(panel.engine, { prOf: () => null, net: new Map(), busy: new Set(),
    actionsOf: () => assert.fail("an idle checkout does not build menu actions during redraw") });
  panel.alertTip = () => "Fetch failed";
  panel.folded.add(place.key);
  panel.focus.handles.set(e.id, { is_focused: () => true });
  panel.focus.keyboard = true;
  for (const width of [200, 268, 299, 300, 320, 400]) {
    globalThis.sidebarWidth = width;
    panel.render({ timer: { after() {} } });
    panel.hovered = place.id;
    const row = panel.placeRow(place, 1, group.key, sidebarLayout(width).inline, {});
    for (const name of ["git-branch", "message-square-warning", "triangle-alert"]) assert.ok(images(row).includes(name), name);
    assert.deepEqual(images(row).slice(-2), ["dot-blocked", "ellipsis"]);
    assert.equal(images(row).includes("plus"), width >= 300);
    assert.equal(images(row).includes("square-pen"), width < 300);
    assert.equal(row.flat(Infinity).includes("↑3"), width < 300);
    assert.ok(row.flat(Infinity).includes("99+") && row.tip.includes("100 sessions") && row.label.includes("100 sub-agents"));
    const session = panel.sessionRow(e, place, 2, true, null, {});
    assert.deepEqual(images(session), ["activity", "claude", "message-square-warning", "chevron-down", "dot-working", "ellipsis"]);
    assert.ok(session.tip.includes(title) && session.label.includes("100 sub-agents"));
    assert.ok([...nodes(session)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(session.tip)), "the keyboard shows the full detail too");
    assert.ok(!Object.hasOwn(session, "fillColor"), "focus does not select");
    const deep = panel.kidRow(e.kids.at(-1), 2, false, {});
    assert.ok(deep.tip.includes("Error") && deep.tip.includes(main));
    assert.ok([...nodes(deep)].length < 24, "only the last few tree lines fit");
    assert.deepEqual(images(deep), ["message-square-warning", "antigravity", "dot-blocked"]);
  }
});

test("a single drag sends one move even in a long list with offline neighbours", () => {
  for (const size of [17, 200]) {
    const ids = Array.from({ length: size }, (_, i) => "space-" + i);
    const panel = panelOf();
    app.runs = [];
    panel.follow(ids, [...ids.slice(1), ids[0]]);
    assert.deepEqual(app.runs, [["space.move", { id: ids[0], index: size }]]);
  }
  const order = ["offline", "A", "B", "C", "D", "other"];
  assert.deepEqual(moves(order, ["offline", "B", "C", "D", "A", "other"]), [{ id: "A", index: 5 }]);
});

await testAsync("an offline machine keeps its space number while local drag order reaches Herdr", async () => {
  const list = [agent("First", main), agent("Second", setup), agent("stale", "/r", { machine: "dev" }), agent("Last", "/r", { machine: "box" })];
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  globalThis.sidebarWidth = 199;
  storage.set("workbench-spaces.order", JSON.stringify(["repo-kit/setup", "repo-kit/aspen"]));
  app.runs = [];
  await withStandIn("home", () => home, () => withStandIn("machines", () => [{ name: "dev", layout: "unavailable" }], () =>
    withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
      const tree = panel.render({ timer: { after() {} } });
      assert.deepEqual(app.runs, [["space.move", { id: "Second", index: 1 }]]);
      assert.match(getRow(tree, "space-Second").tip, /^1\. Second/);
      assert.equal(getRow(tree, "space-stale"), undefined);
      assert.match(getRow(tree, "space-Last").tip, /^4\. Last/);
    }))));
  storage.delete("workbench-spaces.order");
});

await testAsync("rail and list use the reports on ready machines and never infer reasons from prose", async () => {
  const local = agent("Install", main, { status: "blocked" });
  const remote = agent("dev/t", "/r", { machine: "dev", status: "done" });
  const slots = [{ name: null, layout: "ready" }, { name: "dev", layout: "loading" }];
  const raw = { address: "Install-t0", state: "live", report: { state: "blocked", kind: "auth", message: "Rate limit. Retry in 10s" } };
  const jobs = [raw, { address: "dev/helper", parent: raw.address, status: "error", state: "live" }];
  const report = { address: raw.address, since: Date.now() - 47 * 60000, status: "blocked" };
  const panel = drawPanel();
  panel.sessions.refresh = () => {};
  const draw = (w) => { globalThis.sidebarWidth = w; return panel.render({ timer: { after() {} } }); };
  await withStandIn("machines", () => slots, () => withStandIn("agents", () => [report], () =>
    withStandIn("spaces", () => [local.s, remote.s], () => withStandIn("panes", () => [...local.ps, ...remote.ps], () =>
      withStandIn("terminals", () => jobs, () => {
        for (const [kind, expected] of [["auth", "Sign-in required"], ["permission", "Permission needed"], ["question", "Question"], ["retry", ""]]) {
          raw.report.kind = kind;
          const row = getRow(draw(268), "session-Install-p0");
          assert.ok(row.tip.includes(expected) && row.label.includes("47m"));
          assert.doesNotMatch(row.tip, /Rate limit|Retry/);
        }
        report.since = null;
        for (const layout of ["loading", "unavailable", "ready"]) {
          slots[1].layout = layout;
          for (const width of [199, 200]) {
            const tree = draw(width);
            const rail = width === 199;
            const row = getRow(tree, rail ? "space-Install" : "session-Install-p0");
            assert.doesNotMatch(row.label, /47m|<1m/);
            if (rail) assert.ok(row.flat(Infinity).includes("1") && images(row).includes("dot-blocked"));
            const machine = getRow(tree, "machine-dev");
            assert.equal(Boolean(machine), layout !== "ready");
            if (machine) assert.match(machine.label, layout === "loading" ? /dev.*Loading/ : /dev.*Unavailable/);
            assert.equal(Boolean(getRow(tree, rail ? "space-dev/t" : "session-dev/t-p0")), layout === "ready");
            assert.ok(getRow(tree, "waiting").tip.includes(layout === "ready" ? "2 blocked" : "1 blocked"));
          }
        }
        local.ps[0].status = "working";
        raw.report.kind = "question";
        const rail = draw(199);
        assert.deepEqual(images(getRow(rail, "space-Install")), ["message-square-warning", "dot-blocked"], "live child overrides working on its space");
        const full = draw(300);
        assert.doesNotMatch(getRow(full, "session-Install-p0").label, /Question/);
        assert.deepEqual(images(getRow(full, "waiting")), ["dot-blocked", "dot-done", "arrow-right"]);
        assert.ok(images(full).includes("layers"));
      })))));
});

test("R2 keeps four sessions and three sub-agents at every fold, even with history open", () => {
  const branch = "feat/saved-filters";
  const checkout = `${aspen}/feat-saved-filters`;
  const review = agent("Review settings", main, { status: "done" });
  const sessions = [
    agent("Restore search", main, { status: "working" }), review,
    agent("Fix keyboard focus", checkout, { branch, status: "idle" }),
    agent("Add pinned filters", checkout, { branch, status: "working" }),
  ];
  const request = { address: "migration", parent: "fixtures", state: "live", name: "Approve migration", status: "error" };
  const workers = [
    request,
    { address: "fixtures", parent: "Restore search-t0", state: "live", name: "Check fixtures", status: "working" },
    { address: "types", parent: "Restore search-t0", state: "live", name: "Check type names", status: "done" },
    { address: "old", parent: "fixtures", state: "exited", status: "error" },
  ];
  for (const [raw, read, winner, blocked, done, working, idle] of [
    ["error", "done", "blocked", 1, 1, 3, 2],
    ["working", "done", "done", 0, 1, 4, 2],
    ["working", "idle", "working", 0, 0, 4, 3],
  ]) {
    request.status = raw;
    review.ps[0].status = read;
    const { items, waiting } = sidebar(sessions, workers);
    const { group } = items[0];
    const [primary, other] = group.places;
    const lead = primary.entries[0];
    assert.deepEqual(lead.kids.map((k) => [k.title, k.depth]), [["Check fixtures", 0], ["Approve migration", 1], ["Check type names", 0]]);
    assert.deepEqual([lead.status, lead.kidStatus], ["working", raw === "error" ? "blocked" : "working"]);
    const panel = Object.assign(panelOf(), { agents: [], engine: { git: new Map() }, eyes: new Set([primary.key]) });
    const list = savedSessions(`x\t0194\tcodex\tcodex-default\t5m\t${main}\tHistory`);
    panel.sessions.saved.set(primary.key, { list, at: Date.now(), live: liveSessionKey(primary.entries) });
    for (const [folded, hidden, length] of [[[], [], 11], [[], [lead.id], 8], [[primary.key, other.key], [], 3], [[group.key], [], 1]]) {
      panel.folded = new Set(folded);
      panel.herds = new Set(hidden);
      const { out } = orderedRows(items, panel, null, (x) => panel.sessions.loadSaved(x, context()));
      assert.equal(out.length, length);
      assert.deepEqual([group.count, group.subagents, group.status], [4, 3, winner]);
      assert.deepEqual(group.places.map((p) => [p.count, p.subagents, p.status]), [[2, 3, winner], [2, 0, "working"]]);
      assert.deepEqual(group.totals, { blocked, done, working, idle, unreported: 0 });
      assert.deepEqual(waiting, [["blocked", blocked], ["done", done]].filter(([, n]) => n));
      const choices = sessionsIn(items);
      assert.deepEqual(sessionCounts(choices), { all: 5, blocked, running: working, completed: 1 });
      assert.deepEqual(choices.map(({ row, state }) => [row.title, state]), [
        ["Restore search", "running"], ["Check fixtures", "running"], ["Approve migration", raw === "error" ? "blocked" : "running"],
        ["Check type names", "completed"], ["Add pinned filters", "running"],
      ]);
    }
  }
});

test("a kept descendant counts once, even before its parent, with a missing pane report and duplicate live records", () => {
  const sessions = [agent("Kept", main), agent("A", main), agent("B", main)];
  const kept = { address: "Kept-t0", parent: "child", state: "live", status: "error" };
  const workers = [kept, { address: "child", parent: "A-t0", state: "live" }, kept];
  const { items, rows } = sidebar(sessions, workers, ["session-B-p0", "session-A-p0"], [setupPin]);
  const [{ group }, { group: empty }] = items;
  assert.deepEqual(rows.map((r) => [r.terminal, r.status]), [["B-t0", null], ["A-t0", null], ["child", null], ["Kept-t0", null]]);
  assert.deepEqual([group.count, group.subagents, group.status, group.totals.unreported], [2, 2, null, 4]);
  assert.deepEqual([empty.count, empty.subagents, empty.status, empty.totals.unreported], [0, 0, null, 0]);
  assert.deepEqual(sessionsIn(items), [], "a kept pane with no report overrides its terminal");
});

test("Sessions keeps a live completion across reads but never treats the unread flag as proof of completion", () => {
  const review = agent("Review", main);
  const raw = { address: "Review-t0", state: "live", status: "done" };
  for (const [status, visible, expected] of [
    ["done", "done", "completed"], ["done", "idle", "completed"], ["working", "working", "running"],
    ["blocked", "blocked", "blocked"], ["idle", "done", null], ["idle", "idle", null], [null, "done", null],
  ]) {
    raw.status = status;
    review.ps[0].status = visible;
    const report = { address: raw.address, status: visible, since: Date.now() - 6 * 60000 };
    const { items, waiting } = build([review.s], review.ps, [raw], home, appDir, [], [], [report]);
    assert.deepEqual(sessionsIn(items).map(({ state, ageText }) => [state, ageText]), expected ? [[expected, "6m"]] : []);
    assert.deepEqual(waiting, visible === "done" || visible === "blocked" ? [[visible, 1]] : []);
  }
});

test("Sessions follows project order and keeps each child's own checkout, reason and activation route once", () => {
  const kept = agent("Kept", feat, { branch: "feat/x", status: "idle", active: true });
  const lead = agent("Lead", main, { status: "working" });
  const other = agent("Other", setup, { status: "blocked" });
  const child = { address: "worker", parent: "Lead-t0", state: "live", status: "blocked", cwd: setup, report: { state: "blocked", kind: "auth" } };
  const grandchild = { address: "Kept-t0", parent: "worker", state: "live", status: "done" };
  const { items, shown } = sidebar([kept, lead, other], [grandchild, child, grandchild], ["repo-kit/setup", "repo-kit/aspen"]);
  const choices = sessionsIn(items);
  assert.deepEqual(choices.map(({ row, state, checkout }) => [row.title, state, checkout]), [
    ["Other", "blocked", "setup › main"], ["Lead", "running", "aspen › main"],
    ["worker", "blocked", "setup › main"], ["Kept", "completed", "aspen › feat/x"],
  ]);
  const [, , worker, result] = choices;
  assert.equal(worker.reason, "Sign-in required");
  assert.equal(worker.row.pane, null);
  assert.equal(worker.key, waitingIn(items[1].group)[0].key);
  assert.equal(result.row, shown);
  assert.equal(result.row.depth, 1);
  assert.match(result.path, /Lead \/ worker$/);
});

test("Sessions keeps the children of a shell beside another agent without listing the shell", () => {
  const mixed = space("Mixed", [[{ cwd: main, agent: true, status: "working" }, { cwd: main }]]);
  const child = { address: "worker", parent: "Mixed-t1", state: "live", status: "blocked" };
  const { items, waiting } = sidebar([mixed], [child]);
  assert.deepEqual(sessionsIn(items).map(({ row, state }) => [row.terminal, state]), [["Mixed-t0", "running"], ["worker", "blocked"]]);
  assert.deepEqual(waiting, [["blocked", 1]]);
});

test("Sessions includes owners when only a sub-agent uses the other repository", () => {
  const lead = agent("Lead", main, { status: "working" });
  const child = { address: "worker", parent: "Lead-t0", state: "live", status: "working", cwd: `${src}other/aspen/main` };
  const items = run([lead], [child]);
  assert.deepEqual(sessionsIn(items).map((item) => item.checkout), ["kit/aspen › main", "other/aspen › main"]);
});

test("a local child of a remote session uses its own machine and checkout", () => {
  const remote = agent("dev/task", "/r", { machine: "dev", status: "working" });
  const child = { address: "child", parent: "dev/task-t0", state: "live", status: "working", machine: null, cwd: main };
  const choices = sessionsIn(run([remote], [child]));
  assert.deepEqual(choices.map((item) => item.checkout), ["dev › /r", "aspen › main"]);
});

test("nested workers inherit their immediate parent's checkout only on the same machine", () => {
  const lead = agent("Lead", main, { status: "working" });
  const remote = { address: "dev/task", parent: "Lead-t0", state: "live", status: "working", machine: "dev", cwd: "/build" };
  const helper = { address: "dev/helper", parent: remote.address, state: "live", status: "working" };
  const local = { address: "local", parent: remote.address, state: "live", status: "working", machine: null };
  const choices = sessionsIn(run([lead], [remote, helper, local]));
  assert.deepEqual(choices.map((item) => item.checkout), ["aspen › main", "dev › /build", "dev › /build", "Local"]);
  assert.doesNotMatch(choices[3].row.detail, /aspen|dev|build/);
});

test("Sessions excludes shell, closed and offline terminals and keeps ready remote agents", () => {
  const remote = agent("dev/task", "/r", { machine: "dev", status: "working" });
  const shell = space("Shell", [[{ cwd: main, status: "idle" }]]);
  const exited = agent("Closed", main, { status: "working" });
  const list = [shell, exited, remote];
  const terminals = [
    { address: "Shell-t0", state: "live", status: "done", program: { shell: true } },
    { address: "Closed-t0", state: "exited", status: "working" },
    { address: "dev/helper", machine: "dev", parent: "Shell-t0", state: "live", status: "working" },
  ];
  for (const layout of ["loading", "unavailable", "ready"]) {
    const ready = readyRows([{ name: "dev", layout }], list.map((x) => x.s), list.flatMap((x) => x.ps), terminals, []);
    const { items } = build(ready.spaces, ready.panes, ready.terminals, home, appDir);
    assert.deepEqual(sessionsIn(items).map(({ row, checkout }) => [row.terminal, checkout]),
      layout === "ready" ? [["dev/helper", "dev"], ["dev/task-t0", "dev › /r"]] : []);
  }
});

// Paint a second frame after the host gives new rows their keyboard handles.
async function sessionsPanel(list, terminals, check) {
  const panel = drawPanel();
  let focused;
  const { cx, tick } = frameContext({
    ...context(), stop_propagation() {},
    focus_handle: () => {
      const handle = { focus() { focused = handle; }, is_focused: () => focused === handle, release() {} };
      return handle;
    },
  });
  panel.sessions.refresh = () => {};
  panel.scroll.scroll_to_item = (index) => { panel.scroll.at = index; };
  panel.viewFocus = cx.focus_handle();
  panel.filterFocus = cx.focus_handle();
  const draw = (width = globalThis.sidebarWidth, beforeTick) => {
    globalThis.sidebarWidth = width;
    const frame = panel.render(cx);
    // GPUI drops focus as soon as the focused element unmounts.
    if (focused && ![...nodes(frame)].some((el) => el.focusHandle === focused)) focused = null;
    beforeTick?.(frame);
    tick(0);
    return panel.render(cx);
  };
  const key = (row, key) => row.keyDown({ key, keystroke: key }, cx);
  const click = (row) => row.click(null, cx);
  globalThis.sidebarWidth = 320;
  app.runs = [];
  app.overlays = [];
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => terminals, () =>
      check({ panel, cx, draw, tick, key, click })))));
}

const mac = () => ({ platform: "macos", visible: true });

await testAsync("Search or run opens one combined popup in either window mode without advertising the palette shortcut", () => {
  const win = { ...mac(), titlebar: "none" };
  return withStandIn("window", () => win, () => sessionsPanel([], [], async ({ draw, click }) => {
    const top = new RepoSpaces();
    // Only the list gets focus handles, timers and command listeners.
    await withStandIn("props", () => ({ part: "top" }), () => top.init({}, {}));
    for (const [platform, fullscreen, inHeader] of [["macos", false, false], ["macos", true, true], ["linux", false, true]]) {
      Object.assign(win, { platform, fullscreen });
      for (const width of [320, 160, 159]) {
        const list = draw(width), header = top.render({});
        assert.equal(Boolean(getRow(list, "repo-search")), !inHeader && width >= 160);
        assert.equal(Boolean(getRow(header, "repo-search")), inHeader && width >= 160);
        if (width < 160) continue;
        const button = getRow(inHeader ? header : list, "repo-search");
        assert.equal(button.label, "Search or run");
        assert.equal(typeof button.ring, "function");
        click(button);
        assert.deepEqual(app.overlays.splice(0), [{ mod: "workbench-start", kind: "popup", width: 420, height: 440, props: { step: "search" } }]);
        assert.deepEqual(app.runs, []);
      }
    }
    top.close();
  }));
});

await testAsync("the header keeps the window buttons clear and folds, restores or hides the sidebar", async () => {
  const win = { ...mac(), titlebar: "none" };
  const top = new RepoSpaces();
  const requests = app.requests;
  app.requests = { layout: "workbench" };
  app.runs = [];
  try {
    await withStandIn("props", () => ({ part: "top" }), () => top.init({}, {}));
    await withStandIn("window", () => win, () => {
      const toggle = (width) => {
        globalThis.sidebarWidth = width;
        return getRow(top.render({}), "sheet-sidebar-toggle");
      };
      const press = (width, label) => {
        const button = toggle(width);
        assert.deepEqual([button.label, button.tip, button.pxSize], [label, label, 26]);
        assert.deepEqual(images(button), ["sidebar"]);
        const cx = { stop_propagation() {} };
        button.click(null, cx);
        return app.runs.splice(0);
      };
      assert.deepEqual(press(365, "Fold sidebar"), [["layout.resize", { id: "sidebar", px: 76 }]]);
      assert.equal(toggle(76), undefined);
      win.titlebar = "system";
      assert.deepEqual(press(76, "Expand sidebar"), [["layout.resize", { id: "sidebar", px: 365 }]]);
      app.sidebarButton = "hide";
      assert.deepEqual(press(199, "Expand sidebar"), [["layout.resize", { id: "sidebar", px: 365 }]]);
      assert.deepEqual(press(200, "Hide sidebar"), [["layout.hide", { id: "sidebar" }], ["layout.show", { id: "sheet-left-margin" }]]);
      win.fullscreen = true;
      assert.equal(toggle(76).label, "Expand sidebar");
    });
    top.close();
  } finally {
    app.requests = requests;
    delete app.sidebarButton;
  }
});

const searchHit = (key, extra = {}) => ({
  key, id: key, name: "Test coverage", tool: "codex", profile: "codex-regular", cwd: main,
  time: 1, count: 2, role: "user", at: 17, excerpt: "Add test cases", ...extra,
});

const searchPage = (rows, more = false) => ({
  rows, more, counts: { all: rows.length, running: 0, blocked: 0, completed: 0 },
});

async function searchPanel(query, check, list = []) {
  const calls = [];
  const exec = async (file, args) => {
    assert.equal(file, bin + "-search");
    const request = JSON.parse(args[0]);
    calls.push(request);
    const data = request.op === "refresh" ? {} : await query(request);
    return { code: 0, stdout: JSON.stringify(data) };
  };
  return withStandIn("window", mac, () => withStandIn("exec", exec, () => sessionsPanel(list, [], (panel) => {
    const { draw, click } = panel;
    assert.equal(getRow(draw(), "session-search"), undefined);
    click(getRow(draw(), "view-sessions"));
    const input = getRow(draw(), "session-query")?.state;
    assert.ok(input);
    return check({ ...panel, input, calls, results: () => getRow(draw(), "sessions-list") });
  })));
}

await testAsync("Sessions labels its search at both widths, searches after a paste and restores the live scroll and filter", () => {
  const list = Array.from({ length: 40 }, (_, i) => agent("Live " + i, main, { status: "working" }));
  const live = searchHit("live", { state: "running", terminal: "Live 0-t0", role: "assistant", excerpt: "I added tests" });
  const saved = searchHit("saved");
  const query = ({ state }) => ({ rows: state ? [live] : [saved, live], counts: { all: 2, running: 1, blocked: 0, completed: 0 } });
  return searchPanel(query, async ({ draw, cx, click, key, input, calls, results }) => {
    for (const width of [200, 320]) {
      assert.equal(getRow(draw(width), "session-query").label, "Search sessions");
    }
    click(getRow(draw(), "filter-running"));
    const liveList = results(), stale = liveList.kids[0];
    liveList.scroll.y = 24 * 48;
    delete liveList.scroll.at;
    input.edit("   ", cx);
    await cx.settle();
    assert.deepEqual(calls, []);
    const pasted = 'tool:codex "test cases" ✓';
    input.edit(pasted, cx);
    click(stale);
    assert.match(draw().flat(Infinity).join(" "), /Searching/);
    await cx.settle();
    assert.equal(calls[0].q, pasted);
    assert.equal(calls[0].state, "running");
    assert.deepEqual(getRow(draw(), "filter-all").flat(Infinity), ["All", "2"]);
    assert.equal(results().kids.length, 1);
    assert.match(results().kids[0].label, /Assistant.*I added tests/);
    assert.notEqual(results().scroll, liveList.scroll);
    key(getRow(draw(), "session-filters"), "right");
    key(getRow(draw(), "session-filters"), "right");
    await cx.settle();
    assert.equal(calls.at(-1).state, undefined);
    assert.equal(results().kids.length, 2);
    const hit = results().kids[0];
    for (const detail of ["You", "Add test cases", "codex-regular", "aspen", "2 matches", "Saved"]) assert.ok(hit.label.includes(detail), detail);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
    const oldSort = getRow(draw(), "search-sort"), beforeClear = calls.length;
    click(getRow(draw(200), "clear-search"));
    click(oldSort);
    await cx.settle();
    assert.equal(calls.length, beforeClear, "a queued sort cannot restart a cleared query");
    assert.equal(input.value(), "");
    assert.equal(getRow(draw(320), "filter-running").selected, true);
    assert.equal(results().scroll, liveList.scroll);
    assert.equal(results().scroll.y, 24 * 48);
    assert.equal(results().scroll.at, undefined);
    assert.equal(results().kids.length, 40);
    click(hit);
    assert.deepEqual(app.overlays, []);
  }, list);
});

await testAsync("inline search pages and sorts by identity, then opens the selected transcript without focusing or resuming", () => {
  const hits = Array.from({ length: 36 }, (_, i) => searchHit(String(i), { role: i ? "assistant" : "user", time: i }));
  return searchPanel(({ offset, limit, sort }) => {
    const ordered = sort === "best" ? [hits[0], ...hits.slice(1).reverse()] : hits.slice().reverse();
    return searchPage(ordered.slice(offset, offset + limit), offset + limit < hits.length);
  }, async ({ panel, draw, cx, click, key, input, calls, results }) => {
    input.edit("test", cx);
    await cx.settle();
    assert.equal(results().kids.length, 30);
    assert.ok(results().kids[0].highlight);
    assert.equal(results().kids[29].length, 0, "offscreen rows keep a placeholder");
    key(getRow(draw(), "session-search"), "down");
    assert.equal(results().scroll.at, 1);
    assert.ok(results().kids[1].highlight);
    assert.match(getRow(draw(), "search-sort").label, /Best match/);
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    assert.equal(calls.at(-1).sort, "recent");
    assert.ok(results().kids[0].highlight);
    click(getRow(draw(), "search-more"));
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(results().kids.length, 36);
    assert.equal(getRow(draw(), "search-more"), undefined);
    click(getRow(draw(), "repo-search"));
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    assert.equal(input.value(), "test");
    assert.ok(results().kids[0].highlight);
    input.handlers.submit({}, cx);
    const props = app.overlays.pop().props;
    assert.equal(props.step, "search");
    assert.deepEqual(props.hit, { ...hits[35], key: '["","35"]', machine: "", sourceKey: "35", process: undefined });
    panel.focusCommand();
    assert.equal(input.focused, true);
    assert.ok(results().kids[0].highlight);
    click(results().kids[1]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "34");
    assert.ok(results().kids[1].highlight);
    assert.deepEqual(app.runs, []);
    key(getRow(draw(), "session-search"), "escape");
    assert.equal(input.value(), "");
    assert.ok(getRow(draw(), "sessions-empty"));
    input.edit("test", cx);
    await cx.settle();
    const scroll = results().scroll;
    delete scroll.at;
    input.edit("tests", cx);
    await cx.settle();
    assert.equal(results().scroll.at, 0, "reveal the first match even when a new query returns the same first row");
  });
});

await testAsync("return from Insights restores only the originating sidebar search and requests fresh rows", () => {
  const rows = Array.from({ length: 36 }, (_, i) => searchHit(String(i), {
    time: 50 - i, sessionRevision: "r", turn: "t", anchor: "a", state: "running", terminal: "t" + i,
  }));
  return searchPanel(({ q, offset, limit }) => q === "test" ? searchPage(rows.slice(offset, offset + limit), !offset)
    : searchPage([searchHit("different")]), async ({ panel, draw, cx, click, input, calls, results }) => {
    input.edit(" test ", cx);
    click(getRow(draw(), "filter-running"));
    click(getRow(draw(), "search-sort"));
    await cx.settle();
    click(getRow(draw(), "search-more"));
    await cx.settle();
    const list = results();
    list.scroll.y = 29 * 64;
    click(list.kids[30]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "30");
    panel.rememberSearch();
    click(getRow(draw(), "repo-search"));
    assert.deepEqual(app.overlays.pop().props, { step: "search" });
    input.edit("other", cx);
    click(getRow(draw(), "filter-all"));
    await cx.settle();
    list.scroll.y = 0;
    click(results().kids[0]);
    assert.equal(app.overlays.pop().props.hit.sourceKey, "different");
    click(getRow(draw(), "view-spaces"));
    input.focused = false;
    rows[30].excerpt = "fresh match";
    panel.returnSearch(cx);
    assert.equal(input.value(), " test ");
    assert.equal(input.focused, true);
    assert.doesNotMatch(draw().flat(Infinity).join(" "), /Add test cases/);
    await cx.settle();
    assert.equal(calls.at(-1).offset, 30);
    assert.equal(calls.at(-1).q, "test");
    assert.equal(calls.at(-1).state, "running");
    assert.equal(calls.at(-1).sort, "recent");
    const restored = results();
    assert.equal(restored.kids[30].highlight, true);
    assert.equal(restored.scroll.at, 30, "reveal through row 30 to put row 29 at the top of the 96 px viewport");
    assert.ok(getRow(draw(), "filter-running").selected);
    assert.deepEqual(app.runs, []);
    assert.deepEqual(app.overlays, []);
  });
});

await testAsync("search reports unavailable and empty history, retries, and ignores stale rows while typing", () => {
  let failed = true;
  return searchPanel(({ q }) => failed ? { error: "History unavailable" } : searchPage(q === "test" ? [searchHit("one")] : []),
    async ({ draw, cx, click, input, results }) => {
      input.edit("test", cx);
      await cx.settle();
      assert.match(draw().flat(Infinity).join(" "), /History unavailable/);
      failed = false;
      click(getRow(draw(), "search-retry"));
      await cx.settle();
      const old = results().kids[0];
      input.edit("missing", cx);
      click(old);
      await cx.settle();
      assert.deepEqual(app.overlays, []);
      assert.match(draw().flat(Infinity).join(" "), /No matches/);
      await withStandIn("machines", () => [{ name: "studio", layout: "unavailable" }], async () => {
        assert.match(draw().flat(Infinity).join(" "), /studio.*offline/i);
      });
    });
});

await testAsync("Sessions shows two-line results across folds and opens the exact pane or child preview", async () => {
  const lead = agent("Lead", main, { active: true, status: "working" });
  lead.ps[0].program.icon = "icons/claude.svg";
  const kept = agent("Kept", feat, { branch: "feat/x", status: "idle" });
  const other = agent("Other", setup, { status: "done" });
  other.ps[0].program = { agent: true, name: "Antigravity", icon: "icons/antigravity.svg" };
  const workers = [
    { address: "child", parent: "Lead-t0", state: "live", status: "blocked", name: "Choose", cwd: main,
      program: { name: "Codex", icon: "icons/codex.svg" },
      report: { state: "blocked", kind: "question", app: "Codex" } },
    { address: "Kept-t0", parent: "child", state: "live", status: "done" },
    { address: "Other-t0", state: "live", status: "done" },
  ];
  const reports = [{ address: "child", status: "blocked", since: Date.now() - 4 * 60000 }];
  await withStandIn("agents", () => reports, () => withStandIn("machines", () => [{ name: "dev", layout: "unavailable" }], () =>
    sessionsPanel([lead, kept, other], workers, ({ panel, click, key, draw }) => {
      const before = [...storage];
      panel.folded.add("kit/aspen");
      panel.herds.add("session-Lead-p0");
      const spaces = draw();
      assert.equal(getRow(spaces, "view-spaces").selected, true);
      assert.equal(getRow(spaces, "session-Lead-p0"), undefined);
      click(getRow(spaces, "view-sessions"));
      const tree = draw();
      assert.equal(getRow(tree, "view-sessions").selected, true);
      assert.ok(getRow(tree, "space-accounts") && getRow(tree, "space-new") && getRow(tree, "waiting"));
      assert.match(getRow(tree, "machine-dev").label, /Unavailable/);
      const rows = getRow(tree, "sessions-list").kids;
      assert.deepEqual(rows.map((row) => row.flat(Infinity)), [
        ["Lead", "aspen › main", "Running"], ["Choose", "4m", "aspen › main", "Blocked · Question"],
        ["Kept", "aspen › feat/x", "Completed · Read"], ["Other", "setup › main", "Completed · Unread"],
      ]);
      assert.equal(rows[0].fillColor, "selected");
      assert.deepEqual(images(rows[0]), ["activity", "claude"]);
      assert.deepEqual(images(rows[1]), ["message-square-warning", "corner-down-right", "codex"]);
      assert.deepEqual(images(rows[2]), ["circle-check", "corner-down-right"]);
      assert.deepEqual(images(rows[3]), ["circle-check", "antigravity", "dot-done"]);
      assert.equal(rows[1].tip, rows[1].label);
      for (const text of ["Sub-agent", "Lead", "Choose", "Codex", main, "Blocked · Question", "4m"]) assert.ok(rows[1].label.includes(text), text);
      assert.doesNotMatch(rows[2].label, /Idle/);
      panel.focusCommand();
      assert.ok(rows[0].focusHandle.is_focused());
      rows[1].focusHandle.focus();
      const narrow = getRow(draw(200), "sessions-list").kids[1];
      assert.ok(narrow.flat(Infinity).includes("Question"));
      assert.ok([...nodes(narrow)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(narrow.tip)));
      assert.deepEqual(app.runs, []);
      click(narrow);
      const current = getRow(draw(), "sessions-list").kids;
      current[2].focusHandle.focus();
      key(current[2], "enter");
      click(current[3]);
      assert.deepEqual(app.runs, [
        ["terminal.peek", { terminal: "child" }], ["pane.focus", { pane: "Kept-p0" }], ["pane.focus", { pane: "Other-p0" }],
      ]);
      const rail = draw(199);
      assert.equal(getRow(rail, "view-spaces"), undefined);
      assert.match(getRow(rail, "space-Lead").label, /^1\. Lead/);
      assert.ok(getRow(rail, "waiting").tip.includes("1 unread"));
      assert.equal(getRow(draw(320), "view-sessions").selected, true);
      key(getRow(draw(), "view-switch"), "left");
      assert.equal(getRow(draw(), "view-spaces").selected, true);
      assert.equal(getRow(draw(), "session-Lead-p0"), undefined);
      assert.deepEqual([[...panel.folded], [...panel.herds], [...storage]], [["kit/aspen"], ["session-Lead-p0"], before]);
    })));
});

await testAsync("Sessions and Spaces keep separate scroll positions and last keyboard rows", () => {
  const list = Array.from({ length: 100 }, (_, i) => agent(`Task ${i}`, main, { active: i === 60, status: "working" }));
  return sessionsPanel(list, [], ({ panel, cx, draw, click, key, tick }) => {
    const spaces = draw(), tree = getRow(spaces, "spaces-list").scroll;
    assert.equal(tree.at, 62);
    panel.focusCommand();
    getRow(spaces, "session-Task 21-p0").focusHandle.focus();
    key(spaces, "tab");
    click(getRow(draw(), "view-sessions"));
    const results = getRow(draw(), "sessions-list");
    assert.notEqual(results.scroll, tree);
    assert.equal(results.scroll.at, 60);
    assert.equal(tree.at, 23);
    results.scroll.y = 48 * 30;
    results.wheel({}, cx);
    tick(16);
    const rows = getRow(draw(), "sessions-list").kids;
    assert.equal(rows.length, 100);
    assert.ok(images(rows[30]).length && !images(rows[55]).length);
    assert.ok(rows.every((row) => row.tabIndex === 0 && row.height === 48));
    rows[89].focusHandle.focus();
    key(rows[89], "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Task 89-p0" }]]);
    key(draw(), "tab");
    click(getRow(draw(), "view-spaces"));
    assert.equal(results.scroll.at, 89);
    delete results.scroll.at;
    delete tree.at;
    const back = draw();
    assert.equal(getRow(back, "spaces-list").scroll, tree);
    assert.equal(tree.at, undefined);
    panel.focusCommand();
    assert.ok(getRow(back, "session-Task 21-p0").focusHandle.is_focused());
    key(getRow(draw(), "view-switch"), "right");
    const again = getRow(draw(), "sessions-list");
    assert.equal(again.scroll, results.scroll);
    assert.equal(again.scroll.at, undefined);
    panel.focusCommand();
    assert.ok(again.kids[89].focusHandle.is_focused());
  });
});

await testAsync("a stale Sessions click or Enter cannot open a moved, replaced or resumed result", async () => {
  for (const change of ["exit", "resume", "reparent", "checkout", "pane", "terminal"]) {
    const lead = agent("Lead", main, { status: "working" });
    const kept = agent("Kept", main, { status: "done" });
    kept.ps[0].title = "Lead";
    const worker = { address: "Kept-t0", parent: "Lead-t0", state: "live", status: "done" };
    const list = [lead, kept, agent("Other", main, { status: "working" })];
    await sessionsPanel(list, [worker], ({ draw, key, click }) => {
      click(getRow(draw(), "view-sessions"));
      const stale = getRow(draw(), "sessions-list").kids[1];
      stale.focusHandle.focus();
      if (change === "exit") { worker.state = "exited"; list.splice(1, 1); }
      if (change === "resume") kept.ps[0].status = worker.status = "working";
      if (change === "reparent") worker.parent = "Other-t0";
      if (change === "checkout") kept.ps[0].cwd = feat;
      if (change === "pane") kept.ps[0].pane = "different";
      if (change === "terminal") kept.ps[0].terminal = "different";
      click(stale);
      key(stale, "enter");
      assert.deepEqual(app.runs, [], change);
    });
  }
});

await testAsync("a replacement process invalidates a Sessions row even without an agent timestamp", () => {
  const work = agent("Work", main, { status: "working" });
  const raw = { address: "Work-t0", state: "live", status: "working", foreground: { pid: 100 } };
  return sessionsPanel([work], [raw], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const stale = getRow(draw(), "sessions-list").kids[0];
    stale.focusHandle.focus();
    raw.foreground.pid = 101;
    click(stale);
    key(stale, "enter");
    assert.deepEqual(app.runs, []);
    click(getRow(draw(), "sessions-list").kids[0]);
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Work-p0" }]]);
  });
});

await testAsync("a new tool or turn on the same terminal invalidates a running result", async () => {
  const work = agent("Work", main, { status: "working" });
  const report = { address: "Work-t0", status: "working", since: Date.now() - 5000 };
  await withStandIn("agents", () => [report], () => sessionsPanel([work], [], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const stale = getRow(draw(), "sessions-list").kids[0];
    stale.focusHandle.focus();
    work.ps[0].program = { agent: true, key: "codex", name: "Codex" };
    click(stale);
    key(stale, "enter");
    const current = getRow(draw(), "sessions-list").kids[0];
    current.focusHandle.focus();
    report.since += 1000;
    click(current);
    key(current, "enter");
    assert.deepEqual(app.runs, []);
  }));
});

await testAsync("Sessions filters show live counts, keep their choice and reject results hidden before activation", () => {
  const work = agent("Work", main, { status: "working", active: true });
  const done = agent("Done", feat, { status: "idle" });
  const child = { address: "child", name: "Help", parent: "Work-t0", state: "live", status: "blocked" };
  return sessionsPanel([work, done], [child, { address: "Done-t0", state: "live", status: "done" }], ({ draw, click, key }) => {
    const before = [...storage];
    click(getRow(draw(), "view-sessions"));
    const tree = draw(320);
    assert.deepEqual(getRow(tree, "session-tabs").kids.map((tab) => tab.flat(Infinity)), [
      ["All", "3"], ["Blocked", "1"], ["Running", "1"], ["Completed", "1"],
    ]);
    const stale = getRow(tree, "sessions-list").kids[0];
    click(getRow(tree, "filter-blocked"));
    stale.focusHandle.focus();
    click(stale);
    key(stale, "enter");
    assert.deepEqual(app.runs, []);
    assert.deepEqual(getRow(draw(), "sessions-list").kids.map((x) => x.flat(Infinity)[0]), ["Help"]);
    key(getRow(draw(), "session-filters"), "right");
    assert.equal(getRow(draw(), "filter-running").selected, true);
    click(getRow(draw(), "view-spaces"));
    assert.equal(getRow(draw(), "session-filters"), undefined);
    click(getRow(draw(), "view-sessions"));
    assert.equal(getRow(draw(), "filter-running").selected, true);
    assert.deepEqual([...storage], before);
    child.status = "working";
    assert.deepEqual(getRow(draw(), "filter-running").flat(Infinity), ["Running", "2"]);
    click(getRow(draw(), "filter-blocked"));
    const empty = draw();
    assert.equal(getRow(empty, "filter-blocked").selected, true);
    assert.deepEqual(getRow(empty, "sessions-empty").flat(Infinity), ["No blocked sessions", "2 running · 1 completed", "Show all sessions"]);
    click(getRow(empty, "show-all"));
    assert.equal(getRow(draw(), "filter-all").selected, true);
    assert.equal(getRow(draw(), "sessions-list").kids.length, 3);
  });
});

await testAsync("a worker without a folder on another machine never borrows its parent's path", () => {
  const lead = agent("Lead", "/remote/project", { machine: "dev", status: "working" });
  const child = { address: "local", parent: "Lead-t0", state: "live", status: "working", machine: null };
  return sessionsPanel([lead], [child], ({ draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    const result = getRow(draw(), "sessions-list").kids[1];
    assert.deepEqual(result.flat(Infinity), ["local", "Local", "Running"]);
    assert.doesNotMatch(result.label, /dev|\/remote\/project/);
  });
});

await testAsync("filtering out the active pane preserves the last keyboard row in Sessions", () => {
  const list = ["A", "B", "C"].map((id) => agent(id, main, { active: id === "A", status: "working" }));
  return sessionsPanel(list, [], ({ draw, click, panel }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-running"));
    const rows = getRow(draw(), "sessions-list").kids;
    panel.focusCommand();
    rows[2].focusHandle.focus();
    draw();
    list[0].ps[0].status = "blocked";
    click(getRow(draw(), "view-spaces"));
    click(getRow(draw(), "view-sessions"));
    const remaining = getRow(draw(), "sessions-list").kids;
    panel.focusCommand();
    assert.ok(remaining[1].focusHandle.is_focused(), "return to C");
  });
});

await testAsync("sidebar tabs handle repeated arrows before repaint and leave modified arrows alone", () =>
  sessionsPanel([], [], ({ draw, key, click, cx }) => {
    const views = getRow(draw(), "view-switch");
    views.keyDown({ key: "right", keystroke: "cmd-right" }, cx);
    assert.equal(getRow(draw(), "view-spaces").selected, true, "leave Cmd-Right to the host");
    const current = getRow(draw(), "view-switch");
    key(current, "right");
    key(current, "left");
    assert.equal(getRow(draw(), "view-spaces").selected, true);
    click(getRow(draw(), "view-sessions"));
    const filters = getRow(draw(), "session-filters");
    key(filters, "right");
    key(filters, "right");
    assert.equal(getRow(draw(), "filter-running").selected, true);
  }));

await testAsync("an overlay opened from the pane leaves focus there when the Sessions filter is empty", () =>
  sessionsPanel([agent("Work", main, { status: "working", active: true })], [], ({ panel, draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-blocked"));
    const filter = getRow(draw(), "session-filters").focusHandle;
    panel.openAccounts();
    panel.focusCommand();
    assert.equal(filter.is_focused(), false, "closing Accounts keeps the pane's keyboard");
    panel.focusCommand();
    assert.equal(filter.is_focused(), true, "pane navigation can still enter an empty list");
  }));

await testAsync("switching between equal-sized filters paints the start after a long scroll", () => {
  const list = Array.from({ length: 80 }, (_, i) => agent(`Task ${i}`, main, { status: i < 40 ? "blocked" : "working" }));
  return sessionsPanel(list, [], ({ draw, click, key, tick, cx }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-blocked"));
    const blocked = getRow(draw(), "sessions-list");
    blocked.scroll.y = 48 * 30;
    blocked.wheel({}, cx);
    tick(16);
    tick(16);
    key(getRow(draw(), "session-filters"), "right");
    const running = getRow(draw(), "sessions-list");
    assert.equal(running.scroll.at, 0);
    running.scroll.y = 0;
    tick(16);
    assert.ok(getRow(draw(), "sessions-list").kids[0].flat(Infinity).includes("Task 40"));
  });
});

await testAsync("the compact session picker cancels with Escape and survives the numbered rail", () => {
  const list = [agent("Work", main, { status: "working" }), agent("Help", setup, { status: "blocked" })];
  return sessionsPanel(list, [], ({ draw, click, key }) => {
    click(getRow(draw(), "view-sessions"));
    const compact = draw(319);
    assert.equal(getRow(compact, "session-tabs"), undefined);
    assert.deepEqual(getRow(compact, "session-picker").flat(Infinity), ["All", "2"]);
    assert.deepEqual(getRow(compact, "waiting").flat(Infinity), ["Next waiting"]);
    click(getRow(compact, "session-picker"));
    const menu = draw(268);
    assert.deepEqual(getRow(menu, "filter-options").kids.map((row) => row.flat(Infinity)), [
      ["All", "2"], ["Blocked", "1"], ["Running", "1"], ["Completed", "0"],
    ]);
    key(getRow(menu, "session-picker"), "down");
    assert.equal(getRow(draw(), "filter-blocked").highlight, true);
    const trigger = getRow(draw(), "session-picker");
    key(trigger, "down");
    key(trigger, "down");
    assert.equal(getRow(draw(), "filter-completed").highlight, true, "repeated keys before repaint");
    key(getRow(draw(), "session-picker"), "escape");
    assert.equal(getRow(draw(), "filter-options"), undefined);
    assert.deepEqual(getRow(draw(), "session-picker").flat(Infinity), ["All", "2"]);
    click(getRow(draw(), "session-picker"));
    key(getRow(draw(), "session-picker"), "up");
    key(getRow(draw(), "session-picker"), "enter");
    const small = draw(200);
    assert.equal(getRow(small, "filter-options"), undefined);
    assert.deepEqual(getRow(small, "session-picker").flat(Infinity), ["Completed", "0"]);
    assert.deepEqual(getRow(small, "waiting").flat(Infinity), []);
    assert.deepEqual(images(getRow(small, "waiting")), ["arrow-right"]);
    click(getRow(small, "session-picker"));
    click(getRow(draw(), "filter-running"));
    const rail = draw(199);
    assert.equal(getRow(rail, "session-picker"), undefined);
    assert.match(getRow(rail, "space-Help").label, /^2\. Help/);
    assert.equal(getRow(draw(320), "filter-running").selected, true);
    assert.deepEqual(app.runs, []);
  });
});

await testAsync("Next waiting reveals a hidden child in All and still visits raw idle unread outside the results", () => {
  const list = [agent("Work", main, { active: true, status: "working" }), agent("Unread", setup, { status: "done" })];
  const child = { address: "child", parent: "Work-t0", name: "Help", state: "live", status: "blocked" };
  return sessionsPanel(list, [child, { address: "Unread-t0", state: "live", status: "idle" }], ({ draw, click }) => {
    click(getRow(draw(), "view-sessions"));
    click(getRow(draw(), "filter-running"));
    click(getRow(draw(268), "waiting"));
    let tree = draw(320);
    assert.equal(getRow(tree, "filter-all").selected, true);
    assert.equal(getRow(tree, "sessions-list").scroll.at, 1);
    assert.deepEqual(app.runs, [["terminal.peek", { terminal: "child" }]]);
    child.status = "working";
    click(getRow(draw(), "filter-completed"));
    click(getRow(draw(), "waiting"));
    tree = draw();
    assert.equal(getRow(tree, "filter-all").selected, true);
    assert.deepEqual(getRow(tree, "filter-completed").flat(Infinity), ["Completed", "0"]);
    assert.equal(getRow(tree, "sessions-list").kids.length, 2);
    assert.deepEqual(app.runs.at(-1), ["pane.focus", { pane: "Unread-p0" }]);
    child.status = "blocked";
    click(getRow(draw(), "filter-blocked"));
    click(getRow(draw(), "waiting"));
    assert.equal(getRow(draw(), "filter-blocked").selected, true, "a visible target keeps its filter");
  });
});

await testAsync("a resumed result returns focus to its filter without activating the next same-title result", async () => {
  for (const width of [320, 200]) {
    const first = agent("Check", main, { status: "idle" }), second = agent("Other", setup, { status: "done" });
    second.ps[0].title = "Check";
    const raw = { address: "Check-t0", state: "live", status: "done" };
    await sessionsPanel([first, second], [raw, { address: "Other-t0", state: "live", status: "done" }], ({ draw, key, click }) => {
      click(getRow(draw(), "view-sessions"));
      click(getRow(draw(), "filter-completed"));
      const tree = draw(width);
      const old = getRow(tree, "sessions-list").kids[0];
      old.focusHandle.focus();
      key(tree, "tab");
      draw();
      first.ps[0].status = raw.status = "working";
      key(old, "enter");
      const changed = draw();
      const filter = getRow(changed, width === 320 ? "session-filters" : "session-picker");
      assert.ok(filter.focusHandle.is_focused());
      const remaining = getRow(changed, "sessions-list").kids;
      assert.deepEqual(remaining.map((row) => row.flat(Infinity)[1]), ["setup › main"]);
      key(remaining[0], "enter");
      assert.deepEqual(getRow(changed, "session-resumed").flat(Infinity), ["Check resumed.", "aspen › main", "Show running sessions"]);
      click(getRow(changed, "show-running"));
      const running = draw(320);
      assert.equal(getRow(running, "filter-running").selected, true);
      assert.equal(getRow(running, "session-resumed"), undefined);
      assert.deepEqual(getRow(running, "sessions-list").kids.map((row) => row.flat(Infinity)[1]), ["aspen › main"]);
      assert.deepEqual(app.runs, []);
      getRow(running, "sessions-list").kids[0].focusHandle.focus();
      first.ps[0].status = raw.status = "blocked";
      const moved = draw(320, (frame) => getRow(frame, "view-switch").focusHandle.focus());
      assert.ok(getRow(moved, "view-switch").focusHandle.is_focused(), "a later focus change wins");
    });
  }
});

// Render from mutable Herdr reports so an event can land before or after a redraw.
async function waitingPanel(list, workers, check) {
  const cx = pressContext(), panel = drawPanel();
  const { group } = run(list, workers)[0];
  const id = `summary-${group.id}`;
  const [primary, other] = group.places;
  panel.sessions.refresh = () => {};
  panel.folded = new Set([group.key, ...group.places.map((x) => x.key)]);
  panel.herds.add(primary.entries[0].id);
  storage.clear();
  storage.set("workbench-spaces.folded", JSON.stringify([...panel.folded]));
  app.runs = [];
  let focused = id;
  const handle = (name) => ({ is_focused: () => focused === name, focus: () => { focused = name; } });
  panel.focus.handles.set(id, handle(id));
  panel.focus.menuFocus = handle("menu");
  panel.focus.keyboard = true;
  panel.scroll.scroll_to_item = (at) => { panel.scroll.at = at; };
  globalThis.sidebarWidth = 268;
  const draw = () => panel.render(cx);
  const menu = () => getRow(draw(), "waiting-anchor");
  const key = (row, key) => row.keyDown({ key, keystroke: key }, cx);
  const open = () => key(getRow(draw(), id), "enter");
  await withStandIn("home", () => home, () => withStandIn("spaces", () => list.map((x) => x.s), () =>
    withStandIn("panes", () => list.flatMap((x) => x.ps), () => withStandIn("terminals", () => workers, () =>
      check({ panel, cx, group, primary, other, id, draw, menu, key, open, focused: () => focused })))));
  storage.clear();
}

await testAsync("R6 shows the folded count's totals, paths and priority order, then Escape returns to the count without a visit", () => waitingPanel([
  agent("Check workspace data", main, { status: "working", active: true }),
  agent("Earlier result", main, { status: "done" }),
  agent("Review saved filters", `${aspen}/feat-saved-filters`, { branch: "feat/saved-filters", status: "done" }),
  agent("Fix filter", `${aspen}/feat-saved-filters`, { branch: "feat/saved-filters", status: "blocked" }),
  agent("Outside", setup, { status: "blocked" }),
], [
  { address: "migration", parent: "Check workspace data-t0", state: "live", name: "Approve migration", status: "blocked", program: { name: "Codex" } },
  { address: "helper", parent: "Check workspace data-t0", state: "live", status: "done" },
], ({ panel, cx, group, primary, id, draw, menu, key, open, focused }) => {
  const before = [...storage], count = getRow(draw(), id);
  assert.deepEqual(panel.focus.listed.slice(0, 2), [group.id, id]);
  const totals = "2 worktrees · 4 sessions · 2 sub-agents";
  assert.ok(count.tip.includes(totals) && count.label.includes("Needs you 2 · Done, unread 2 · Working 1 · Idle 1"));
  assert.ok([...nodes(count)].some((el) => Array.isArray(el.popup) && el.popup.flat(Infinity).includes(count.tip)));
  open();
  const anchor = menu();
  assert.equal(anchor?.focusHandle, panel.focus.menuFocus, "only the sidebar anchor can hold focus in Herdr");
  const popup = getRow(anchor, "waiting-popup").popup;
  assert.equal(Object.hasOwn(popup, "focusHandle") || Object.hasOwn(popup, "keyDown"), false);
  assert.equal(focused(), "menu");
  const rows = getRow(popup, "waiting-list").kids;
  assert.deepEqual(rows.map((row) => row.flat(Infinity)), [
    ["Approve migration", "Needs you", "main / Check workspace data"], ["Fix filter", "Needs you", "feat/saved-filters"],
    ["Earlier result", "Unread", "main"], ["Review saved filters", "Unread", "feat/saved-filters"],
  ]);
  assert.ok([totals, "1 working", "1 idle", "Esc to close"].every((text) => popup.flat(Infinity).includes(text)));
  key(anchor, "up");
  assert.equal(getRow(menu(), "waiting-list").kids.at(-1).highlight, true);
  const scroll = getRow(menu(), "waiting-list").scroll;
  assert.equal(scroll.at, 3);
  const beforeRedraw = menu();
  key(beforeRedraw, "down");
  key(beforeRedraw, "down");
  assert.equal(getRow(menu(), "waiting-list").kids[1].highlight, true);
  key(menu(), "escape");
  assert.equal(focused(), id);
  assert.equal(menu(), undefined);
  assert.deepEqual([app.runs, [...storage], panel.jump, panel.folded.has(group.key)], [[], before, null, true]);
  assert.equal(getRow(draw(), group.id).fillColor, "selected");
  getRow(draw(), group.id).click(null, cx);
  const chip = getRow(draw(), `summary-${primary.id}`);
  const target = getRow(chip, `click-summary-${primary.id}`);
  assert.ok(target, "a press must reach the count before the row releases keyboard focus");
  let stopped = 0;
  const pointer = { ...cx, stop_propagation() { stopped++; } };
  target.presses.left[0](null, pointer);
  target.click(null, pointer);
  assert.equal(stopped, 2);
  assert.ok(panel.folded.has(primary.key));
  assert.deepEqual(getRow(menu(), "waiting-list").kids.map((row) => row.flat(Infinity)[0]), ["Approve migration", "Earlier result"]);
  assert.equal(getRow(menu(), "waiting-list").scroll, scroll);
  assert.equal(scroll.at, 0);
  getRow(menu(), "waiting-list").kids[1].click(null, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: "Earlier result-p0" }]]);
}));

await testAsync("a waiting jump reveals and scrolls to the exact hidden grandchild, then Next waiting advances globally", () => waitingPanel([
  agent("Lead", main, { status: "working", active: true }), agent("Other", feat), agent("Outside", setup, { status: "blocked" }),
], [
  { address: "a", parent: "Lead-t0", state: "live", status: "working", name: "Prepare" },
  { address: "b", parent: "a", state: "live", status: "blocked", name: "Choose" },
  { address: "c", parent: "a", state: "live", status: "blocked", name: "Approve" },
], ({ panel, primary, other, draw, menu, key, open }) => {
  panel.keepShut = "b";
  open();
  assert.ok(getRow(menu(), "waiting-list").flat(Infinity).includes("main / Lead / Prepare"));
  key(menu(), "enter");
  const tree = draw();
  assert.equal(menu(), undefined);
  assert.deepEqual([...panel.folded], [other.key]);
  assert.ok(panel.herds.has(primary.entries[0].id), "the stored session fold is unchanged");
  assert.ok(getRow(tree, "sub-b"));
  assert.equal(panel.scroll.at, 4);
  panel.showNextWaiting();
  draw();
  assert.equal(panel.scroll.at, 5);
  panel.showNextWaiting();
  assert.deepEqual(app.runs, [
    ["terminal.peek", { terminal: "b" }], ["terminal.peek", { terminal: "c" }], ["pane.focus", { pane: "Outside-p0" }],
  ]);
}));

await testAsync("waiting children use their own checkout without borrowing a branch from the parent", () => waitingPanel([
  agent("Lead", main), agent("Kept", feat, { status: "done", branch: null }),
], [
  { address: "worker", parent: "Lead-t0", state: "live", status: "blocked", cwd: feat },
  { address: "Kept-t0", parent: "Lead-t0", state: "live" },
], ({ open, menu }) => {
  open();
  const rows = getRow(menu(), "waiting-list").kids;
  for (const row of rows) {
    assert.doesNotMatch(row.tip, / · main · /);
    assert.match(row.flat(Infinity).at(-1), /feat-x.*Lead/);
  }
  assert.equal(rows[1].flat(Infinity)[0], "Kept");
}));

await testAsync("a preview that exits stops hiding the selected child of another folded session", () => {
  const preview = { address: "preview", parent: "Other-t0", state: "live", status: "blocked" };
  return waitingPanel([agent("Lead", main), agent("Kept", main, { active: true }), agent("Other", main)], [
    { address: "Kept-t0", parent: "Lead-t0", state: "live" }, preview,
  ], ({ open, menu, key, draw }) => {
    open();
    key(menu(), "enter");
    assert.ok(getRow(draw(), "sub-preview"));
    preview.state = "exited";
    assert.ok(getRow(draw(), "sub-Kept-t0"));
  });
});

await testAsync("a stale waiting choice never opens a replacement, even if it moves inside the same repository before Enter", async () => {
  for (const change of ["exit", "read", "reparent", "checkout", "pane", "tab", "terminal"]) {
    const lead = agent("Lead", main, { status: "working", active: true });
    const other = agent("Other", main, { status: "blocked" });
    const kept = agent("Kept", main, { status: "done" });
    const worker = { address: "Kept-t0", parent: "Lead-t0", state: "live", name: "Result" };
    const list = [lead, kept, other];
    await waitingPanel(list, [worker], ({ cx, menu, key, open }) => {
      open();
      key(menu(), "down");
      const stale = menu(), result = getRow(stale, "waiting-list").kids[1];
      assert.equal(result.highlight, true);
      if (change === "exit") { worker.state = "exited"; list.splice(1, 1); }
      if (change === "read") kept.ps[0].status = "idle";
      if (change === "reparent") { worker.parent = "Other-t0"; list.splice(1, 2, other, kept); }
      if (change === "checkout") lead.ps[0].cwd = feat;
      if (change === "pane") kept.ps[0].pane = "different";
      if (change === "tab") {
        kept.s.tabs.push({ id: "new-tab" });
        kept.ps[0].tab = "new-tab";
      }
      if (change === "terminal") kept.ps[0].terminal = "different";
      result.click(null, cx);
      key(stale, "enter");
      assert.deepEqual(app.runs, [], change);
      const fresh = menu();
      assert.ok(!getRow(fresh, "waiting-list").kids.some((row) => row.highlight === true), change);
      key(fresh, "enter");
      assert.deepEqual(app.runs, [], change);
      key(fresh, "down");
      key(menu(), "enter");
      assert.deepEqual(app.runs, [["pane.focus", { pane: "Other-p0" }]], change);
    });
  }
});

await testAsync("the waiting list fits a short zoomed window and scrolls between its header and footer", () =>
  waitingPanel([agent("Lead", main, { status: "blocked" }), agent("Other", main, { status: "done" })], [],
    ({ open, menu, key, panel }) => {
      app.viewport = { width: 560, height: 400 };
      app.zoom = 2;
      try {
        open();
        const popup = getRow(menu(), "waiting-menu"), list = getRow(popup, "waiting-list");
        assert.equal(popup.width, 264);
        assert.equal(list.maxHeight, 85);
        assert.equal(list.overflow, "overflow_y_scroll");
        assert.equal(getRow(popup, "bar-waiting-list").scrollMode, "always");
        assert.equal(list.scroll, panel.menuScroll);
        key(menu(), "up");
        assert.equal(getRow(menu(), "waiting-list").scroll.at, 1);
        app.viewport = { width: 780, height: 345 };
        app.zoom = 3;
        const compact = getRow(menu(), "waiting-menu");
        assert.ok(getRow(compact, "waiting-list").maxHeight >= 60);
        assert.ok(getRow(compact, "close-waiting"));
        assert.equal(getRow(compact, "waiting-footer"), undefined);
        app.viewport.height = 270;
        const tiny = getRow(menu(), "waiting-menu");
        assert.equal(getRow(tiny, "waiting-list").maxHeight, 72);
        assert.equal(getRow(tiny, "waiting-header"), undefined);
        key(menu(), "escape");
        assert.equal(menu(), undefined);
      } finally {
        delete app.viewport;
        delete app.zoom;
      }
    }));

await testAsync("a live menu keeps the same highlighted terminal across reordering and focuses the kept pane", () => {
  const lead = agent("Lead", main, { status: "working" });
  const others = Array.from({ length: 4 }, (_, i) => agent("Other" + i, main));
  return waitingPanel([lead, agent("Kept", main, { status: "done" }), ...others], [
    { address: "Kept-t0", parent: "Lead-t0", state: "live", name: "Result" },
  ], ({ menu, key, open }) => {
    open();
    lead.ps[0].status = "blocked";
    assert.equal(getRow(menu(), "waiting-list").kids[1].highlight, true);
    for (const other of others) other.ps[0].status = "blocked";
    assert.equal(getRow(menu(), "waiting-list").kids[5].highlight, true);
    assert.equal(getRow(menu(), "waiting-list").scroll.at, 5);
    key(menu(), "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Kept-p0" }]]);
  });
});

await testAsync("the only waiting row can be the current session and an empty list is safe", () => {
  const current = agent("Current", main, { status: "blocked", active: true });
  return waitingPanel([current], [], ({ menu, key, open, panel }) => {
    panel.showNextWaiting();
    assert.deepEqual(app.runs, []);
    open();
    assert.equal(getRow(menu(), "waiting-list").kids.length, 1);
    current.ps[0].status = "idle";
    for (const k of ["down", "up", "enter"]) key(menu(), k);
    assert.ok(getRow(menu(), "waiting-list").flat(Infinity).includes("Nothing waiting"));
    key(menu(), "escape");
    open();
    current.ps[0].status = "blocked";
    key(menu(), "enter");
    assert.deepEqual(app.runs, [], "new work needs a fresh choice");
    key(menu(), "down");
    key(menu(), "enter");
    assert.deepEqual(app.runs, [["pane.focus", { pane: "Current-p0" }]]);
  });
});

await testAsync("one lookup uses live foregrounds, reads Claude metadata and calls hc only for incomplete records", async () => {
  const dir = mkdtempSync(join(tmpdir(), "foreground-"));
  const profile = join(dir, "accounts/claude-work/.claude");
  const open = [
    claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2"),
    space("Plan", [[{ cwd: main, terminal: "t3", program: { agent: true, key: "antigravity" } }]]),
    claudeIn("Fallback", main, "t4"),
  ];
  const args = [
    ["claude", "--resume", "old"], ["/bin/codex", "--no-daemon", "resume", "c1", "private prompt"],
    ["agy", "--conversation", "a1"], ["claude"],
  ];
  const raw = open.map(({ ps: [p] }, i) => ({
    address: p.terminal, state: "live", program: p.program, foreground: { pid: 100 + i, argv: args[i] },
  }));
  delete raw[3].foreground.pid;
  const calls = [], history = new SessionHistory("one"), cx = context();
  const exec = async (command, argv) => {
    calls.push([command, ...argv]);
    const env = { ...process.env, HOME: dir, PATH: `${dir}:${process.env.PATH}` };
    return { stdout: execFileSync(command, argv, { encoding: "utf8", env }) };
  };
  try {
    mkdirSync(join(profile, "sessions"), { recursive: true });
    const save = (sessionId) => writeFileSync(join(profile, "sessions/100.json"), JSON.stringify({ pid: 100, sessionId, cwd: main }));
    save("s1");
    writeFileSync(join(profile, "sessions/201.json"), JSON.stringify({ pid: 201, sessionId: "fallback", cwd: main }));
    writeFileSync(join(dir, "hc"), '#!/bin/sh\necho "$2" >> "$HOME/lookups"\necho \'{"foreground":{"pid":201,"name":"claude"}}\'\n', { mode: 0o755 });
    await withStandIn("appHome", () => join(dir, "test-app"), () => withStandIn("exec", exec, () => withStandIn("agents", () => [{ address: "t1", since: 10 }], async () => {
      const items = run(open);
      history.refresh(items, cx, raw);
      await cx.settle();
      assert.equal(calls.length, 1);
      assert.doesNotMatch(JSON.stringify(calls), /private prompt/);
      assert.deepEqual(readFileSync(join(dir, "lookups"), "utf8").trim().split("\n"), ["t4"]);
      assert.deepEqual(raw.map((t) => history.tracked.get(t.address).id), ["s1", null, null, "fallback"]);
      assert.deepEqual([history.tracked.get("t1").home, history.tracked.get("t1").folder], [profile, main]);
    })));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a removed account loses its recently closed sessions, and an account with a similar name keeps them", () => {
  const now = Date.now();
  const list = [["r", "claude-work"], ["x", "codex-work"], ["r", "claude-work-2"], ["r", "claude-default"], ["x", "codex-default"], ["a", "agy-1"]]
    .map(([kind, profile], i) => ({ ...closedRec(`s${i}`, now - i), kind, tool: profile.split("-")[0], profile }));
  for (const [account, gone] of [["claude-work", "s0"], ["codex-work", "s1"], ["claude-work-2", "s2"], ["claude-none", null]]) {
    localStorage.setItem("workbench-spaces.closed", JSON.stringify(list));
    new SessionHistory("one").forget(account, context());
    assert.deepEqual(JSON.parse(localStorage.getItem("workbench-spaces.closed")).map((r) => r.id), list.map((r) => r.id).filter((id) => id !== gone), account);
  }
  localStorage.setItem("workbench-spaces.closed", "[]");
});

await testAsync("the ID timer never treats resume arguments as a verified account", async () => {
  const history = new SessionHistory("one"), cx = context(), calls = [];
  const raw = [{ address: "t2", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "c1"] } }];
  await withStandIn("exec", async (...call) => { calls.push(call); return { stdout: "" }; }, () =>
    withStandIn("terminals", () => raw, async () => {
      history.refresh(run([codexIn("Audit", feat, "t2")]), cx, raw, [{ address: "t2", since: 42 }]);
      assert.equal(history.tracked.get("t2").activeAt, 42, "tracking uses the same agent snapshot as the rows");
      raw[0] = { address: "t2", state: "live", foreground: { pid: 201, argv: ["agy", "--conversation", "a1"] } };
      const replacement = space("Plan", [[{ cwd: main, terminal: "t2", program: { agent: true, key: "antigravity" } }]]);
      history.refresh(run([replacement]), cx, raw);
      await cx.settle();
      assert.equal(history.tracked.get("t2").id, null);
      raw[0].foreground.argv[2] = "a2";
      let redraws = 0;
      cx.notify = () => { redraws++; };
      history.resolveIds(cx, true);
      await cx.settle();
      assert.equal(history.tracked.get("t2").id, null);
      assert.equal(redraws, 0, "a background ID update has no visible row to redraw");
      assert.deepEqual(calls, []);
    }));
});

await testAsync("ten due Saved lists share one batch and each has its own ten newest results", async () => {
  const history = new SessionHistory("one"), cx = context(), calls = [];
  const paths = Array.from({ length: 10 }, (_, i) => `/repo ${i}`);
  const output = paths.slice(1).flatMap((path, i) => Array.from({ length: 12 }, (_, j) =>
    `x\t${i}-${j}\tcodex\tcodex-default\t${j}m\t${path}\tTitle`)).join("\n");
  await withStandIn("home", () => home, () => withStandIn("exec", async (cmd, args) => {
    calls.push([cmd, ...args]);
    return { code: 0, stdout: output };
  }, async () => {
    const states = paths.map((path) => history.loadSaved({ key: path, path, entries: [] }, cx));
    await cx.settle();
    assert.deepEqual(calls, [[bin, "--sessions-batch", ...paths]]);
    assert.deepEqual(states[0].list, []);
    for (const [i, state] of states.slice(1).entries()) {
      assert.deepEqual(state.list.map((r) => r.target), Array.from({ length: 10 }, (_, j) => `${i}-${j}`));
    }
  }));
});

await testAsync("saved lists survive an unavailable layout and forget closed places and their pending loads when local spaces are ready", async () => {
  const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers();
  const open = run([agent("Fix", main)]), other = run([agent("Notes", "/notes")])[0].place;
  const [here] = open[0].group.places;
  await withStandIn("exec", async (_cmd, argv) => {
    if (argv.at(-1) === "/notes") await slow.promise;
    return { code: 0, stdout: "" };
  }, async () => {
    history.loadSaved(here, cx);
    history.loadSaved(other, cx);
    await cx.sleep(0);
    await withStandIn("machines", () => [{ name: null, layout: "loading" }], () => history.refresh([], cx));
    assert.equal(history.saved.size, 2);
    await withStandIn("machines", () => [{ name: null, layout: "ready" }, { name: "remote", layout: "loading" }], () => history.refresh(open, cx));
    slow.resolve();
    await cx.settle();
    assert.deepEqual([...history.saved.keys()], [here.key]);
    history.refresh([], cx);
    assert.equal(history.saved.size, 0);
  });
});

// No helper runs here. The normal test home is isolated, as with HERDR_APP_HOME.
async function withRecovery(exec, fn) {
  const cx = context(), raw = [];
  const draw = (panel, spaces) => panel.refresh(run(spaces, raw), cx);
  await withStandIn("home", () => home, () => withStandIn("appHome", () => appDir, () =>
    withStandIn("terminals", () => raw, () => withStandIn("exec", exec, () => fn({ cx, raw, draw })))));
}

await testAsync("a close before account verification cannot substitute the only listed account", async () => {
  storage.clear();
  const slow = Promise.withResolvers();
  await withRecovery(async (cmd, args) => {
    if (cmd === bin) return { code: 0, stdout: `x\tshared\tcodex\tcodex-default\t1m\t${feat}\tPrimary` };
    if (args.includes("t1:codex")) await slow.promise;
    return { code: 0, stdout: '{"failed":[],"verified":{}}' };
  }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: true, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Regular", feat, "t1")]);
    await cx.sleep(0);
    raw.pop();
    draw(panel, []);
    slow.resolve();
    await cx.settle();
    assert.equal(storage.get("workbench-spaces.closed"), undefined);
  });
});

test("a verified Claude close survives an unrelated child in the same folder", () => {
  const target = `${root}/accounts/claude-work/.claude/projects/x/closed.jsonl`;
  const row = { kind: "r", target, tool: "claude", profile: "claude-work" };
  const snap = { tool: "claude", id: "closed", profile: "claude-work", cwd: feat, verification: "verified" };
  const child = { address: "t2", state: "live", parent: "t1", cwd: feat, program: { key: "claude" } };
  assert.equal(matchClosed([row], snap, toolTerminals([child], new Map())), row);
});

await testAsync("a Codex resume without an account cannot erase a different account's history", async () => {
  storage.clear();
  const kept = { ...closedRec("shared", Date.now()), kind: "x", tool: "codex", profile: "codex-default", target: "shared" };
  storage.set("workbench-spaces.closed", JSON.stringify([kept]));
  await withRecovery(async () => { throw Error("no helper for a temporary terminal"); }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", state: "live", keep: false, foreground: { pid: 200, argv: ["codex", "resume", "shared"] } });
    draw(panel, [codexIn("Regular", feat, "t1")]);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [kept]);
    panel.showHistory({ repo: kept.repo }, cx);
    assert.deepEqual(panel.history.records, [], "do not offer a possibly live session");
    panel.reopenLast(cx);
    assert.equal(JSON.parse(storage.get("workbench-spaces.closed"))[0].reopened, undefined);
    raw.pop();
    draw(panel, []);
    await cx.settle();
    panel.showHistory({ repo: kept.repo }, cx);
    assert.deepEqual(panel.history.records, [kept]);
  });
});

await testAsync("recovery resolves equal IDs by account through closing, menu selection and live removal", async () => {
  storage.clear();
  app.runs = [];
  const profiles = ["codex-default", "codex-regular"];
  const listing = profiles.map((p, i) => `x\tshared\tcodex\t${p}\t${i}h\t${feat}\tTitle ${p}`).join("\n");
  const exec = async (cmd, args) => {
    if (cmd === bin) return { code: 0, stdout: listing };
    const verified = {};
    for (const [i, profile] of profiles.entries()) {
      const t = `t${i}`;
      if (args.includes(`${t}:codex`)) verified[t] = { tool: "codex", id: "shared", profile, folder: feat, created_ms: 100 + i, pid: 200 + i };
    }
    return { code: 0, stdout: JSON.stringify({ failed: [], verified }) };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const spaces = profiles.map((p, i) => codexIn(p, feat, `t${i}`));
    const terminals = profiles.map((_, i) => ({
      address: `t${i}`, state: "live", keep: true, created_ms: 100 + i,
      foreground: { pid: 200 + i, argv: i ? ["codex", "resume", "shared"] : ["codex"] },
    }));
    raw.push(...terminals);
    draw(panel, spaces);
    await cx.settle();
    const other = closedRec("shared", Date.now() - 1000);
    storage.set("workbench-spaces.closed", JSON.stringify([other]));
    raw.pop();
    draw(panel, spaces.slice(0, 1));
    await cx.settle();
    const records = () => JSON.parse(storage.get("workbench-spaces.closed"));
    assert.deepEqual(records().map((s) => s.profile), ["codex-regular", "claude-default"], "the other live account does not mask this close");
    raw.pop();
    draw(panel, []);
    await cx.settle();
    const list = records();
    assert.deepEqual(list.map((s) => s.profile), ["codex-default", "codex-regular", "claude-default"]);
    const items = closedItems(list, { now: Date.now() });
    assert.equal(new Set(items.map(([id]) => id)).size, 3);
    panel.chooseClosed(items[1][0], list, cx);
    assert.deepEqual(app.runs, [["space.new", { folder: feat, machine: "", argv: [bin, "--here", "--session", "shared", "--account", "codex-regular"] }]]);
    assert.deepEqual(records().map((s) => Boolean(s.reopened)), [false, true, false]);
    raw.push(terminals[1]);
    draw(panel, [spaces[1]]);
    await cx.settle();
    assert.deepEqual(records().map((s) => s.profile), ["codex-default", "claude-default"]);
    panel.resolveIds(cx, true);
    await cx.settle();
    assert.deepEqual(records().map((s) => s.profile), ["codex-default", "claude-default"], "an argv lookup cannot delete the other account");
  });
});

await testAsync("a status change cannot move a verified Codex ID to another account, and an empty probe withdraws verification", async () => {
  for (const withdrawn of [false, true]) {
    storage.clear();
    const slow = Promise.withResolvers(), started = Promise.withResolvers();
    let probes = 0;
    const exec = async (cmd) => {
      if (cmd === bin) {
        const profiles = withdrawn ? ["codex-default", "codex-regular"] : ["codex-default"];
        return { code: 0, stdout: profiles.map((p) => `x\tsame\tcodex\t${p}\t0m\t${feat}\tAudit`).join("\n") };
      }
      const t1 = { tool: "codex", id: "same", profile: "codex-regular", folder: feat, created_ms: 100, pid: 200 };
      if (++probes === 2) {
        started.resolve();
        if (!withdrawn) await slow.promise;
      }
      return { code: 0, stdout: JSON.stringify({ failed: [], verified: probes === 1 ? { t1 } : {} }) };
    };
    await withRecovery(exec, async ({ cx, raw }) => {
      const panel = new SessionHistory("one"), open = run([codexIn("Audit", feat, "t1")]);
      raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex", "resume", "same"] } });
      panel.followClosed(open, cx, raw, []);
      await cx.settle();
      assert.equal(panel.tracked.get("t1").profile, "codex-regular");
      if (withdrawn) {
        panel.resolveIds(cx, true);
        await cx.settle();
      } else {
        panel.followClosed(open, cx, raw, [{ address: "t1", since: Date.now() }]);
        await started.promise;
        await cx.sleep(0);
      }
      raw.pop();
      panel.followClosed([], cx, raw);
      slow.resolve();
      await cx.settle();
      assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed") ?? "[]"), [], withdrawn ? "withdrawn" : "pending");
    });
  }
});

await testAsync("a snapshot cannot name a replacement with the same address and tool", async () => {
  const slow = Promise.withResolvers(), requests = [];
  const exec = async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args);
    if (requests.length === 1) await slow.promise;
    const t1 = { tool: "codex", id: "old", profile: "codex-default", folder: feat, created_ms: 100, pid: 200 };
    return { code: 0, stdout: JSON.stringify({ failed: [], verified: { t1 } }) };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1"), open = [codexIn("One", feat, "t1")];
    raw.push({ address: "t1", state: "live", keep: true, created_ms: 100, foreground: { pid: 200, argv: ["codex"] } });
    draw(panel, open);
    await cx.sleep(0);
    raw[0].foreground = { pid: 201, argv: ["codex", "resume", "new"] };
    draw(panel, open);
    slow.resolve();
    await cx.settle();
    assert.equal(requests.length, 2);
    assert.equal(panel.tracked.get("t1").id, null);
    assert.equal(panel.tracked.get("t1").possible, "new");
    assert.ok(!panel.tracked.get("t1").profile);
  });
});

await testAsync("recovery retries only reported failures with later requests winning", async () => {
  const slow = Promise.withResolvers(), requests = [];
  const exec = async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args.slice(3));
    if (requests.length === 1) {
      await slow.promise;
      return { code: 1, stdout: '{"failed":["t2","t3"],"verified":{}}', stderr: "Unavailable" };
    }
    return { code: 0, stdout: '{"failed":[],"verified":{}}' };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = ["t1", "t2", "t3"].map((t) => codexIn(t, feat, t));
    raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true })));
    draw(panel, open);
    await cx.sleep(0);
    raw.pop();
    draw(panel, open.slice(0, 2));
    slow.resolve();
    await cx.settle();
    assert.deepEqual(requests, [["--report", "t1:codex", "t2:codex", "t3:codex"], ["--report", "t3:none", "t2:codex"]]);
  });
});

await testAsync("a persistent recovery failure cannot starve other terminals of periodic verification", async () => {
  const requests = [];
  await withRecovery(async (cmd, args) => {
    if (cmd === "zsh") return { code: 0, stdout: "" };
    requests.push(args.slice(4));
    return { code: 1, stdout: '{"failed":["t2"],"verified":{}}', stderr: "Unavailable" };
  }, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
    draw(panel, raw.map((t) => codexIn(t.address, feat, t.address)));
    await cx.settle();
    for (let i = 0; i < 2; i++) {
      panel.resolveIds(cx, true);
      await cx.settle();
    }
    assert.deepEqual(requests[1], ["t2:codex"]);
    assert.deepEqual(requests[2].sort(), ["t1:codex", "t2:codex"]);
  });
});

await testAsync("the recovery timer retries all addresses if the failure report is missing or invalid", async () => {
  for (const stdout of ['{"failed":["t2","t3"]}', "", "{"]) {
    const requests = [];
    const exec = async (cmd, args) => {
      if (cmd === "zsh") return { code: 0, stdout: "" };
      requests.push(args.slice(4));
      if (requests.length === 1) return { code: 1, stdout, stderr: "Unavailable" };
      return { code: 0, stdout: '{"failed":[],"verified":{}}' };
    };
    await withRecovery(exec, async ({ cx, raw, draw }) => {
      const panel = new SessionHistory("c1");
      raw.push(...["t1", "t2"].map((address) => ({ address, state: "live", keep: true })));
      draw(panel, raw.map((t) => codexIn(t.address, feat, t.address)));
      await cx.settle();
      panel.resolveIds(cx, true);
      await cx.settle();
      assert.deepEqual(requests, [["t1:codex", "t2:codex"], ["t1:codex", "t2:codex"]]);
    });
  }
});

await testAsync("an older close lookup cannot replace the result of a later close", async () => {
  storage.clear();
  const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
  const open = run([codexIn("Audit", feat, "t1")]);
  const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
  let calls = 0;
  await withStandIn("exec", async () => {
    const earlier = !calls++;
    if (earlier) { reading.resolve(); await slow.promise; }
    return { code: 0, stdout: `x\tsame\tcodex\tcodex-default\t0m\t${feat}\t${earlier ? "Before" : "After"}` };
  }, async () => {
    history.refresh(open, cx, raw);
    await cx.settle();
    Object.assign(history.tracked.get("t1"), { id: "same", profile: "codex-default" });
    history.refresh([], cx, []);
    await reading.promise;
    history.refresh(open, cx, raw);
    await cx.sleep(0);
    Object.assign(history.tracked.get("t1"), { id: "same", profile: "codex-default" });
    history.refresh([], cx, []);
    for (let i = 0; i < 10 && !storage.get("workbench-spaces.closed"); i++) await cx.sleep(0);
    assert.equal(JSON.parse(storage.get("workbench-spaces.closed"))[0].title, "After");
    slow.resolve();
    await cx.settle();
    assert.equal(JSON.parse(storage.get("workbench-spaces.closed"))[0].title, "After");
  });
});

await testAsync("a delayed listing cannot put back a session that resumed, or commit while disconnected", async () => {
  for (const replacement of ["resumed", "disconnected", "reopening", "unresolved"]) {
    storage.clear();
    const history = new SessionHistory("one"), cx = context(), slow = Promise.withResolvers(), reading = Promise.withResolvers();
    const open = run([codexIn("Audit", feat, "t1")]);
    const raw = [{ address: "t1", state: "live", foreground: { pid: 200, argv: ["codex", "resume", "same"] } }];
    let layout = "ready";
    await withStandIn("machines", () => [{ name: null, layout }], () => withStandIn("exec", async () => {
      reading.resolve();
      await slow.promise;
      return { code: 0, stdout: `x\tsame\tcodex\tcodex-default\t0m\t${feat}\tAudit` };
    }, async () => {
      history.refresh(open, cx, raw);
      await cx.settle();
      Object.assign(history.tracked.get("t1"), { id: "same", profile: "codex-default" });
      history.refresh([], cx, []);
      await reading.promise;
      if (replacement === "resumed") {
        history.refresh(open, cx, raw);
        await cx.sleep(0);
      } else if (replacement === "unresolved") {
        raw[0].foreground.argv = ["codex"];
        history.refresh(open, cx, raw);
        await cx.sleep(0);
      } else if (replacement === "disconnected") layout = "loading";
      else {
        const record = { ...closedRec("same", Date.now()), kind: "x", tool: "codex", profile: "codex-default", target: "same", reopened: { by: "other", at: Date.now() } };
        storage.set("workbench-spaces.closed", JSON.stringify([record]));
      }
      const before = storage.get("workbench-spaces.closed");
      slow.resolve();
      await cx.settle();
      assert.equal(storage.get("workbench-spaces.closed"), before, replacement);
    }));
  }
});

await testAsync("recovery follows only kept local root agents, through moves, disconnects and window reopen", async () => {
  const requests = [];
  const exec = async (command, args) => {
    if (command !== "zsh") requests.push([command, ...args]);
    return { code: 0, stdout: "", stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = [
      claudeIn("Fix", feat, "t1"), codexIn("Audit", feat, "t2a"),
      space("Plan", [[{ cwd: main, terminal: "t3", program: { agent: true, key: "antigravity" } }]]),
      codexIn("Remote", "/w", "dev/t4", { machine: "dev" }),
      codexIn("Parked", feat, "t5"), claudeIn("Child", feat, "t6"),
    ];
    raw.push(...open.map(({ ps: [p] }) => ({ address: p.terminal, state: "live", keep: true, program: p.program })));
    raw[4].keep = false;
    raw[5].parent = "t8";
    await withStandIn("checking", () => true, () => draw(panel, open));
    await withStandIn("appHome", () => "/tmp/test", async () => {
      draw(new SessionHistory("isolated"), open);
      await cx.settle();
    });
    assert.deepEqual(requests, []);
    draw(panel, open);
    await cx.settle();
    const command = ["python3", "-I", `${root}/bin/workbench-recovery.py`, "snapshot", "--report"];
    const all = [...command, "t1:claude", "t2a:codex", "t3:agy"];
    assert.deepEqual(requests, [all], "the helper can identify a fresh Codex even without a resume argument");
    open[0] = claudeIn("Moved", feat, "t1");
    draw(panel, open);
    await cx.settle();
    for (const layout of ["loading", "unavailable", null]) {
      await withStandIn("machines", () => layout ? [{ name: null, layout }] : [], async () => {
        draw(panel, []);
        panel.resolveIds(cx, true);
        await cx.settle();
      });
    }
    assert.deepEqual(requests, [all], "neither a move nor a lost connection means close");
    const reopened = new SessionHistory("c2");
    draw(reopened, open);
    await cx.settle();
    assert.deepEqual(requests, [all, all]);
    const reports = [{ address: "t2a", since: 100 }];
    await withStandIn("agents", () => reports, async () => {
      for (let i = 0; i < 10; i++) {
        reports[0].since++;
        draw(reopened, open);
      }
      await cx.settle();
      assert.deepEqual(requests.splice(2), [[...command, "t2a:codex"]], "one retry for a burst of changes");
      reopened.resolveIds(cx, true);
      await cx.settle();
      assert.deepEqual(requests.splice(2), [all], "the regular ID timer also finds sessions saved after launch");
      raw[0].program = { key: "shell", shell: true };
      raw.splice(2, 1);
      draw(reopened, [open[1]]);
      await cx.settle();
      assert.deepEqual(requests.splice(2), [[...command, "t1:none", "t3:none"]], "a return to the shell and a closed pane");
    });
  });
});

await testAsync("a delayed snapshot and ID lookup cannot win over a close or a replacement at the same address", async () => {
  const requests = [], slow = Promise.withResolvers();
  const exec = async (command, args) => {
    if (command !== "zsh") requests.push(args.slice(4));
    if (requests.length <= 1) await slow.promise;
    const stdout = args[1] === SESSION_IDS && args.includes("t2") ? `t1\tclaude\t${root}/accounts/claude-default/.claude\ts1\t${feat}\tclaude-default\n` : "";
    return { code: 0, stdout, stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", keep: true, state: "live" }, { address: "t2", keep: true, state: "live" });
    draw(panel, [claudeIn("Fix", feat, "t1"), claudeIn("Docs", feat, "t2")]);
    await cx.sleep(0);
    assert.deepEqual(requests, [["t1:claude", "t2:claude"]]);
    raw.length = 0;
    draw(panel, []);
    raw.push({ address: "t1", keep: true, state: "live" });
    draw(panel, [codexIn("Fix", feat, "t1")]);
    await cx.sleep(0);
    assert.equal(requests.length, 1, "a second writer cannot overtake the first one");
    slow.resolve();
    await cx.settle();
    assert.deepEqual(requests[1].sort(), ["t1:codex", "t2:none"]);
    assert.equal(requests.length, 2);
    assert.equal(panel.tracked.get("t1").id, null, "the old Claude ID cannot attach to the new Codex");
  });
});

await testAsync("a failed snapshot never delays a queued close, and a failed close retries on the timer", async () => {
  const requests = [], slow = Promise.withResolvers();
  app.notes = [];
  const exec = async (command, args) => {
    if (command === "python3") {
      requests.push(args.at(-1));
      if (requests.length === 1) return slow.promise;
      if (requests.length === 2) return { code: 1, stderr: "Unavailable" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    raw.push({ address: "t1", keep: true, state: "live" });
    draw(panel, [claudeIn("Fix", feat, "t1")]);
    await cx.sleep(0);
    raw.length = 0;
    draw(panel, []);
    slow.reject(new Error("Unavailable"));
    await cx.settle();
    draw(panel, []);
    await cx.settle();
    assert.deepEqual(requests, ["t1:claude", "t1:none"]);
    assert.deepEqual(app.notes.map((n) => n.level), ["warning"], "warn only once during an outage");
    panel.resolveIds(cx, true);
    await cx.settle();
    assert.deepEqual(requests, ["t1:claude", "t1:none", "t1:none"]);
  });
});

await testAsync("the sidebar keeps a closed Claude session once workbench lists it, never a moved or live one, and drops it when live again", async () => {
  storage.clear();
  const target = `${root}/accounts/claude-default/.claude/projects/x/s1.jsonl`;
  let listing = `r\t${target}\tclaude\tclaude-default\t0m\t${feat}\tFix login\n`;
  const looks = [];
  const exec = async (_cmd, args) => {
    if (args[1] === SESSION_IDS) return { code: 0, stdout: args.slice(3).includes("t1") ? `t1\tclaude\t${root}/accounts/claude-default/.claude\ts1\t${feat}\tclaude-default\n` : "", stderr: "" };
    if (args[0] === "-fc") return { code: 0, stdout: "", stderr: "" }; // no folder is gone
    assert.equal(_cmd, bin);
    assert.equal(args[0], "--sessions-batch");
    looks.push(args.at(-1));
    return { code: 0, stdout: listing, stderr: "" };
  };
  await withStandIn("exec", exec, async () => {
    const panel = new SessionHistory("c1"), cx = context();
    const open = run([claudeIn("Fix", feat, "t1")]);
    await withStandIn("machines", () => [{ name: null, layout: "loading" }], () => panel.followClosed(run([]), cx));
    assert.equal(panel.tracked, null, "nothing is followed before this computer's layout is ready");
    panel.followClosed(open, cx);
    await cx.settle();
    assert.equal(panel.tracked.get("t1").id, "s1");
    panel.followClosed(run([claudeIn("Elsewhere", feat, "t1")]), cx);
    await cx.settle();
    assert.deepEqual([looks, storage.get("workbench-spaces.closed")], [[], undefined], "a session that moved to another space is not closed");
    listing = "";
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.deepEqual([looks, storage.get("workbench-spaces.closed")], [[feat, feat, feat], undefined], "one that workbench never lists is not kept");
    panel.followClosed(open, cx);
    await cx.settle();
    listing = `r\t${target}\tclaude\tclaude-default\t0m\t${feat}\tFix login\n`;
    panel.tracked.set("t2", { ...panel.tracked.get("t1"), terminal: "t2" });
    panel.confirmClosed({ ...panel.tracked.get("t1") }, cx);
    await cx.settle();
    assert.equal(storage.get("workbench-spaces.closed"), undefined, "one that is live again in another terminal is not closed");
    panel.tracked.delete("t2");
    panel.followClosed(run([]), cx);
    await cx.settle();
    const [kept] = JSON.parse(storage.get("workbench-spaces.closed"));
    assert.deepEqual([kept.id, kept.target, kept.title, kept.folder, kept.path, kept.repo, kept.checkout], ["s1", target, "Fix login", feat, feat, "kit/aspen", "feat-x"]);
    app.runs = [];
    panel.chooseClosed("closed:claude-default:s1", [kept], cx);
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "live again, it leaves the list");
    panel.followClosed(run([]), cx);
    await cx.settle();
    panel.reopenLast(cx);
    await cx.settle();
    assert.equal(app.runs.length, 2, "reopened, live and closed again, it is offered again");
  });
});

await testAsync("a session that closes just before its account is removed does not come back, and one after a reconnect is kept", async () => {
  storage.clear();
  const listed = Promise.withResolvers();
  const exec = async () => {
    await listed.promise;
    return { code: 0, stdout: `r\t${root}/accounts/claude-work/.claude/projects/x/s1.jsonl\tclaude\tclaude-work\t0m\t${feat}\tFix login\n`, stderr: "" };
  };
  await withStandIn("exec", exec, async () => {
    const panel = new SessionHistory("c1"), cx = context();
    panel.followClosed(run([]), cx);
    const closed = { terminal: "t1", tool: "claude", id: "s1", profile: "claude-work", cwd: feat, path: feat };
    panel.confirmClosed(closed, cx);
    await cx.sleep(0);
    panel.forget("claude-work", cx);
    listed.resolve();
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), []);
    panel.forgotten.set("claude-work", Date.now() - 1);
    panel.confirmClosed(closed, cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")).map((r) => r.id), ["s1"]);
  });
});

await testAsync("the sidebar reads a Claude's session ID again when its state changes, and keeps one idle for minutes under the ID read after that", async () => {
  storage.clear();
  let id = "s1", reads = 0, since = Date.now();
  const listing = [`r\t${root}/accounts/claude-default/.claude/projects/x/s1.jsonl\tclaude\tclaude-default\t10m\t${feat}\tBefore the clear`, `r\t${root}/accounts/claude-default/.claude/projects/x/s2.jsonl\tclaude\tclaude-default\t10m\t${feat}\tAfter it`].join("\n");
  const exec = async (_cmd, args) => {
    if (args[1] !== SESSION_IDS) return { code: 0, stdout: listing, stderr: "" };
    reads++;
    return { code: 0, stdout: `t1\tclaude\t${root}/accounts/claude-default/.claude\t${id}\t${feat}\tclaude-default\n`, stderr: "" };
  };
  await withStandIn("exec", exec, () => withStandIn("agents", () => [{ address: "t1", since }], async () => {
    const panel = new SessionHistory("c1"), cx = context();
    const open = run([claudeIn("Fix", feat, "t1")]);
    panel.followClosed(open, cx);
    await cx.settle();
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual([reads, panel.tracked.get("t1").id], [1, "s1"], "no state change, no read");
    // A /clear: the state changes, and with it the session, after the last read.
    await new Promise((resolve) => setTimeout(resolve, 5));
    id = "s2";
    since = Date.now();
    panel.followClosed(open, cx);
    await cx.settle();
    assert.deepEqual([reads, panel.tracked.get("t1").id], [2, "s2"]);
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")).map((r) => r.id), ["s2"], "idle for 10 minutes, kept under the ID read after its last state change");
    storage.clear();
    panel.followClosed(open, cx);
    await cx.settle();
    await new Promise((resolve) => setTimeout(resolve, 5));
    id = "s3";
    since = Date.now();
    panel.followClosed(open, cx);
    panel.followClosed(run([]), cx);
    await cx.settle();
    assert.equal(storage.get("workbench-spaces.closed"), undefined, "one closed before its ID was read again is not kept");
  }));
});

await testAsync("the sidebar keeps only the account verified by a live Codex snapshot, and drops it once resumed", async () => {
  storage.clear();
  const own = `x\tc1\tcodex\tcodex-regular\t1h\t${feat}\tAudit the API\n`;
  const other = `x\tc1\tcodex\tcodex-default\t0m\t${feat}\tOther account\n`;
  const snapshot = { terminal: "t5", tool: "codex", id: "c1", profile: "codex-regular", folder: feat, pid: 101, created_ms: 10 };
  const report = (s) => JSON.stringify({ failed: [], verified: s ? { t5: s } : {} });
  let listing = other, response = report(snapshot);
  const exec = async (cmd, args) => ({
    code: 0, stdout: cmd === "python3" ? (args.includes("t5:codex") ? response : "") : listing, stderr: "",
  });
  await withRecovery(exec, async ({ cx, raw, draw }) => {
    const panel = new SessionHistory("c1");
    const open = async (argv = ["codex"]) => {
      raw.push({ address: "t5", keep: true, state: "live", foreground: { pid: 101, argv } });
      draw(panel, [codexIn("Audit", feat, "t5")]);
      await cx.settle();
    };
    const close = async () => {
      raw.length = 0;
      draw(panel, []);
      await cx.settle();
    };
    await open(["codex", "resume", "c1"]);
    await close();
    assert.equal(storage.get("workbench-spaces.closed"), undefined, "an omitted account never transfers its thread to another account");
    listing = other + own;
    await open();
    await close();
    const [kept] = JSON.parse(storage.get("workbench-spaces.closed"));
    assert.deepEqual([kept.id, kept.kind, kept.profile, kept.title, kept.folder, kept.checkout], ["c1", "x", "codex-regular", "Audit the API", feat, "feat-x"]);
    await open(["codex", "resume", "c1"]);
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "resumed, it leaves the list");
    response = report({ ...snapshot, profile: "codex-default" });
    raw[0].foreground.pid = 102;
    draw(panel, [codexIn("Replacement", feat, "t5")]);
    await cx.settle();
    await close();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "a reply for an old process in the same terminal cannot provide the new account");
    response = report(snapshot);
    await open();
    response = report(null);
    panel.resolveIds(cx, true, raw);
    await cx.settle();
    await close();
    assert.deepEqual(JSON.parse(storage.get("workbench-spaces.closed")), [], "a snapshot with no identity retires the previous chat");
  });
});

await testAsync("closing and reopening the same thread ID in two accounts keeps their histories separate", async () => {
  storage.clear();
  app.runs = [];
  const panel = new SessionHistory("copy"), cx = context(), now = Date.now();
  const first = { ...closedRec("shared", now - 10), kind: "x", target: "shared", tool: "codex", profile: "codex-default" };
  const second = { ...first, profile: "codex-team", at: now };
  const records = addClosed([first], second, now);
  assert.deepEqual(records.map((r) => r.profile), ["codex-team", "codex-default"]);
  const items = closedItems(records, { now });
  assert.notEqual(items[0][0], items[1][0]);
  localStorage.setItem("workbench-spaces.closed", JSON.stringify(records));
  panel.chooseClosed(items[1][0], records, cx);
  assert.equal(app.runs[0][1].argv.at(-1), "codex-default");
  const saved = () => JSON.parse(storage.get("workbench-spaces.closed"));
  assert.deepEqual(saved().map((r) => Boolean(r.reopened)), [false, true]);
  panel.tracked = new Map([["t1", { id: "shared", tool: "codex", profile: null }]]);
  panel.removeLive(cx);
  assert.equal(saved().length, 2, "an unverified owner cannot remove either record");
  panel.tracked.get("t1").profile = "codex-default";
  panel.removeLive(cx);
  assert.deepEqual(saved().map((r) => r.profile), ["codex-team"]);
});

await testAsync("an open repo or checkout menu shows closed sessions, including changes from other windows", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0], [place] = group.places;
  panel.engine.git.set(main, null);
  const draw = () => {
    panel.sessions.refresh(items, cx);
    return [panel.repoRow(group, false, {}), panel.placeRow(place, 1, group.key, false, {})];
  };
  const now = Date.now(), fix = closedRec("fix", now), gone = closedRec("gone", now, { path: feat });
  const { getItem } = localStorage;
  let reads = 0;
  localStorage.getItem = (key) => { if (key === "workbench-spaces.closed") reads++; return getItem(key); };
  const folders = [];
  app.runs = [];
  storage.clear();
  try {
    await withStandIn("exec", async (_cmd, args) => {
      folders.push(args.slice(3));
      return { code: 0, stdout: args.includes(feat) ? feat : "", stderr: "" };
    }, async () => {
      const [repo] = draw();
      assert.equal(reads, 0);
      storage.set("workbench-spaces.closed", JSON.stringify([gone, closedRec("expired", now - 8 * DAY), { ...fix, reopened: { by: "c2", at: now } }]));
      getRow(repo, `more-${group.id}`).click(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat]]);
      reads = 0;
      const [menu, checkout] = draw();
      assert.equal(reads, 1);
      assert.match(getRow(menu, `menu-closed:claude-default:gone-${group.id}`).tip, /was removed/);
      assert.equal(getRow(menu, `menu-closed:claude-default:fix-${group.id}`), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([gone, fix]));
      for (const handler of checkout.presses.right) handler(null, cx);
      await cx.settle();
      assert.deepEqual(folders, [[feat], [main]]);
      assert.equal(getRow(draw()[1], `menu-closed:claude-default:gone-${place.id}`), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now } }]));
      assert.equal(getRow(draw()[1], `menu-closed:claude-default:fix-${place.id}`), undefined);
      storage.set("workbench-spaces.closed", JSON.stringify([{ ...fix, reopened: { by: "c2", at: now - 301_000 } }]));
      const shown = getRow(draw()[1], `menu-closed:claude-default:fix-${place.id}`);
      storage.set("workbench-spaces.closed", JSON.stringify([gone]));
      shown.click(null, cx);
      assert.deepEqual(app.runs, [["space.new", { folder: main, machine: "", argv: [bin, "--here", "--session", fix.target, "--account", fix.profile] }]]);
      await cx.settle();
      reads = 0;
      const [closed] = draw();
      assert.equal(reads, 0, "closing the menu stops history reads");
      await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
        getRow(closed, `more-${group.id}`).click(null, cx);
        await cx.settle();
        assert.ok("click" in getRow(draw()[0], `menu-closed:claude-default:gone-${group.id}`), "a failed check leaves the item on");
      });
      panel.openWaiting(group, cx);
      reads = 0;
      draw();
      assert.equal(reads, 0, "the waiting menu replaces history");
    });
  } finally {
    localStorage.getItem = getItem;
    storage.clear();
  }
});

await testAsync("a repo menu checks sessions hidden at open and ignores late results for previous folders", async () => {
  const panel = drawPanel(), cx = { ...context(), ...pressContext() };
  const items = run([agent("Fix", main)]), { group } = items[0];
  const draw = (context = cx) => {
    panel.sessions.refresh(items, context);
    return panel.repoRow(group, false, {});
  };
  const now = Date.now(), gone = closedRec("gone", now, { path: feat });
  const folders = [], slow = Promise.withResolvers();
  await withStandIn("exec", async (_cmd, args) => {
    folders.push(args.slice(3));
    if (args.includes(main)) await slow.promise;
    return { code: 0, stdout: args.includes(feat) ? feat : "", stderr: "" };
  }, async () => {
    storage.set("workbench-spaces.closed", JSON.stringify([gone]));
    const repo = draw();
    storage.set("workbench-spaces.closed", JSON.stringify([{ ...gone, reopened: { by: "c2", at: now } }]));
    getRow(repo, `more-${group.id}`).click(null, cx);
    storage.set("workbench-spaces.closed", JSON.stringify([gone]));
    draw();
    await cx.settle();
    const row = getRow(draw(), `menu-closed:claude-default:gone-${group.id}`);
    assert.match(row.tip, /was removed/);
    assert.equal("click" in row, false);
    await cx.settle();
    assert.deepEqual(folders, [[feat]]);

    const old = context();
    storage.set("workbench-spaces.closed", JSON.stringify([closedRec("fix", now)]));
    draw(old);
    storage.set("workbench-spaces.closed", JSON.stringify([gone]));
    draw();
    await cx.settle();
    slow.resolve();
    await old.settle();
    assert.deepEqual(folders, [[feat], [main], [feat]]);
    assert.match(getRow(draw(), `menu-closed:claude-default:gone-${group.id}`).tip, /was removed/);
  });
  storage.clear();
});

await testAsync("a closed session reopens as a saved session does, from its menu item or the palette, unless its folder is gone", async () => {
  storage.clear();
  app.runs = [];
  app.notes = [];
  let gone = "";
  const exec = async () => ({ code: 0, stdout: gone, stderr: "" });
  await withStandIn("exec", exec, async () => {
    const copy = (copyId) => new SessionHistory(copyId);
    // A copy that runs a later palette command, after the last one's claim.
    const later = (copyId) => { storage.delete("workbench-spaces.reopen"); return copy(copyId); };
    const panel = copy("c1"), cx = context();
    panel.reopenLast(cx);
    copy("c0").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.notes.map((n) => [n.title, n.level]), [["No recently closed session", "info"]], "one command, which every shown copy gets, says so once");
    const record = { ...closedRec("s1", Date.now() - 60_000, { path: feat }), title: "Fix login" };
    const older = { ...closedRec("s0", Date.now() - 120_000, { path: feat }), title: "Older" };
    const resume = (r) => ["space.new", { folder: feat, machine: "", argv: [bin, "--here", "--session", r.target, "--account", r.profile] }];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record]));
    assert.equal(panel.chooseClosed("copy-path", [record], cx), false, "another item is the menu's own");
    assert.equal(panel.chooseClosed("closed:claude-default:s1", [record], cx), true);
    assert.deepEqual(app.runs, [resume(record)]);
    panel.reopenLast(cx);
    await cx.settle();
    assert.deepEqual([app.runs.length, app.notes.length], [1, 2], "a resumed one does not reopen twice");
    app.runs = [];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record, older]));
    const one = later("c2");
    one.reopenLast(cx);
    one.reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record), resume(older)], "two runs in one copy resume the newest once, then the next");
    app.runs = [];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record, older]));
    const [first, second] = [later("c3"), copy("c4")];
    first.reopenLast(cx);
    second.reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record)], "the one command, which every shown copy gets, resumes once");
    app.runs = [];
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([{ ...record, reopened: { by: "c3", at: Date.now() - 301_000 } }]));
    later("c7").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.runs, [resume(record)], "a resume that never went live within 5 minutes is offered again");
    localStorage.setItem("workbench-spaces.closed", JSON.stringify([record]));
    gone = `${feat}\n`;
    later("c5").reopenLast(cx);
    await cx.settle();
    assert.deepEqual(app.notes.at(-1), { title: "Can't reopen “Fix login”: folder removed", body: feat, level: "warning", icon: warningIcon });
    assert.deepEqual([app.runs.length, JSON.parse(storage.get("workbench-spaces.closed"))], [1, [record]], "a removed folder leaves the record offered");
    await withStandIn("exec", async () => { throw new Error("spawn zsh ENOENT"); }, async () => {
      later("c8").reopenLast(cx);
      await cx.settle();
    });
    assert.deepEqual(app.notes.at(-1), { title: "Couldn't reopen “Fix login”", body: "spawn zsh ENOENT", level: "error" }, "a folder check that fails says so");
  });
});

test("a session hides a matching branch suffix but keeps its full title on hover", () => {
  const title = "Review | feature | main";
  const [place] = run([agent(title, main)])[0].group.places;
  const row = panelOf().sessionRow(place.entries[0], place, 0, false, null, {});
  assert.equal(row.flat(Infinity).at(-1), "Review | feature");
  assert.ok(row.tip.includes(title) && row.tip.includes(main) && row.tip.includes("Claude Code") && row.tip.includes("Unreported"));
});

test("a focused row's Enter does what a click does, the menu keys open its menu, and Esc gives the keyboard back to the row", () => {
  app.runs = [];
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  let focused = false, focusCalls = 0;
  const handle = { is_focused: () => focused, focus() { focusCalls++; } };
  const panel = panelOf();
  panel.focus.handles.set(e.id, handle);
  const row = panel.sessionRow(e, place, 0, true, null, {});
  assert.deepEqual([...panel.focus.drawn], [e.id], "the row asks for its focus handle");
  const cx = { stop_propagation() {}, notify() {} };
  row.keyDown({ keystroke: "enter" }, cx);
  assert.deepEqual(app.runs, [], "a key from the row's \"…\" or menu is theirs");
  focused = true;
  row.keyDown({ keystroke: "enter" }, cx);
  row.keyDown({ keystroke: "enter", is_held: true }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: e.pane }]], "Enter shows the session once, as a click does");
  for (const keystroke of ["shift-f10", "menu"]) {
    panel.menu = null;
    row.keyDown({ keystroke }, cx);
    assert.equal(panel.menu?.id, e.id, `${keystroke} opens the row's menu`);
  }
  panel.closeMenu(cx);
  assert.equal(focusCalls, 1, "closing the menu gives the keyboard back to the row");
  panel.openMenu(e.id, cx);
  panel.closeMenu(cx, false);
  assert.equal(focusCalls, 1, "a press outside the menu leaves the keyboard where it went");
});

test("a focused row shows its ring after Tab or an arrow moved the keyboard, not after a click", () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const panel = panelOf();
  const t = { accent: "accent" };
  const ringOf = (row) => row.ring({ border_color: (color) => color });
  const cx = { notify() {} };
  let row = panel.sessionRow(place.entries[0], place, 0, true, null, t);
  assert.equal(ringOf(row), "#00000000", "no ring before a key moved the keyboard");
  panel.focus.keyMoved({ keystroke: "a" }, cx);
  assert.equal(ringOf(panel.sessionRow(place.entries[0], place, 0, true, null, t)), "#00000000", "typing is no move");
  for (const [keystroke, press] of [["tab", "left"], ["down", "right"]]) {
    panel.focus.keyMoved({ keystroke }, cx);
    row = panel.sessionRow(place.entries[0], place, 0, true, null, t);
    assert.equal(ringOf(row), "accent", `${keystroke} shows the ring`);
    for (const handler of row.presses[press]) handler(null, { ...cx, stop_propagation() {}, timer: { after() {} } });
    panel.menu = null; // a right press also opened the row's menu
    assert.equal(ringOf(panel.sessionRow(place.entries[0], place, 0, true, null, t)), "#00000000", `a ${press} press hides it`);
  }
});

test("Pop stash says in its label and tip that the newest stash is from elsewhere", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  const git = { branch: "main", upstream: "origin/main", gitDir: "/r/.git/worktrees/x", common: "/r/.git" };
  const acts = gitActions({ git, config: {}, facts: { dirty: false, stash: "other" } });
  const menu = panel.rowMenu("checkout", {
    label: "Checkout", caption: () => "main → origin/main", items: () => checkoutItems(git, acts, false),
  }, {});
  const pop = getRow(menu, "menu-pop-checkout");
  assert.equal(pop.label, "Pop stash, newest stash is from elsewhere");
  assert.match(pop.tip, /newest stash/i);
});

test("a long recently closed title leaves room for the checkout and age", () => {
  const record = { ...closedRec("a", 0), title: "Review a change to the sidebar with a long session title", checkout: "feat/a-long-checkout-name-that-must-shorten" };
  const items = () => closedItems([record], { now: 3600000, repo: true });
  const menu = panelOf().rowMenu("repo", { label: "Repo", items }, {});
  const [, title, hint] = getRow(menu, "menu-closed:claude-default:a-repo");
  assert.equal(menu.width, 320);
  assert.equal(title.flexRule, "flex_1");
  assert.equal(hint.flexRule, "flex_initial");
  assert.equal(hint.maxWidth, 160);
  assert.equal(hint.ellipsis, "middle");
  assert.equal(hint[0], record.checkout + " · 1h");
});

test("a zoomed checkout menu fits the window and Up reveals the last action below the caption", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  app.viewport = { width: 560, height: 640 };
  app.zoom = 2;
  try {
    const menu = panel.rowMenu("checkout", {
      label: "Checkout", caption: () => "main", items: () => checkoutItems({ gitDir: "/x", common: "/r" }, null, false),
    }, {});
    const list = getRow(menu, "actions-checkout");
    assert.equal(menu.width, 264);
    assert.equal(list.maxHeight, 292);
    menu.keyDown({ key: "up" }, cx);
    assert.equal(list.scroll.at, list.kids.length - 1);
    assert.equal(list.kids.at(-1).label, "Remove worktree…");
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

test("a PR that arrives while the checkout menu is open does not move the keyboard to another action", () => {
  const panel = panelOf(), cx = pressContext();
  panel.openMenu("checkout", cx);
  let selected, pr;
  const menu = () => panel.rowMenu("checkout", {
    label: "Checkout", items: () => checkoutItems({}, null, false, pr), choose: (key) => { selected = key; },
  }, {});
  const initial = menu();
  const fetch = menuRows(checkoutItems({}, null, false)).find((row) => row?.key === "fetch");
  for (let i = 0; i < fetch.stop; i++) initial.keyDown({ key: "down" }, cx);
  assert.equal(getRow(initial, "actions-checkout").scroll.at, 6);
  pr = { number: 131 };
  menu().keyDown({ key: "enter" }, cx);
  assert.equal(selected, "fetch");
});

test("a menu item that is off draws its icon in the dim color of its label", () => {
  const t = { foreground: "fg", muted: "muted", dim: "dim" };
  const items = () => [["on", "On", "on.svg", { enabled: true, busy: false }], ["off", "Off", "off.svg", { enabled: false, busy: false, hint: "why" }]];
  const menu = panelOf().rowMenu("r", { label: "R", items }, t);
  const colors = (key) => {
    const item = getRow(menu, `menu-${key}-r`);
    return [item.color, item[0].color];
  };
  assert.deepEqual([colors("on"), colors("off")], [["fg", "muted"], ["dim", "dim"]]);
});

// The cx of a press, whose 0 ms timers run when the test calls `cx.timers.run()`.
function pressContext() {
  const timers = [];
  return { notify() {}, stop_propagation() {}, timer: { after: (_ms, fn) => timers.push(fn) }, timers: { run: () => timers.splice(0).forEach((fn) => fn()) } };
}

await testAsync("a press gives the keyboard back to the focused pane once it is over, as an Agents row does, unless the click moved it", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const { div } = await import("gpui-kit");
  const { RowFocus } = await import("../../herdr-app/shared/focus.js");
  // What herdr says has the keyboard, and whether the pressed row still has it after the press.
  const cases = [[{ pane: "p1", terminal: "t1" }, true], [{ pane: null, terminal: "t2" }, true], [{ pane: "p1", terminal: "t1" }, false]];
  const pressed = (focused, kept, row) => withStandIn("focused", () => focused, () => {
    app.runs = [];
    const cx = pressContext();
    for (const handler of row(kept).presses.left) handler(null, cx);
    assert.deepEqual(app.runs, [], "nothing moves during the press");
    cx.timers.run();
    return app.runs;
  });
  const spacesRow = (kept) => {
    const panel = panelOf();
    panel.focus.handles.set(e.id, { is_focused: () => kept, focus() {} });
    return panel.sessionRow(e, place, 0, true, null, {});
  };
  const agentsRow = (kept) => {
    const focus = new RowFocus();
    focus.handles.set("agent-a1", { is_focused: () => kept, focus() {} });
    return focus.focusable(div(), "agent-a1", { activate() {} }, {});
  };
  const expected = [[["pane.focus", { pane: "p1" }]], [["pane.focus", { terminal: "t2" }]], []];
  for (const [i, [focused, kept]] of cases.entries()) {
    assert.deepEqual(await pressed(focused, kept, spacesRow), expected[i], `Spaces, case ${i}`);
    assert.deepEqual(await pressed(focused, kept, agentsRow), expected[i], `Agents, case ${i}`);
  }
});

await testAsync("a right press that opens a row's menu leaves the keyboard in the menu, though GPUI gave it to the row", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  const panel = panelOf();
  const moves = [];
  panel.focus.menuFocus = { focus() { moves.push("menu"); }, is_focused: () => false };
  panel.focus.handles.set(e.id, { is_focused: () => true, focus() { moves.push("row"); } });
  await withStandIn("focused", () => ({ pane: "p1", terminal: "t1" }), () => {
    app.runs = [];
    const cx = pressContext();
    for (const handler of panel.sessionRow(e, place, 0, true, null, {}).presses.right) handler(null, cx);
    cx.timers.run();
    assert.equal(panel.menu?.id, e.id);
    assert.deepEqual([app.runs, moves.at(-1)], [[], "menu"]);
  });
});

await testAsync("a menu that a press opened gives the keyboard back to the focused pane when it closes, one opened from a focused row back to the row", async () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  let rowHas = false, rowFocused = 0;
  const panel = panelOf();
  panel.focus.handles.set(e.id, { is_focused: () => rowHas, focus() { rowFocused++; } });
  const cx = { notify() {} };
  await withStandIn("focused", () => ({ pane: "p1", terminal: "t1" }), () => {
    app.runs = [];
    panel.openMenu(e.id, cx);
    panel.closeMenu(cx);
    assert.deepEqual([app.runs, rowFocused], [[["pane.focus", { pane: "p1" }]], 0], "Esc or a pick hands the keyboard back to the pane");
    app.runs = [];
    rowHas = true;
    panel.openMenu(e.id, cx);
    panel.closeMenu(cx);
    assert.deepEqual([app.runs, rowFocused], [[], 1]);
  });
});

test("Rename space… and Close space, whose prompts are Herdr's, leave the keyboard after them where an overlay of the sidebar's would", () => {
  const [place] = run([agent("Fix", main)])[0].group.places;
  const e = place.entries[0];
  for (const [item, command] of [["rename", "space.rename"], ["close", "space.close"]]) {
    for (const had of [false, true]) {
      const panel = panelOf();
      let focusCalls = 0, menu = null;
      panel.focus.listed = [e.id];
      panel.focus.handles.set(e.id, { is_focused: () => had, focus() { focusCalls++; } });
      panel.more = (_id, m) => { menu = m; return []; };
      panel.hovered = e.id;
      panel.sessionRow(e, place, 0, true, null, {});
      app.runs = [];
      menu.choose(item, { notify() {} });
      assert.deepEqual(app.runs, [[command, { id: e.space }]]);
      panel.focusCommand();
      assert.equal(focusCalls, had ? 1 : 0, `the "focus" after ${command}'s prompt, opened while ${had ? "a row" : "nothing here"} had the keyboard`);
    }
  }
});

test("← folds and → unfolds a focused row, and a repo, remote, session or saved session row keeps its click", () => {
  app.runs = [];
  storage.clear();
  const { group } = run([agent("Fix", main)])[0];
  const [checkout] = group.places;
  const remote = { id: "remote-w", key: "remote-w", label: "w", path: "/w", machine: "studio", branch: null, entries: [] };
  const panel = panelOf();
  Object.assign(panel, { folded: new Set(), agents: [], engine: { git: new Map() } });
  const cx = { notify() {}, stop_propagation() {} };
  const rows = [["repo", group, () => panel.repoRow(group, false, {})], ["checkout", checkout, () => panel.placeRow(checkout, 1, group.key, false, {})], ["remote", remote, () => panel.placeRow(remote, 0, null, false, {})]];
  for (const [name, x, draw] of rows) {
    panel.focus.handles.set(x.id, { is_focused: () => true, focus() {} });
    for (const [keystroke, folded] of [["left", true], ["left", true], ["right", false], ["right", false]]) {
      draw().keyDown({ keystroke }, cx);
      assert.equal(panel.folded.has(x.key), folded, `${keystroke} on the ${name} row`);
    }
  }
  for (const [name, x, draw] of rows.filter(([name]) => name !== "checkout")) {
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), true, `a click folds the ${name} row`);
    draw().click({ click_count: 1 }, cx);
    assert.equal(panel.folded.has(x.key), false, `a second click unfolds the ${name} row`);
  }
  assert.equal(rows[2][2]().tip, "studio · w\n/w", "a remote row names its machine and folder, with no copy hint");
  const e = checkout.entries[0];
  panel.sessionRow(e, checkout, 2, true, null, {}).click({ click_count: 1 }, cx);
  const s = { kind: "r", target: "/t/old.jsonl", tool: "claude", profile: "claude-default", age: "2h", folder: main, title: "Old" };
  panel.savedRow("saved-old", s, checkout, 2, {}, { list: [s] }).click({ click_count: 1 }, cx);
  assert.deepEqual(app.runs, [["pane.focus", { pane: e.pane }], ["space.new", { folder: main, machine: "", argv: [bin, "--here", "--session", "/t/old.jsonl", "--account", "claude-default"] }]]);
});

await testAsync("pane navigation gives the keyboard to the shown session's row, else the first row, with its ring", async () => {
  app.home = home;
  const handles = new Map();
  const handle = (id) => ({ focus() { handles.set(id, (handles.get(id) ?? 0) + 1); } });
  const focusWith = (list) => withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
    const ids = sidebar(list).items[0].group.places[0].entries.map((e) => e.id);
    const panel = panelOf();
    panel.focus.listed = ["repo-x", ...ids];
    for (const id of panel.focus.listed) panel.focus.handles.set(id, handle(id));
    panel.focusCommand();
    assert.equal(panel.focus.keyboard, true);
    return ids;
  }));
  const [, shown] = await focusWith([agent("A", main), agent("B", main, { active: true })]);
  assert.deepEqual([...handles], [[shown, 1]]);
  handles.clear();
  await focusWith([agent("A", main), agent("B", main)]);
  assert.deepEqual([...handles], [["repo-x", 1]], "with no session shown, the first row");
});

await testAsync("a short confirmation keeps the warning and title scrollable above the buttons", async () => {
  const { default: Confirm } = await import("../../herdr-app/mods/repo-confirm/main.js");
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  app.props = { title: "Abort the merge in main?", detail: "This drops the conflict fixes.", destructive: true, verb: "Abort merge" };
  try {
    const root = new Confirm().render();
    const detail = getRow(root, "workbench-confirm-detail");
    assert.equal(detail.overflow, "overflow_y_scrollbar");
    assert.ok(detail.flat(Infinity).includes(app.props.title));
    assert.ok(detail.flat(Infinity).includes(app.props.detail));
    assert.equal(getRow(detail, "yes"), undefined);
    assert.ok(getRow(root, "yes"));
    assert.ok(getRow(root, "no"));
  } finally {
    delete app.props;
    delete app.viewport;
    delete app.zoom;
  }
});

await testAsync("in a short Git dialog the toolbar scrolls with the output and leaves space below the tabs", async () => {
  const { default: Git } = await import("../../herdr-app/mods/repo-git/main.js");
  app.viewport = { width: 600, height: 300 };
  app.zoom = 3;
  try {
    const view = Object.assign(new Git(), { tab: "output", checkout: "/example", log: [] });
    const root = view.render();
    const list = getRow(root, "rg-log");
    assert.equal(list.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(list, "rg-filter"));
    assert.ok(getRow(list, "rg-terminal"));
    assert.ok(getRow(root, "rg-tabs"));
    assert.equal(getRow(root, "rg-esc"), undefined);
    view.tab = "settings";
    Object.assign(view, { status: {}, commonDir: "/example/.git", checkouts: 1, unlocked: new Set(), entries: [], repo: "example" });
    const settings = getRow(view.render(), "rg-settings");
    assert.equal(settings.overflow, "overflow_y_scrollbar");
    assert.ok(getRow(settings, "rg-minutes-4"));
  } finally {
    delete app.viewport;
    delete app.zoom;
  }
});

test("Spaces fits the start picker and dialogs to the zoomed window without stretching smaller dialogs", () => {
  const panel = drawPanel();
  app.viewport = { width: 780, height: 620 };
  app.zoom = 2;
  app.overlays = [];
  try {
    panel.openStart({});
    panel.openAccounts();
    panel.showOverlay({ mod: "workbench-confirm", kind: "dialog", width: 460, height: 210 });
    assert.deepEqual(app.overlays.map(({ mod, width, height }) => [mod, width, height]), [
      ["workbench-start", 374, 294], ["workbench-accounts", 374, 294], ["workbench-confirm", 374, 210],
    ]);
  } finally {
    delete app.viewport;
    delete app.zoom;
    app.overlays = [];
  }
});

await testAsync("every popup the sidebar opens gets the open folders, the sessions, the busy agents and the engine's copy", async () => {
  app.home = home;
  app.overlays = [];
  const list = [agent("Lead", main, { status: "working" })];
  await withStandIn("spaces", () => list.map((x) => x.s), () => withStandIn("panes", () => list.flatMap((x) => x.ps), () => {
    const panel = panelOf();
    panel.engine = { copyId: "c1" };
    panel.openStart({ repo: "kit/aspen", path: main, step: "branch" });
  }));
  assert.deepEqual(app.overlays, [{
    mod: "workbench-start", kind: "popup", width: 420, height: 440,
    props: {
      repo: "kit/aspen", path: main, step: "branch", open: [main],
      sessions: [{ path: main, title: "Lead", status: "working", pane: "Lead-p0", space: "Lead" }],
      busy: [{ path: main, cwd: main, status: "working", title: "Lead" }],
      engine: "c1",
    },
  }]);
});

await testAsync("Start and Spaces use the same pin commands under the private root", async () => {
  const { default: RepoStart } = await import("../../herdr-app/mods/repo-start/main.js");
  const previous = { ...app };
  const repo = { key: "kit/aspen", label: "aspen", path: main, pinned: false };
  const calls = [];
  const exec = async (command, args) => {
    assert.equal(command, bin);
    calls.push(args);
    return { code: 0, stdout: args[0] === "--pin" ? "kit/aspen\n"
      : calls.length === 2 ? `kit/aspen\taspen\t${main}\t1\n` : "" };
  };
  await withStandIn("exec", exec, async () => {
    Object.assign(app, { home, requests: {}, notes: [] });
    const cx = context(), panel = new RepoSpaces();
    panel.startData = new StartData();
    const popup = Object.assign(new RepoStart(), {
      step: "repos", filters: { repos: { focus() {}, value: () => "" } }, pendingPins: new Set(),
      repoOrder: [repo], lists: { repos: [repo] }, rows: [{ repo }], at: 0,
    });
    popup.togglePin(repo, cx);
    await cx.settle();
    assert.equal(popup.rows[0].repo.pinned, true);
    assert.ok(app.requests["workbench-start.pinsChanged"]);
    panel.startData.refreshPins(cx);
    await cx.settle();
    assert.deepEqual(panel.startData.pins, [{ key: repo.key, path: repo.path }]);
    panel.togglePin(repo.key, true, cx);
    await cx.settle();
    assert.deepEqual(app.notes, []);
    assert.deepEqual(panel.startData.pins, []);
    assert.deepEqual(calls, [["--pin", repo.key], ["--list", "pins"], ["--unpin", repo.key], ["--list", "pins"]]);
  });
  Object.assign(app, previous);
});

test("Spaces drops pins that escape the configured projects folder", () => {
  const invalid = [
    `kit/here\there\t${home}/outside\t1`,
    `../bad\tbad\t${src}../bad/main\t1`,
    `kit/bad\tbad\t${src}kit/bad/..\t1`,
    `kit/bad\tbad\t${src}kit/bad/main/sub\t1`,
    `kit/bad\tbad\t${main}\t1`,
    `kit/setup\tsetup\t${setup}\t0`,
    `kit/setup\tsetup\t${setup}\t1\textra`,
  ];
  assert.deepEqual(pinnedRepos(invalid.join("\n"), appDir), []);
});

await testAsync("the sidebar retries its first pin read if the helper was not ready", async () => {
  const { exec } = globalThis.herdrStandIn;
  app.home = home;
  try {
    const data = new StartData(), cx = context();
    cx.sleep = async () => {};
    const replies = [{ code: 1 }, { code: 0, stdout: `kit/aspen\taspen\t${main}\t1\n` }];
    globalThis.herdrStandIn.exec = async () => replies.shift();
    data.refreshPins(cx);
    await cx.settle();
    assert.deepEqual(data.pins, [aspenPin]);
  } finally {
    globalThis.herdrStandIn.exec = exec;
  }
});

console.log(`herdr-app workbench-spaces: ${cases} cases passed`);
if (process.argv.includes("--benchmark")) await benchmarkSidebar();

// Keep timings separate from pass/fail checks. These measure the real sidebar
// code with the test host, without touching a user's history, Git or terminals.
async function benchmarkSidebar() {
  const host = globalThis.herdrStandIn;
  host.readTextFile = async () => null;
  const tasks = [];
  let searches = 0, listings = 0;
  host.home = () => home;
  host.layout = () => ({ children: [{ id: "sidebar", size: { px: 300 } }] });
  host.exec = async (cmd, args) => {
    if (cmd === bin && args[0] === "--sessions-batch") listings++;
    if (!cmd.endsWith("/workbench-search")) return { code: 0, stdout: "" };
    const { op } = JSON.parse(args[0]);
    if (op === "query") searches++;
    const data = op === "query" ? { rows: [], counts: { all: 0, running: 0, blocked: 0, completed: 0 } } : {};
    return { code: 0, stdout: JSON.stringify(data) };
  };
  const events = {
    notify() {},
    focus_handle: () => ({ is_focused: () => false, focus() {}, release() {} }),
    spawn(fn) { tasks.push(fn(cx)); },
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
  };
  const { cx, tick: advance } = frameContext(events);
  async function settle() {
    while (tasks.length) await Promise.all(tasks.splice(0));
  }
  for (const n of [17, 50, 200]) {
    const list = Array.from({ length: n }, (_, i) => agent(`Task ${i}`, main, { active: !i, status: "working" }));
    host.spaces = () => list.map((x) => x.s);
    host.panes = () => list.flatMap((x) => x.ps);
    const panel = drawPanel();
    panel.scroll.viewport_size = () => ({ height: 720 });
    const samples = [];
    for (let i = 0; i < 120; i++) {
      const start = performance.now();
      panel.render(cx);
      if (i >= 20) samples.push(performance.now() - start);
      advance();
    }
    samples.sort((a, b) => a - b);
    const order = list.map((x) => x.s.id);
    const commands = moves(order, [...order.slice(1), order[0]]).length;
    console.log(`${n} spaces: render p50 ${samples[49].toFixed(2)} ms, p95 ${samples[94].toFixed(2)} ms, first-to-last moves ${commands}`);
    await settle();
  }

  const history = new SessionHistory("bench");
  history.tracked = new Map();
  listings = 0;
  for (let i = 0; i < 10; i++) {
    history.confirmClosed({ tool: "codex", id: String(i), cwd: main, path: main, folder: main, activeAt: Date.now() }, cx);
  }
  await settle();
  console.log(`10 simultaneous closes without matches: ${listings} history listings`);
  const search = panelOf().results;
  search.open(cx);
  await settle();
  searches = 0;
  for (let i = 1; i <= 20; i++) {
    search.update(cx, "a".repeat(i));
    await Promise.resolve();
  }
  advance();
  await settle();
  search.close();
  console.log(`Queries for 20 search edits: ${searches}`);

  // Sample the periodic callbacks of an idle, visible 200-space sidebar.
  // Start with a settled layout and keep all user data and I/O mocked.
  const panel = new RepoSpaces();
  const intervals = [];
  panel.init({}, { ...cx, spawn() {}, timer: { every: (ms, run) => intervals.push({ ms, run }) } });
  panel.startData.refreshPins = () => {};
  for (let i = 0; i < 2; i++) {
    panel.render(cx);
    advance();
    await settle();
  }
  const start = process.cpuUsage();
  for (const { ms, run } of intervals) {
    for (let t = ms; t <= 60_000; t += ms) run(cx);
  }
  await settle();
  const { user, system } = process.cpuUsage(start);
  console.log(`Idle callbacks per simulated minute: ${((user + system) / 1000).toFixed(2)} ms CPU`);
  console.log(`Peak process RSS: ${(process.resourceUsage().maxRSS / 1024).toFixed(1)} MiB`);
}
