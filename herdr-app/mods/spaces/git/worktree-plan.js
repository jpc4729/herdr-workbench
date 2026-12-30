// What a removal acts on, read from Git, Worktrunk and GitHub each time, and what makes it stop before anything is lost.
import { exec, home, panes, spaces } from "herdr";
import { tilde } from "../../../shared/paths.js";
import { REMOVAL_STATUS, checkStaleWorktree, unpushedSubmodules } from "../../../shared/git/removal.js";
import { gitError } from "../../../shared/git/state.js";
import { Refusal } from "../toasts.js";
import { checkTerminals, refuseWorking } from "./agents.js";
import { GIT_READS, MAIN_WORKTREE_ARGS, gitArgv } from "./commands.js";
import { GH_TIMEOUT, GIT_TIMEOUT, absolute, failedCommand, gitOf, runGit } from "./io.js";
import { HOOKS_ARGS, PR_LIMIT, approveArgs, prArgs, removeNeedsApproval, spacesIn, worktreeList } from "./worktree.js";

/** @import { GitEngine } from "./engine.js" */
/** @import { PullRequest, Seen, Worktree, WorktreeRequest } from "./worktree.js" */
/** @typedef {{primary: string, common: string, main: string, target: Worktree, gitDir: string, closing: ReturnType<typeof spacesIn>["close"]}} Plan */

// The default branch of the repo with the primary checkout `primary`, as wt
// and the popup name it, or "" when wt can't say.
/** @param {string} primary */
async function defaultBranch(primary) {
  const r = await exec("wt", ["-C", primary, "config", "state", "default-branch", "get"], { cwd: primary, timeout: GIT_TIMEOUT }).catch(/** @returns {null} */ () => null);
  return r?.code === 0 ? r.stdout.trim() : "";
}

// The commit that `ref` names in the repo of `path`, or "" for none.
/** @param {string} path @param {string} ref */
async function commitOf(path, ref) {
  const r = await runGit(path, ["rev-parse", "-q", "--verify", ref]);
  return r.code === 0 ? r.stdout.trim() : "";
}

// Whether `commit` is in any of `refs`, in the repo of `path`.
/** @param {string} path @param {string} commit @param {string[]} refs */
export async function inAny(path, commit, refs) {
  for (const ref of refs) if ((await runGit(path, ["merge-base", "--is-ancestor", commit, ref])).code === 0) return true;
  return false;
}

// Refuses while a remove hook of the repo with the primary checkout
// `primary` needs approval, which wt can't ask for without a terminal: the
// warning's click asks for it in one.
/** @param {string} primary */
async function checkRemoveHooks(primary) {
  const r = await exec("wt", HOOKS_ARGS(primary), { cwd: primary, timeout: GIT_TIMEOUT }).catch(failedCommand);
  const asks = r.code === 0 ? removeNeedsApproval(r.stdout) : null;
  if (asks === null) throw new Refusal("cannot check its project hooks", r.stderr.trim().split("\n").pop() || `wt exited with ${r.code}`);
  if (asks) throw new Refusal("a project hook needs approval", "Click to approve it in a terminal, then remove again.", { name: "space.new", args: { folder: primary, machine: "", argv: ["wt", ...approveArgs(primary)] } });
}

// gh lists heads named `branch` in the base repo, including heads from forks.
// A gh that is missing, signed out or fails refuses: no open PR is then sure.
/** @param {string} path @param {string} branch @param {string} repo @param {boolean} [openOnly] @returns {Promise<PullRequest[]>} */
export async function pullRequestsOf(path, branch, repo, openOnly = false) {
  const r = await exec("gh", prArgs(branch, repo, openOnly), { cwd: path, timeout: GH_TIMEOUT }).catch(failedCommand);
  let prs = null;
  try {
    prs = r.code === 0 ? JSON.parse(r.stdout) : null;
  } catch {}
  if (!Array.isArray(prs)) throw new Refusal("cannot check its pull requests", r.stderr.trim().split("\n").pop() || `gh exited with ${r.code}`);
  // A full history page cannot rule out an older open PR.
  if (!openOnly && prs.length >= PR_LIMIT) return prs.concat(await pullRequestsOf(path, branch, repo, true));
  return prs;
}

