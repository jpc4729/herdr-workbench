// Real wt in the scratch repos of spaces-host.mjs, for the tests of the worktree commands.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { app, engineRepos, space, withSpaces, withStandIn } from "./spaces-host.mjs";

const { runWorktreeRequest } = await import("../../../herdr-app/mods/spaces/git/worktree-run.js");

// The worktree engine runs real wt; without it on PATH its tests skip.
const hasWt = (() => {
  try {
    execFileSync("wt", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

// The real wt, for a stand-in on the scratch PATH that hands it the rest.
export const realWt = hasWt ? execFileSync("sh", ["-c", "command -v wt"], { encoding: "utf8" }).trim() : null;

export async function withWt(name, fn) {
  await test(name, { skip: !hasWt }, () => engineRepos(async (repos) => {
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
      await runWorktreeRequest(repos.engine, req, repos.cx);
      await repos.cx.settle();
    };
    await fn({ ...repos, worktree, head, status, removal, logged, notes, run });
  }));
}

// Only remote discovery sees GitHub. Git itself pushes to local files.
export function withGithubRemote(dir, fn) {
  const { exec } = globalThis.herdrStandIn;
  return withStandIn("exec", async (cmd, args, opts) => {
    const r = await exec(cmd, args, opts);
    if (args.includes("get-url")) r.stdout = r.stdout.replaceAll(join(dir, "remote.git"), "git@github.com:kit/aspen.git")
      .replaceAll(join(dir, "other.git"), "https://github.com/other/aspen.git");
    return r;
  }, fn);
}

// A space can change its checkout while its terminal shuts down.
export function closingSpace(path, change, fn) {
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
