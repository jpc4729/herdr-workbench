// What Git, Worktrunk and GitHub say of a worktree before it goes. What cannot be checked is a Refusal.
import { exec, home } from "herdr";
import { failureOf } from "../../../../shared/errors.js";
import { gitError } from "../../../../shared/git/checkout/state.js";
import { ghError, githubRemote } from "../../../../shared/git/pull/github.js";
import { REMOVAL_STATUS, checkStaleWorktree, unpushedSubmodules } from "../../../../shared/git/removal.js";
import { worktreeList } from "../../../../shared/git/worktrees.js";
import { tilde } from "../../../../shared/paths.js";
import { Refusal } from "../../model/toasts.js";
import { MAIN_WORKTREE_ARGS, gitArgv } from "../model/commands.js";
import { HOOKS_ARGS, PR_LIMIT, approveArgs, prArgs, removeNeedsApproval } from "../model/worktree.js";
import { GH_TIMEOUT, GIT_TIMEOUT, failedCommand, runGit } from "./git.js";

/** @import { PullRequest, WorktreeRequest } from "../model/worktree.js" */

// Refuses while a remove hook of the repo with the primary checkout
// `primary` needs approval, which wt can't ask for without a terminal: the
// warning's click asks for it in one.
/** @param {string} primary */
export async function checkRemoveHooks(primary) {
  const r = await exec("wt", HOOKS_ARGS(primary), { cwd: primary, timeout: GIT_TIMEOUT }).catch(failedCommand);
  const asks = r.code === 0 ? removeNeedsApproval(r.stdout) : null;
  if (asks === null) throw new Refusal("cannot check its project hooks", failureOf(r, `wt exited with ${r.code}`));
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
  if (!Array.isArray(prs)) throw new Refusal("cannot check its pull requests", ghError(r));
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

/** The repository on GitHub that a remote fetches from and pushes to. @param {string} primary @param {string} remote */
export async function githubRepoOf(primary, remote) {
  const repo = await githubRemote(exec, primary, remote);
  if (!repo) throw new Refusal("fetch and push must name one GitHub repository");
  return repo;
}

/** The changes in a worktree, also untracked files. @param {string} path */
export async function removalStatus(path) {
  const status = await exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(REMOVAL_STATUS)], { cwd: path, timeout: GIT_TIMEOUT });
  if (status.code !== 0) throw new Refusal(gitError(status, "status"));
  return status.stdout;
}

/** The submodules with commits that no remote has. @param {string} path @param {string} gitDir */
export const submodulesToLose = (path, gitDir) => unpushedSubmodules(path, gitDir, runGit, (result, op, name) =>
  new Refusal(name === undefined ? "cannot check its submodules" : `cannot check submodule ${name}`, gitError(result, op)));
