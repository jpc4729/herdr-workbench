#!/usr/bin/env node
// What the popup reads from Git, Worktrunk and GitHub, most of it in a scratch repo.
import { realWt } from "../../../support/worktrunk.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { lossOf, worktreeRequest } from "../../../../../herdr-app/mods/start/model/actions.js";
import { actionHints, worktreeFacts } from "../../../../../herdr-app/mods/start/model/branches.js";
import { worktreeRequestError } from "../../../../../herdr-app/mods/spaces/git/model/worktree.js";
import { accountsScript, startable } from "../../../support/accounts.mjs";
import { app, open, popupTest, reset, root } from "../support/host.mjs";

const { HINT_READS, actionFacts, branchesOf, cleanupFacts, dropStale } = await import("../../../../../herdr-app/mods/start/data/git.js");

await popupTest("the PR preview asks for the head repository and ignores a fork's merge", async () => {
  let fields, target;
  app.exec = async (_cmd, args) => {
    if (args.includes("get-url")) return { code: 0, stdout: "git@github.com:kit/aspen.git\n", stderr: "" };
    target = args[args.indexOf("--repo") + 1];
    fields = args[args.indexOf("--json") + 1].split(",");
    const fork = { number: 5, state: "MERGED", headRefName: "feat/x", headRefOid: "abc123", isCrossRepository: true };
    return { code: 0, stdout: JSON.stringify([fork]), stderr: "" };
  };
  const prs = await HINT_READS.prs("/r");
  assert.equal(target, "github.com/kit/aspen");
  assert.ok(fields.includes("isCrossRepository"));
  assert.equal(prs.has("feat/x"), false);
});

await popupTest("branch discovery excludes case-insensitive collisions in git order", async () => {
  const refs = [
    "refs/remotes/team/fork/z", "refs/remotes/origin/TRACKED", "refs/remotes/origin/feat/work",
    "refs/remotes/origin/Release", "refs/remotes/origin/solo/x", "refs/remotes/origin/a",
    "refs/remotes/origin/v1", "refs/remotes/origin/alias\trefs/remotes/origin/a",
    "refs/heads/MAIN\t\trefs/remotes/origin/tracked\t[ahead 1]", "refs/heads/Solo",
    "refs/heads/release/v2", "refs/heads/feat-WORK", "refs/tags/Origin/V1",
  ].join("\n");
  const output = {
    worktree: `worktree /r\nbranch refs/heads/main\n\nworktree ${root}/projects/kit/a/FEAT-work\ndetached\n`,
    "for-each-ref": refs, remote: "origin\nteam\nteam/fork\n", config: "true\n",
  };
  app.exec = async (_command, args) => ({ code: 0, stdout: output[args[2]] });
  const list = await branchesOf({ key: "kit/a", path: "/r" });
  assert.deepEqual(list.branches.map((b) => b.branch), ["Solo", "release/v2"]);
  assert.deepEqual(list.remote.map((r) => [r.remote, r.branch]), [["team/fork", "z"], ["origin", "a"]]);
  assert.deepEqual(list.upstreams.get("MAIN"), { remote: "origin", head: "tracked", gone: false, ahead: 1 });
});

await popupTest("the cleanup reads the git of a few merged branches at once, because hundreds would run out of open files", async () => {
  const found = Array.from({ length: 40 }, (_, i) => ({ branch: `feat/b${i}`, path: `/r/b${i}`, kind: "worktree" }));
  let running = 0, most = 0;
  app.exec = async (command, args) => {
    if (command === "/usr/bin/python3" && args.at(-1).endsWith("/modules")) return { code: 0, stdout: "", stderr: "" };
    if (command !== "git") return args.includes("prune") ? { code: 0, stdout: JSON.stringify(found), stderr: "" } : { code: 1, stdout: "", stderr: "" };
    most = Math.max(most, ++running);
    await new Promise((resolve) => setImmediate(resolve));
    running--;
    // No submodules: git config finds no .gitmodules.
    return { code: args.includes("config") ? 1 : 0, stdout: args.includes("--absolute-git-dir") ? "/r/.git\n" : "", stderr: "" };
  };
  const read = await cleanupFacts("/r");
  assert.deepEqual(read.candidates.map((c) => c.branch), found.map((c) => c.branch));
  assert.ok(most > 0 && most < found.length / 2, `${most} at once`);
});

