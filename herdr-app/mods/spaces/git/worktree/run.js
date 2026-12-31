// The worktree commands of the sidebar: they open the workbench-start popup at a worktree's actions or at a clean up,
// and run its requests. Each one reads the worktree and submodule state again under GitEngine's lock before a removal.
import { appHome, exec, notify, run, setShared, shared, spaces } from "herdr";
import { errorText } from "../../../../shared/errors.js";
import { inAny } from "../../../../shared/git/removal.js";
import { srcRepo } from "../../../../shared/paths.js";
import { githubRemote } from "../../../../shared/git/pull/github.js";
import { gitError } from "../../../../shared/git/checkout/state.js";
import { shownPlace } from "../../list/model.js";
import { terminalList } from "../../list/sessions/sessions.js";
import { Refusal, withWarningIcon } from "../../toasts.js";
import { capital } from "../../../../shared/words.js";
import { cannotTitle } from "../actions.js";
import { checkTerminals, refuseWorking } from "../checkout/agents.js";
import { GIT_DIR_ARGS, GIT_READS, MAIN_WORKTREE_ARGS, gitArgv } from "../checkout/commands.js";
import { NET_TIMEOUT, failedCommand, runGit, settled, warnToast } from "../checkout/io.js";
import { CONFIRM_TTL, EXPIRED } from "../questions.js";
import { checkedState, pullRequestsOf, requireIdle, selectedTarget, spacesToClose, worktreePlan } from "./plan.js";
import {
  cleanupRemovals, cleanupToast, deleteRemoteArgs, needsApproval, remoteDeleteBlock, removeArgs, removeOutcome, removedToast, seenChanged,
  submoduleLoss, worktreeLabel, worktreeList, worktreeRequestError, wtArgv, wtError,
} from "./request.js";

/** @import { Context } from "gpui-kit" */
/** @import { GitEngine } from "../engine.js" */
/** @import { Operation } from "../checkout/commands.js" */
/** @import { Cleanup, CleanupResult, Seen, WorktreeRequest } from "./request.js" */
/** @import { Plan } from "./plan.js" */
/** @typedef {(plan: Plan) => void} ReserveCheckout */

// A wt remove or its hooks that do not finish in this long fail.
const REMOVE_TIMEOUT = 120_000;
// How long a remove waits for the terminals of the spaces it closed to stop.
const CLOSE_WAIT = 10_000;

/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {string} label */
async function checkApproval(engine, req, plan, label) {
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
    await refuseWorking(engine, target.path, gitDir);
    await selectedTarget(req);
    checkTerminals(target.path);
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


// Removes the worktree or branch of `req` with wt, under the lock that
// runWorktreeRequest() holds, after closing the spaces there, while no agent there
// works or waits, checked again before and after the closes. `now` is the
// fresh read: -f only for changes it found and the request accepts.
/** @param {GitEngine} engine @param {WorktreeRequest} req @param {Plan} plan @param {Seen} now @param {string} label @param {Context} cx */
async function removeWorktree(engine, req, plan, now, label, cx) {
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
    title: cannotTitle("remove", label), level: "error",
    body: "A project hook needs approval. Click to confirm the removal again.",
    action: { name: `workbench-spaces.${actionsCommand(engine, req, primary)}` },
  });
}

// Runs the popup's `cleanup` request: one remove request per branch (see
// cleanupRemovals), each through a remove's own refusals and fresh read
// (see cleanOne), under the repo's lock, held once. One toast says what it
// removed and names each branch it kept, with why.
/** @param {GitEngine} engine @param {Cleanup} req @param {Context} cx */
async function cleanup(engine, req, cx) {
  const invalid = worktreeRequestError(req);
  if (invalid) return warnToast(`Cannot clean up merged worktrees: ${invalid}`);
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
    if (e instanceof Refusal) return warnToast(`Cannot clean up merged worktrees: ${e.message}`);
    return warnToast("Cannot clean up merged worktrees", errorText(e));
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
async function deleteRemote(engine, req, { primary, common, main }, label, cx) {
  const repo = await githubRemote(exec, primary, req.remote);
  if (!repo) throw new Refusal("fetch and push must name one GitHub repository");
  if (repo !== req.seen.repo) throw new Refusal("the remote changed since review");
  const merged = await inAny(runGit, primary, req.seen.remoteHead, [`refs/remotes/${req.remote}/${main}`, `refs/heads/${main}`]);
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
    const props = engine.questions.take(command);
    if (props && "step" in props) engine.openStart(props);
    return;
  }
  if (command !== `worktree-${engine.questions.copyId}`) return;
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
  const command = `worktree-actions-${engine.questions.nextId()}`;
  engine.questions.remember(command, actionsProps(req, primary));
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
  const reason = /not a git repository/i.test(listed.stderr) ? "this folder is not in a Git repo" : gitError(listed, "worktree list");
  warnToast(`Cannot clean up merged worktrees in ${engine.labelOf(path)}: ${reason}`);
}

// The popup at the actions of the worktree that holds `path`, or a warning
// when it is the primary checkout or outside git.
/** @param {GitEngine} engine @param {string} path */
export async function openActions(engine, path) {
  /** @param {string} reason */
  const refuse = (reason) => warnToast(`Cannot remove ${engine.labelOf(path)}: ${reason}`);
  let top, dir, common, listed;
  try {
    [top, dir, common, listed] = await settled([["rev-parse", "--show-toplevel"], GIT_DIR_ARGS, GIT_READS.common, MAIN_WORKTREE_ARGS].map((args) => runGit(path, args)));
  } catch (e) {
    return refuse(errorText(e));
  }
  if (top.code !== 0) return refuse(/not a git repository/i.test(top.stderr) ? "this folder is not in a Git repo" : gitError(top, "rev-parse"));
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
  const busy = "another Git operation runs in this repo";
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
    if (e instanceof Refusal) warnToast(`Cannot ${verb} ${label}: ${e.message}`, e.body, e.action);
    else warnToast(`Cannot ${verb} ${label}`, errorText(e));
  }
}
