// The worktree commands of the sidebar: they open the workbench-start popup at a worktree's actions or at a clean up,
// and run its requests. Each one reads the worktree and submodule state again under GitEngine's lock before a removal.
import { appHome, exec, home, notify, panes, run, setShared, shared, spaces } from "herdr";
import {
  absolute, failedCommand, gitOf, runGit, settled, warnToast, CONFIRM_TTL, EXPIRED, GH_TIMEOUT, GIT_TIMEOUT, NET_TIMEOUT,
} from "./git-io.js";
import { gitError } from "../../shared/git-state.js";
import { gitArgv, GIT_DIR_ARGS, GIT_READS, MAIN_WORKTREE_ARGS } from "./git-commands.js";
import { capital, errorText, withWarningIcon } from "./toasts.js";
import { githubRemote } from "../../shared/github.js";
import { srcRepo, tilde } from "../../shared/paths.js";
import { checkStaleWorktree, REMOVAL_STATUS, unpushedSubmodules } from "../../shared/removal.js";
import { shownPlace } from "./model.js";
import { terminalList } from "./sessions.js";
import {
  worktreeList, worktreeLabel, worktreeRequestError, seenChanged, removeArgs, wtArgv, deleteRemoteArgs, prArgs, remoteDeleteBlock,
  removeOutcome, removedToast, wtError, needsApproval, HOOKS_ARGS, removeNeedsApproval, approveArgs, submoduleLoss,
  spacesIn, cleanupRemovals, cleanupToast, PR_LIMIT,
} from "./worktree.js";

/** @import { Context } from "gpui-kit" */
/** @import { GitEngine } from "./git.js" */
/** @import { Operation } from "./git-commands.js" */
/** @import { Toast } from "./toasts.js" */
/** @import { Cleanup, CleanupResult, PullRequest, Seen, Worktree, WorktreeRequest } from "./worktree.js" */
/** @typedef {{primary: string, common: string, main: string, target: Worktree, gitDir: string, closing: ReturnType<typeof spacesIn>["close"]}} Plan */
/** @typedef {(plan: Plan) => void} ReserveCheckout */

// A wt remove or its hooks that do not finish in this long fail.
const REMOVE_TIMEOUT = 120_000;
// How long a remove waits for the terminals of the spaces it closed to stop.
const CLOSE_WAIT = 10_000;

// Why a worktree request runs nothing: `reason` ends the warning's title,
// `body`, if any, is its text and `action`, if any, what a click on it runs.
export class Refusal extends Error {
  /** @param {string} reason @param {string} [body] @param {Toast["action"]} [action] */
  constructor(reason, body, action) {
    super(reason);
    this.body = body;
    this.action = action;
  }
}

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
async function inAny(path, commit, refs) {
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
  if (asks === null) throw new Refusal("couldn't check its project hooks", r.stderr.trim().split("\n").pop() || `wt exited with ${r.code}`);
  if (asks) throw new Refusal("a project hook needs approval", "Click to approve it in a terminal, then remove again.", { name: "space.new", args: { folder: primary, machine: "", argv: ["wt", ...approveArgs(primary)] } });
}

// gh lists heads named `branch` in the base repo, including heads from forks.
// A gh that is missing, signed out or fails refuses: no open PR is then sure.
/** @param {string} path @param {string} branch @param {string} repo @param {boolean} [openOnly] @returns {Promise<PullRequest[]>} */
async function pullRequestsOf(path, branch, repo, openOnly = false) {
  const r = await exec("gh", prArgs(branch, repo, openOnly), { cwd: path, timeout: GH_TIMEOUT }).catch(failedCommand);
  let prs = null;
  try {
    prs = r.code === 0 ? JSON.parse(r.stdout) : null;
  } catch {}
  if (!Array.isArray(prs)) throw new Refusal("couldn't check its pull requests", r.stderr.trim().split("\n").pop() || `gh exited with ${r.code}`);
  // A full history page cannot rule out an older open PR.
  if (!openOnly && prs.length >= PR_LIMIT) return prs.concat(await pullRequestsOf(path, branch, repo, true));
  return prs;
}