// Real git and wt in a scratch repo `a` on main with one commit of f and g,
// with their own HOME and git config, never a repo of the user's and never the
// network, which wt asks for the default branch of a remote. Without wt
// on PATH the case says so and skips.
async function withRepo(name, fn) {
  if (!realWt) return test(name, { skip: "wt is not on PATH" });
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "workbench-start-")));
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: join(dir, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const sh = (cwd, command, args) => execFileSync(command, args, { cwd, env, encoding: "utf8", stdio: "pipe" });
  const git = (cwd, ...args) => sh(cwd, "git", args);
  const a = join(dir, "a");
  reset();
  app.env = env;
  try {
    git(dir, "init", "-q", "-b", "main", "a");
    writeFileSync(join(a, "f"), "1\n");
    writeFileSync(join(a, "g"), "1\n");
    git(a, "add", "f", "g");
    git(a, "commit", "-qm", "1");
    await test(name, () => fn({ dir, a, git, wt: (...args) => sh(a, "wt", args) }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await withRepo("the popup pins PR reads and remote deletion to the reviewed branch's repository", async ({ a, git }) => {
  git(a, "remote", "add", "fork", "git@github.com:kit/aspen.git");
  git(a, "update-ref", "refs/remotes/fork/main", "HEAD");
  git(a, "branch", "-u", "fork/main");
  const state = await actionFacts(a, { path: a });
  assert.equal(state.repo, "kit/aspen");
  const cached = new Map([["main", { number: 12 }]]);
  const hints = { prs: cached, done: new Set(["prs"]) };
  assert.equal(actionHints(hints, "main", null, state).gh, "checking");
  assert.equal(actionHints(hints, "main", null, { ...state, prs: null }).gh, "missing");
  assert.equal(actionHints(hints, "main", null, { ...state, prs: new Map() }).pr, null);
  git(a, "config", "remote.fork.pushurl", "git@github.com:other/aspen.git");
  assert.equal((await actionFacts(a, { path: a })).repo, null);
  git(a, "config", "--unset", "remote.fork.pushurl");
  git(a, "update-ref", "refs/remotes/fork/other", "HEAD");
  git(a, "branch", "-u", "fork/other");
  assert.equal((await actionFacts(a, { path: a })).remoteHead, "", "do not offer to delete fork/main for a branch tracking fork/other");
});

await withRepo("removal lists every untracked path even if Git hides them by default", async ({ a, git }) => {
  git(a, "config", "status.showUntrackedFiles", "no");
  writeFileSync(join(a, "unfinished"), "keep");
  assert.equal((await actionFacts(a, { path: a })).status, "?? unfinished\n");
});

await withRepo("a missing submodule is safe, an unreadable module directory is not", async ({ a }) => {
  const modules = join(a, ".git/modules");
  writeFileSync(join(a, ".gitmodules"), '[submodule "lib"]\npath = lib\n');
  assert.deepEqual((await actionFacts(a, { path: a })).submodules, []);
  mkdirSync(join(modules, "lib"), { recursive: true });
  chmodSync(modules, 0);
  try {
    await assert.rejects(actionFacts(a, { path: a }), /cannot check submodule lib/);
  } finally {
    chmodSync(modules, 0o700);
  }
});

await withRepo("the removal confirmation identifies every unpushed submodule commit", async ({ dir, a, git }) => {
  const lib = join(a, "lib");
  git(dir, "clone", "-q", a, "source");
  git(a, "-c", "protocol.file.allow=always", "submodule", "add", "-q", join(dir, "source"), "lib");
  git(a, "commit", "-qm", "lib");
  const ids = ["one", "two"].map((message) => {
    git(lib, "commit", "--allow-empty", "-qm", message);
    return git(lib, "rev-parse", "HEAD").trim();
  });
  const state = await actionFacts(a, { path: a });
  const row = { act: "remove", deleteBranch: false };
  const request = worktreeRequest(row, state, lossOf(row, state), 1000);
  assert.deepEqual(request.seen.submodules, [{ name: "lib", ids: ids.sort() }]);
  assert.equal(worktreeRequestError(request), null);
});

await withRepo("a merged worktree with changes reads merged", ({ dir, a, git, wt }) => {
  const old = join(dir, "feat-old");
  git(a, "worktree", "add", "-q", "-b", "feat/old", old);
  writeFileSync(join(a, "f"), "2\n");
  git(a, "commit", "-qam", "2");
  writeFileSync(join(old, "g"), "changed\n");
  writeFileSync(join(old, "u"), "new\n");
  const facts = worktreeFacts(wt("list", "--format=json", "--branches"));
  assert.deepEqual(facts.get("feat/old"), { merged: true, changes: true });
});

// Two branches whose worktree folder was deleted by hand: feat/gone at main's
// commit, so merged, and feat/lost with a commit of its own.
function goneWorktrees({ dir, a, git }) {
  for (const [branch, more] of [["feat/gone", false], ["feat/lost", true]]) {
    const path = join(dir, branch.replace("/", "-"));
    git(a, "worktree", "add", "-q", "-b", branch, path);
    if (more) {
      writeFileSync(join(path, "f"), "lost\n");
      git(path, "commit", "-qam", "lost");
    }
    rmSync(path, { recursive: true });
  }
}

/** The branches of the scratch repo. One account can start. */
async function branches({ a }) {
  const { exec } = app;
  app.exec = async (cmd, args, options) => cmd !== "/usr/bin/python3" || args[1] === "-c" ? exec(cmd, args, options)
    : accountsScript(args.slice(2), { accounts: [startable("claude-work")] });
  const ui = open({ repo: "kit/a", path: a, engine: "c1" });
  await ui.settle();
  return ui;
}

await withRepo("a branch whose worktree folder is gone is merged by git's ancestry in its row, its actions and the cleanup", async (repo) => {
  goneWorktrees(repo);
  const ui = await branches(repo);
  assert.deepEqual(ui.rows(), ["main, primary", "feat/gone, merged, actions ⌘K", "feat/lost, folder gone, actions ⌘K", "New worktree…", "Clean up 1 merged…"]);
  ui.key("down");
  ui.key("cmd-k");
  await ui.settle();
  assert.deepEqual(ui.rows(), ["Delete branch"], "with no question, because nothing is lost");
  ui.key("escape");
  ui.choose("Clean up 1 merged…");
  await ui.settle();
  assert.deepEqual(ui.rows(), ["feat/gone, merged, checked", "Delete 1 branch"]);
  ui.choose("Delete 1 branch");
  assert.deepEqual(app.shared["workbench-spaces.worktree-c1"].branches.map((c) => [c.branch, c.path]), [["feat/gone", null]]);
});

await withRepo("opening a branch whose worktree folder is gone drops only that branch's stale entry first, so wt switch can make it again", async (repo) => {
  goneWorktrees(repo);
  const { a, git } = repo;
  // A worktree moved by hand is prunable too, but its record must survive for `git worktree repair`.
  git(a, "worktree", "add", "-q", "-b", "feat/moved", join(repo.dir, "moved"));
  renameSync(join(repo.dir, "moved"), join(repo.dir, "moved-away"));
  const accounts = async () => {
    const ui = await branches(repo);
    ui.choose("feat/gone");
    await ui.settle();
    return ui;
  };
  const ui = await accounts(), exec = app.exec;
  let closed;
  app.exec = async (cmd, args, options) => {
    const result = await exec(cmd, args, options);
    if (cmd === "/usr/bin/python3" && args.at(-1) === "feat/gone") closed = ui.view.steps.closed;
    return result;
  };
  ui.choose("Claude Code · work");
  await ui.settle();
  assert.equal(closed, false, "closing the popup cancels the task that opens the worktree");
  assert.doesNotMatch(git(a, "worktree", "list", "--porcelain"), /gone\nHEAD/);
  const saved = join(a, ".git/workbench-recovery"), [id] = readdirSync(saved);
  assert.equal(git(a, "--git-dir", join(saved, id), "symbolic-ref", "HEAD").trim(), "refs/heads/feat/gone");
  assert.ok(!readdirSync(join(saved, id)).some(name => name.endsWith(".lock")));
  assert.match(git(a, "worktree", "list", "--porcelain"), /branch refs\/heads\/feat\/moved\nprunable/, "the moved worktree keeps its record");
  assert.deepEqual(app.runs.map(([name, args]) => [name, args.folder, args.argv.slice(2, 5)]), [["space.new", a, ["wt", "switch", "feat/gone"]]]);
});

await withRepo("a stale entry that cannot be dropped opens nothing, and a notice says why", async (repo) => {
  goneWorktrees(repo);
  const ui = await branches(repo);
  ui.choose("feat/gone");
  await ui.settle();
  rmSync(join(repo.a, ".git"), { recursive: true });
  ui.choose("Claude Code · work");
  await ui.settle();
  assert.deepEqual([app.runs, app.notices.map((n) => [n.title, n.level])], [[], [["Cannot open feat/gone", "error"]]]);
});

await withRepo("Escape during the stale check preserves the worktree record", async (repo) => {
  goneWorktrees(repo);
  const ui = await branches(repo), exec = app.exec;
  ui.choose("feat/gone");
  await ui.settle();
  let canceled = false;
  app.exec = async (cmd, args, options) => {
    const result = await exec(cmd, args, options);
    if (cmd === "git" && args.includes("--git-path")) {
      ui.key("escape");
      canceled = true;
    }
    return result;
  };
  ui.choose("Claude Code · work");
  await ui.settle();
  assert.ok(canceled);
  assert.deepEqual(app.runs, []);
  assert.match(repo.git(repo.a, "worktree", "list", "--porcelain"), /branch refs\/heads\/feat\/gone\nprunable/);
});

await withRepo("a moved checkout keeps its staged changes even if the old path is stale", async (repo) => {
  const { dir, a, git } = repo, work = join(dir, "moved");
  git(a, "worktree", "add", "-q", "-b", "feat/moved", work);
  writeFileSync(join(work, "f"), "staged\n");
  git(work, "add", "f");
  renameSync(work, work + "-away");
  const ui = await branches(repo);
  ui.choose("feat/moved");
  await ui.settle();
  ui.choose("Claude Code · work");
  await ui.settle();
  assert.deepEqual(app.runs, []);
  assert.match(app.notices[0].body, /staged/);
  assert.equal(git(work + "-away", "show", ":f"), "staged\n");
});

await withRepo("a worktree restored during the stale check keeps its ignored files", async (repo) => {
  const { dir, a, git } = repo, work = join(dir, "restored");
  git(a, "worktree", "add", "-q", "-b", "feat/restored", work);
  writeFileSync(join(work, ".gitignore"), "ignored\n");
  git(work, "add", ".gitignore");
  git(work, "commit", "-qm", "ignore local file");
  writeFileSync(join(work, "ignored"), "keep");
  renameSync(work, work + "-away");
  const ui = await branches(repo), exec = app.exec;
  ui.choose("feat/restored");
  await ui.settle();
  let restored = false;
  app.exec = async (cmd, args, options) => {
    const result = await exec(cmd, args, options);
    if (cmd === "/usr/bin/python3" && args.includes(work) && !restored) {
      renameSync(work + "-away", work);
      restored = true;
    }
    return result;
  };
  ui.choose("Claude Code · work");
  await ui.settle();
  assert.ok(restored);
  assert.equal(readFileSync(join(work, "ignored"), "utf8"), "keep");
  assert.deepEqual(app.runs, []);
});

for (const during of ["restore", "stage", "lock"]) await withRepo("a last-moment " + during + " keeps the linked worktree record", async ({ dir, a, git }) => {
  const work = join(dir, "during"), moved = work + "-moved";
  git(a, "worktree", "add", "-q", "-b", "feat/late", work);
  const entry = git(work, "rev-parse", "--absolute-git-dir").trim();
  writeFileSync(join(a, ".git/info/exclude"), "ignored\n");
  writeFileSync(join(work, "ignored"), "keep");
  renameSync(work, moved);
  const ready = async () => {
    if (during === "restore") renameSync(moved, work);
    if (during === "stage") {
      writeFileSync(join(moved, "f"), "only copy");
      git(moved, "add", "f");
      rmSync(join(moved, "f"));
    }
    if (during === "lock") writeFileSync(join(entry, "index.lock"), "busy");
    return true;
  };
  const result = await dropStale(a, "feat/late", ready).catch(error => error);
  if (during === "restore") assert.equal(readFileSync(join(work, "ignored"), "utf8"), "keep");
  if (during === "stage") assert.equal(git(moved, "show", ":f"), "only copy");
  if (during === "lock") assert.equal(readFileSync(join(entry, "index.lock"), "utf8"), "busy");
  assert.match(readFileSync(join(entry, "HEAD"), "utf8"), /feat\/late/);
  assert.ok(result instanceof Error);
});
