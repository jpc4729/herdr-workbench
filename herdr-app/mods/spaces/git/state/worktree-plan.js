// What a removal acts on, read each time, and what makes it stop before anything is lost.
import { home, panes, spaces } from "herdr";
import { tilde } from "../../../../shared/paths.js";
import { commitOf, defaultBranch } from "../../../../shared/git/removal.js";
import { gitError } from "../../../../shared/git/checkout/state.js";
import { endings } from "../../../../shared/sessions/close.js";
import { Refusal } from "../../model/toasts.js";
import { checkTerminals, refuseWorking } from "./agents.js";
import { absolute, gitOf, runGit } from "../data/git.js";
import { checkRemoveHooks, removalStatus, selectedTarget, submodulesToLose } from "../data/worktree.js";
import { GIT_READS } from "../model/commands.js";
import { spacesIn } from "../model/worktree.js";

/** @import { GitEngine } from "./engine.js" */
/** @import { Worktree } from "../../../../shared/git/worktrees.js" */
/** @import { Seen, WorktreeRequest } from "../model/worktree.js" */
/** @typedef {{primary: string, common: string, main: string, target: Worktree, gitDir: string, closing: ReturnType<typeof spacesIn>["close"]}} Plan */

/** The idle sessions and shells of these spaces can end, but a program there can have unsaved work. @param {string} path */
export function spacesToClose(path) {
  const { close, blocker } = spacesIn(spaces(), panes(), path);
  if (blocker) throw new Refusal(`its space ${blocker.space} also has a terminal in ${blocker.cwd ? tilde(blocker.cwd, home()) : "another folder"}`);
  const running = endings(panes().filter((p) => close.some((space) => space.terminals.includes(p.terminal)))).find((e) => e.busy);
  if (running) throw new Refusal("a program runs there", running.line);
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
  if (req.action === "delete-remote") return { remoteHead: await commitOf(runGit, primary, `refs/remotes/${req.remote}/${req.branch}`) };
  const ref = `refs/heads/${req.branch}`;
  if (!target) {
    await selectedTarget(req);
    return { head: await commitOf(runGit, primary, ref) };
  }
  await refuseWorking(engine, target.path, gitDir);
  const submodules = await submodulesToLose(target.path, gitDir), status = await removalStatus(target.path);
  const checkout = await runGit(target.path, [...GIT_READS.common, "--absolute-git-dir", "--show-toplevel"]);
  if (checkout.code !== 0 || checkout.stdout !== `${common}\n${gitDir}\n${target.path}\n`) throw new Refusal("the checkout changed");
  const head = await commitOf(runGit, primary, ref);
  await selectedTarget(req);
  checkTerminals(target.path);
  return { head, status, submodules };
}

/** @param {Plan} plan */
export function requireIdle({ target }) {
  if (target && spacesToClose(target.path).length) throw new Refusal("a session is open there");
}