// Changing branches need not move the original ref, even by one commit.
/** @param {WorktreeRequest} req */
async function selectedTarget(req) {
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
function spacesToClose(path) {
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
  await engine.refuseWorking(target.path, gitDir);
  if (req.action !== "remove") return { primary, common, main, target, gitDir, closing: [] };
  const closing = spacesToClose(target.path);
  await checkRemoveHooks(primary);
  return { primary, common, main, target, gitDir, closing };
}

// Resolve other agents' checkouts before reading what the user approved.
// A lookup can take long enough for the branch or its contents to change.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @returns {Promise<Seen>} */
async function checkedState(engine, req, { primary, common, target, gitDir }) {
  if (req.action === "delete-remote") return { remoteHead: await commitOf(primary, `refs/remotes/${req.remote}/${req.branch}`) };
  const ref = `refs/heads/${req.branch}`;
  if (!target) {
    await selectedTarget(req);
    return { head: await commitOf(primary, ref) };
  }
  await engine.refuseWorking(target.path, gitDir);
  const submodules = await unpushedSubmodules(target.path, gitDir, runGit, (result, op, name) =>
    new Refusal(name === undefined ? "couldn't check its submodules" : `couldn't check submodule ${name}`, gitError(result, op)));
  const status = await exec("env", ["GIT_OPTIONAL_LOCKS=0", ...gitArgv(REMOVAL_STATUS)], { cwd: target.path, timeout: GIT_TIMEOUT });
  if (status.code !== 0) throw new Refusal(gitError(status, "status"));
  const checkout = await runGit(target.path, [...GIT_READS.common, "--absolute-git-dir", "--show-toplevel"]);
  if (checkout.code !== 0 || checkout.stdout !== `${common}\n${gitDir}\n${target.path}\n`) throw new Refusal("the checkout changed");
  const head = await commitOf(primary, ref);
  await selectedTarget(req);
  engine.checkTerminals(target.path);
  return { head, status: status.stdout, submodules };
}

/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {string} label */
export async function checkApproval(engine, req, plan, label) {
  const now = await checkedState(engine, req, plan);
  if (!seenChanged(req, now)) return now;
  const lost = now.submodules?.length && req.accept?.submodules !== true ? `${capital(submoduleLoss(now.submodules))}.` : undefined;
  warnToast(`${label} changed. Check it again.`, lost);
  engine.openStart(actionsProps(req, plan.primary));
  return null;
}

// Closes each space of `closing` (see spacesIn) and waits up to CLOSE_WAIT
// for their terminals to stop, as Herdr's worktree mod does; false when
// they did not.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {Context} cx */
async function closeSpaces(engine, req, { target, gitDir, closing }, cx) {
  const ending = new Set(closing.flatMap((c) => c.terminals));
  for (const { id, terminals } of closing) {
    await engine.refuseWorking(target.path, gitDir);
    await selectedTarget(req);
    engine.checkTerminals(target.path);
    const current = spacesToClose(target.path).find((s) => s.id === id);
    if (!current || current.terminals.length !== terminals.length || terminals.some((t) => !current.terminals.includes(t))) {
      throw new Refusal("its space changed");
    }
    run("space.close", { id, confirmed: true });
  }
  const deadline = Date.now() + CLOSE_WAIT;
  while (ending.size && terminalList().some((t) => t.state === "live" && ending.has(t.address))) {
    if (Date.now() >= deadline) return false;
    await cx.sleep(50);
  }
  return true;
}

/** @param {Plan} plan */
function requireIdle({ target }) {
  if (target && spacesToClose(target.path).length) throw new Refusal("a session is open there");
}

// Removes the worktree or branch of `req` with wt, under the lock that
// runWorktreeRequest() holds, after closing the spaces there, while no agent there
// works or waits, checked again before and after the closes. `now` is the
// fresh read: -f only for changes it found and the request accepts.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {Seen} now @param {string} label @param {Context} cx */
export async function removeWorktree(engine, req, plan, now, label, cx) {
  const { primary, common, target, gitDir, main, closing } = plan;
  if (target && closing.length) {
    if (!(await closeSpaces(engine, req, plan, cx))) throw new Refusal("its sessions haven't stopped yet", "Nothing was removed.");
    // A terminal can write files, switch branches or start a new session as it exits.
    const fresh = await worktreePlan(engine, req);
    if (fresh.common !== common || fresh.gitDir !== gitDir || fresh.main !== main) throw new Refusal("the checkout changed");
    if (fresh.closing.length) throw new Refusal("a session is open there");
    now = await checkApproval(engine, req, fresh, label);
    if (!now) return;
  }
  requireIdle(plan);
  const args = removeArgs(primary, req, Boolean(now.status));
  const r = await engine.runLogged(primary, common, wtArgv(args), REMOVE_TIMEOUT, cx);
  if (r.code === 0) {
    return notify(withWarningIcon(removedToast(req, removeOutcome(r.stdout))));
  }
  engine.noteFailure(primary, common);
  if (!needsApproval(r)) return engine.toastFailure("remove", label, wtError(r));
  // Even a clean worktree can gain unpushed submodule commits before the click.
  notify({
    title: `Remove failed in ${label}`, level: "error",
    body: "A project hook needs approval. Click to confirm the removal again.",
    action: { name: `workbench-spaces.${actionsCommand(engine, req, primary)}` },
  });
}

// Runs the popup's `cleanup` request: one remove request per branch (see
// cleanupRemovals), each through a remove's own refusals and fresh read
// (see cleanOne), under the repo's lock, held once. One toast says what it
// removed and names each branch it kept, with why.
/** @param {GitEngine} engine @param {Cleanup} req @param {Context} cx */
export async function cleanup(engine, req, cx) {
  const invalid = worktreeRequestError(req);
  if (invalid) return warnToast(`Can't clean up merged: ${invalid}`);
  /** @type {CleanupResult[]} */
  const results = [];
  try {
    const r = await runGit(req.primary, GIT_READS.common);
    if (r.code !== 0) throw new Error(gitError(r, "rev-parse"));
    const common = r.stdout.replace(/\n$/, "");
    await withWorktreeLock(engine, req.action, { primary: req.primary, common }, cx, async (reserve) => {
      for (const removal of cleanupRemovals(req)) {
        const { branch, path } = removal;
        try {
          results.push({ branch, path, outcome: await cleanOne(engine, removal, reserve, cx) });
        } catch (e) {
          results.push({ branch, path, reason: errorText(e) });
        }
      }
    });
  } catch (e) {
    if (e instanceof Refusal) return warnToast(`Can't clean up merged: ${e.message}`);
    return warnToast("Can't clean up merged", errorText(e));
  }
  notify(withWarningIcon(cleanupToast(results)));
}

// Removes one branch of a cleanup, the remove request `req`, under the lock
// that cleanup() holds, after the refusals of worktreePlan and the fresh
// read of a remove. It closes no session, so a worktree with one stays.
// Gives wt's branch outcome; a throw says why it stayed.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {ReserveCheckout} reserve @param {Context} cx */
async function cleanOne(engine, req, reserve, cx) {
  const plan = await worktreePlan(engine, req);
  reserve(plan);
  const now = await checkedState(engine, req, plan);
  if (now.submodules?.length) throw new Refusal(submoduleLoss(now.submodules));
  if (seenChanged(req, now)) throw new Refusal("it changed since the list showed");
  requireIdle(plan);
  const r = await engine.runLogged(plan.primary, plan.common, wtArgv(removeArgs(plan.primary, req, Boolean(now.status))), REMOVE_TIMEOUT, cx);
  if (r.code !== 0) throw new Refusal(needsApproval(r) ? "a project hook needs approval" : wtError(r));
  return removeOutcome(r.stdout);
}

// Deletes the remote branch of `req` with --force-with-lease at the commit
// the popup showed, under the lock that runWorktreeRequest() holds: never while a PR
// from it is open, else only when its commit is in the default branch or a
// PR from it that was merged or closed ended at that commit.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {string} label @param {Context} cx */
export async function deleteRemote(engine, req, { primary, common, main }, label, cx) {
  const repo = await githubRemote(exec, primary, req.remote);
  if (!repo) throw new Refusal("fetch and push must name one GitHub repository");
  if (repo !== req.seen.repo) throw new Refusal("the remote changed since review");
  const merged = await inAny(primary, req.seen.remoteHead, [`refs/remotes/${req.remote}/${main}`, `refs/heads/${main}`]);
  const block = remoteDeleteBlock(await pullRequestsOf(primary, req.branch, repo), merged, req.seen.remoteHead);
  if (block) throw new Refusal(block);
  const config = await engine.configOf(primary);
  if (repo !== await githubRemote(exec, primary, req.remote)) throw new Refusal("the remote changed during the PR check");
  const r = await engine.runLogged(primary, common, gitArgv(deleteRemoteArgs(config.ssh, req.remote, req.branch, req.seen.remoteHead)), NET_TIMEOUT, cx);
  if (r.code === 0) return notify({ title: `Deleted ${label}`, level: "success" });
  engine.noteFailure(primary, common);
  engine.toastFailure("delete", label, gitError(r, "push"));
}

// Each popup stores its request under the full command name so another
// sidebar cannot overwrite it. The named copy takes it once,
// and not after CONFIRM_TTL. `worktree-remove` and `worktree-cleanup`, from
// the palette, open the shown checkout's worktree actions and its repo's
// clean up; `worktree-actions-<copyId><n>`, a toast's action (see
// actionsCommand), opens the actions that it names.
/** @param {GitEngine} engine @param {string} command @param {Context} cx */
export function worktreeCommand(engine, command, cx) {
  if (command === "worktree-remove") return openShownActions(engine, cx);
  if (command === "worktree-cleanup") return openShownCleanup(engine, cx);
  if (command.startsWith("worktree-actions-")) {
    const props = engine.takeAction(command);
    if (props && "step" in props) engine.openStart(props);
    return;
  }
  if (command !== `worktree-${engine.copyId}`) return;
  const key = `workbench-spaces.${command}`;
  const req = /** @type {Cleanup | WorktreeRequest} */ (shared(key));
  if (!req) return;
  setShared(key, null);
  const age = Date.now() - req.at;
  if (!Number.isFinite(req.at) || age < 0 || age > CONFIRM_TTL) return warnToast(EXPIRED);
  cx.spawn((cx) => runWorktreeRequest(engine, req, cx));
}

// The shown session's local place, else null after saying none shows.
/** @param {GitEngine} engine */
function shownForWorktree(engine) {
  const view = engine.sidebar(spaces());
  const x = shownPlace(view.items, view.shown);
  if (!x) notify({ title: "No checkout shown", body: "Worktree commands act on the checkout of the shown session.", level: "info" });
  return x;
}

// The popup at the worktree actions of the shown session's checkout.
/** @param {GitEngine} engine @param {Context} cx */
function openShownActions(engine, cx) {
  const x = shownForWorktree(engine);
  if (x) cx.spawn(() => openActions(engine, x.path));
}

// The popup props at the actions of the worktree or branch of the request
// `req` in the repo with the primary checkout `primary`.
/** @param {WorktreeRequest} req @param {string} primary */
function actionsProps(req, primary) {
  return { step: "actions", repo: srcRepo(primary, appHome()), path: primary, worktree: req.path, branch: req.branch };
}

// A command for a toast's action that opens the popup at the actions of
// `req` (see actionsProps) when this copy gets it.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {string} primary */
export function actionsCommand(engine, req, primary) {
  const command = `worktree-actions-${engine.copyId}${++engine.confirmId}`;
  engine.rememberAction(command, actionsProps(req, primary));
  return command;
}

// The popup at the clean up of the shown session's repo.
/** @param {GitEngine} engine @param {Context} cx */
function openShownCleanup(engine, cx) {
  const x = shownForWorktree(engine);
  if (x) cx.spawn(() => openCleanup(engine, x.path));
}

// The popup at the clean up of the repo that holds `path`, with its primary
// checkout, or a warning when it is outside git.
/** @param {GitEngine} engine @param {string} path */
export async function openCleanup(engine, path) {
  let listed;
  try {
    listed = await runGit(path, MAIN_WORKTREE_ARGS);
  } catch (e) {
    listed = failedCommand(e);
  }
  const primary = listed.code === 0 ? worktreeList(listed.stdout)[0]?.path : null;
  if (primary) return engine.openStart({ step: "cleanup", repo: srcRepo(primary, appHome()), path: primary });
  const reason = /not a git repository/i.test(listed.stderr) ? "this folder is not in a git repo" : gitError(listed, "worktree list");
  warnToast(`Can't clean up merged in ${engine.labelOf(path)}: ${reason}`);
}

// The popup at the actions of the worktree that holds `path`, or a warning
// when it is the primary checkout or outside git.
/** @param {GitEngine} engine @param {string} path */
export async function openActions(engine, path) {
  /** @param {string} reason */
  const refuse = (reason) => warnToast(`Can't remove ${engine.labelOf(path)}: ${reason}`);
  let top, dir, common, listed;
  try {
    [top, dir, common, listed] = await settled([["rev-parse", "--show-toplevel"], GIT_DIR_ARGS, GIT_READS.common, MAIN_WORKTREE_ARGS].map((args) => runGit(path, args)));
  } catch (e) {
    return refuse(errorText(e));
  }
  if (top.code !== 0) return refuse(/not a git repository/i.test(top.stderr) ? "this folder is not in a git repo" : gitError(top, "rev-parse"));
  const primary = worktreeList(listed.stdout)[0]?.path;
  if (!primary || dir.stdout === common.stdout) return refuse("it is the primary checkout");
  engine.openStart({ step: "actions", repo: srcRepo(primary, appHome()), path: primary, worktree: top.stdout.replace(/\n$/, "") });
}

// Hold the repo once. A cleanup reserves each checkout in turn, while a
// single request reserves its checkout before the sidebar shows it as busy.
/**
 * @param {GitEngine} engine
 * @param {string} op
 * @param {Plan | Pick<Plan, "primary" | "common">} plan
 * @param {Context} cx
 * @param {(reserve: ReserveCheckout) => Promise<void>} run
 */
async function withWorktreeLock(engine, op, plan, cx, run) {
  const { common, primary } = plan;
  const paths = [primary];
  const busy = "another git operation runs in this repo";
  if (engine.net.has(common) || engine.stashing.has(common)) throw new Refusal(busy);
  /** @type {Operation} */
  const lock = { op, path: primary };
  /** @type {ReserveCheckout} */
  const reserve = (checkout) => {
    if (checkout.common !== common) throw new Refusal("the repository changed");
    if (checkout.gitDir && engine.busy.has(checkout.gitDir)) throw new Refusal(busy);
    if (op === "cleanup" && checkout.closing.length) throw new Refusal("a session is open there");
    if (checkout.target) paths.push(checkout.target.path);
    lock.gitDir = checkout.gitDir ?? undefined;
  };
  if ("gitDir" in plan) reserve(plan);
  engine.net.set(common, lock);
  try {
    cx.notify();
    await run(reserve);
  } finally {
    engine.net.delete(common);
    engine.refreshRepo(common, cx, ...paths);
    cx.notify();
  }
}

// Runs the worktree request `req` (see worktreeRequestError): it refuses
// with a warning, running nothing, for the primary checkout, the default
// branch, a locked worktree, a working or blocked agent there, a space to
// close that also has a terminal elsewhere, a remove hook that needs
// approval, or a git operation running in the repo. Then it holds the
// repo's lock, so fetch, pull, push and sync wait, and reads what the popup
// showed again: a difference, or changes or submodule commits on no remote
// that the request does not accept, runs nothing and opens the popup
// again. A remove closes the idle sessions there and runs wt; a remote
// delete runs git push.
/** @param {GitEngine} engine @param {Cleanup | WorktreeRequest} req @param {Context} cx */
export async function runWorktreeRequest(engine, req, cx) {
  if (req?.action === "cleanup") return cleanup(engine, req, cx);
  const invalid = worktreeRequestError(req);
  const label = invalid ? "worktree" : worktreeLabel(req);
  // A remote branch or a branch with no worktree is deleted; a worktree removed.
  const verb = req?.action === "delete-remote" || (req && !req.path) ? "delete" : "remove";
  try {
    if (invalid) throw new Refusal(invalid);
    const plan = await worktreePlan(engine, req);
    await withWorktreeLock(engine, req.action, plan, cx, async () => {
      const now = await checkApproval(engine, req, plan, label);
      if (!now) return;
      if (req.action === "delete-remote") await deleteRemote(engine, req, plan, label, cx);
      else await removeWorktree(engine, req, plan, now, label, cx);
    });
  } catch (e) {
    if (e instanceof Refusal) warnToast(`Can't ${verb} ${label}: ${e.message}`, e.body, e.action);
    else warnToast(`Can't ${verb} ${label}`, errorText(e));
  }
}