// Changing branches need not move the original ref, even by one commit.
/** @param {WorktreeRequest} req */
export async function selectedTarget(req) {
  const listed = await runGit(req.primary, MAIN_WORKTREE_ARGS);
  if (listed.code !== 0) throw new Refusal(gitError(listed, "worktree list"));
  const list = worktreeList(listed.stdout);
  const primary = list[0]?.path;
  if (primary !== req.primary) throw new Refusal("its repo's primary checkout is elsewhere");
  const target = req.path ? list.find((w) => w.path === req.path) : null;
  if (req.path && (!target || target.prunable)) throw new Refusal("it is not a worktree of this repo");
  if (target === list[0]) throw new Refusal("it is the primary checkout");
  if (target && target.branch !== req.branch) throw new Refusal(target.detached ? "it has a detached HEAD" : `it is on ${target.branch} now`);
  if (req.action === "remove" && target && target.locked !== null) throw new Refusal("it is locked", target.locked || undefined);
  // wt deletes the branch of a worktree whose folder is gone, and prunes it.
  if (!req.path && req.action === "remove") {
    for (const w of list.filter((w) => w.branch === req.branch)) {
      if (!w.prunable) throw new Refusal(`it is checked out in ${tilde(w.path, home())}`);
      await checkStaleWorktree(primary, w.path);
    }
  }
  return target;
}

/** @param {string} path */
export function spacesToClose(path) {
  const { close, blocker } = spacesIn(spaces(), panes(), path);
  if (blocker) throw new Refusal(`its space ${blocker.space} also has a terminal in ${blocker.cwd ? tilde(blocker.cwd, home()) : "another folder"}`);
  return close;
}

// What the request `req` acts on, from the engine's own reads, or a
// Refusal: `primary`, the first of git worktree list; `common`, the repo's
// git folder; `target`, the worktree at req.path, if any, and its `gitDir`;
// and `closing`, the spaces that a remove closes (see spacesIn).
/** @param {GitEngine} engine @param {WorktreeRequest} req @returns {Promise<Plan>} */
export async function worktreePlan(engine, req) {
  const { primary } = req;
  const target = await selectedTarget(req);
  const main = await defaultBranch(primary);
  if (!main) throw new Refusal("Worktrunk could not name the default branch");
  if (req.branch === main) throw new Refusal("it is the default branch");
  if (req.action === "delete-remote" && !(await runGit(primary, ["remote"])).stdout.split("\n").includes(req.remote)) throw new Refusal(`${req.remote} is not a remote of this repo`);
  const repo = await runGit(primary, GIT_READS.common);
  if (repo.code !== 0) throw new Refusal(gitError(repo, "rev-parse"));
  const common = absolute(repo.stdout.replace(/\n$/, ""));
  if (!target) return { primary, common, main, target: null, gitDir: null, closing: [] };
  const current = await gitOf(target.path);
  if (!current || current.common !== common || current.branch !== target.branch) throw new Refusal("the checkout changed");
  const { gitDir } = current;
  await refuseWorking(engine, target.path, gitDir);
  if (req.action !== "remove") return { primary, common, main, target, gitDir, closing: [] };
  const closing = spacesToClose(target.path);
  await checkRemoveHooks(primary);
  return { primary, common, main, target, gitDir, closing };
}

// Resolve other agents' checkouts before reading what the user approved.
// A lookup can take long enough for the branch or its contents to change.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @returns {Promise<Seen>} */
export async function checkedState(engine, req, { primary, common, target, gitDir }) {
  if (req.action === "delete-remote") return { remoteHead: await commitOf(primary, `refs/remotes/${req.remote}/${req.branch}`) };
  const ref = `refs/heads/${req.branch}`;
  if (!target) {
    await selectedTarget(req);
    return { head: await commitOf(primary, ref) };
  }
  await refuseWorking(engine, target.path, gitDir);
  const submodules = await unpushedSubmodules(target.path, gitDir, runGit, (result, op, name) =>
    new Refusal(name === undefined ? "cannot check its submodules" : `cannot check submodule ${name}`, gitError(result, op)));
  const status = await exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(REMOVAL_STATUS)], { cwd: target.path, timeout: GIT_TIMEOUT });
  if (status.code !== 0) throw new Refusal(gitError(status, "status"));
  const checkout = await runGit(target.path, [...GIT_READS.common, "--absolute-git-dir", "--show-toplevel"]);
  if (checkout.code !== 0 || checkout.stdout !== `${common}\n${gitDir}\n${target.path}\n`) throw new Refusal("the checkout changed");
  const head = await commitOf(primary, ref);
  await selectedTarget(req);
  checkTerminals(target.path);
  return { head, status: status.stdout, submodules };
}

/** @param {Plan} plan */
export function requireIdle({ target }) {
  if (target && spacesToClose(target.path).length) throw new Refusal("a session is open there");
}
