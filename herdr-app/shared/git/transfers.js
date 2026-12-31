// What a pull, a push and a sync can do in a checkout, and why not. The menus of Spaces and the Git panel have the same rules.
import { total } from "../words.js";

/** @import { Action, Conflict } from "./menu.js" */
/** @import { gitState, publishTarget } from "./checkout/state.js" */
/** `conflict` is a merge or a rebase that waits. `publish` is where a branch without an upstream can go. @typedef {ReturnType<typeof gitState> & { conflict?: Conflict | null, publish?: ReturnType<typeof publishTarget> | null }} Tracked */

/** @param {string} tip @param {string} [hint] @returns {Action} */
export const can = (tip, hint = "") => ({ enabled: true, busy: false, tip, hint });
/** @param {string} tip @param {string} [hint] @returns {Action} */
export const cannot = (tip, hint = tip) => ({ enabled: false, busy: false, tip, hint });

/** @param {number} n */
export const commits = (n) => total(n, "commit");

/** Such as “Merge stopped: 1 file with conflicts”, whoever started it. @param {Conflict} conflict */
const stoppedTip = ({ op, files }) => `${op[0].toUpperCase()}${op.slice(1)} ${files ? `stopped: ${total(files, "file")} with conflicts` : "not finished, with no conflicts left"}`;

/** Why nothing that changes the branch can run, or null. @param {Tracked} git */
export function branchProblem({ conflict, detached }) {
  if (conflict) return cannot(stoppedTip(conflict), conflict.files ? "conflicts" : "not finished");
  return detached ? cannot("Detached HEAD: not on a branch", "detached HEAD") : null;
}

/** Why the branch has no upstream to work with, or null. @param {Tracked} git */
function upstreamProblem({ branch, upstream, gone }) {
  if (!upstream) return cannot(`${branch} has no upstream branch`, "no upstream");
  return gone ? cannot(`${upstream} was deleted upstream`, "upstream deleted") : null;
}

/** @param {string} branch @param {string} remote @param {boolean} known */
const publishAct = (branch, remote, known) => known ? can(`Push ${branch} to ${remote}. This checkout does not fetch that branch, so it has no counts`) : can(`Publish ${branch} to ${remote} as a new branch`, "publish");

/** @param {Tracked} git @param {boolean} ffOnly @param {string | null} fetchedAgo */
function pullOf({ upstream, ahead, behind }, ffOnly, fetchedAgo) {
  if (behind && ahead && ffOnly) return cannot(`Cannot fast-forward: ${ahead === 1 ? "1 local commit isn't" : `${ahead} local commits aren't`} on ${upstream}. Change the pull strategy in the Git settings.`, "cannot fast-forward");
  if (behind) return can(`Pull ${commits(behind)} from ${upstream}`, `↓${behind}`);
  if (ahead) return can(`Nothing to pull as of last fetch · ${ahead} to push`);
  return can(`Up to date with ${upstream} as of last fetch${fetchedAgo ? `, ${fetchedAgo}` : ""}`);
}

/** Why a push cannot go to the upstream, or null. A new branch from origin/main can still follow it, and one click must not change main. @param {Tracked} git */
function targetProblem({ branch, upstream, pushTarget }) {
  if (!pushTarget) return cannot("The upstream is not a remote branch.", "no remote branch");
  return pushTarget.remoteRef !== `refs/heads/${branch}` ? cannot(`The upstream, ${upstream}, has a different branch name. Push it in a terminal.`, "other branch") : null;
}

/**
 * `ffOnly` is the one of repoConfig, and `fetchedAgo` when the repo last fetched.
 * @param {Tracked} git @param {{ ffOnly?: boolean, fetchedAgo?: string | null }} [more] @returns {{ pull: Action, push: Action, sync: Action }}
 */
export function transfers(git, { ffOnly = false, fetchedAgo = null } = {}) {
  const { branch, upstream, ahead, behind, publish } = git, stopped = branchProblem(git), problem = stopped ?? upstreamProblem(git);
  if (problem) {
    const push = stopped || upstream || !publish ? problem : publish.block ? cannot(publish.block, problem.hint) : publishAct(branch, publish.remote, publish.known);
    return { pull: problem, push, sync: problem };
  }
  const pull = pullOf(git, ffOnly, fetchedAgo), target = targetProblem(git);
  return {
    pull,
    push: target ?? (!ahead ? cannot("Nothing to push", "nothing to push") : behind ? cannot(`Pull first: ${upstream} has ${commits(behind)} this branch lacks`, "pull first") : can(`Push ${commits(ahead)} to ${upstream}`, `↑${ahead}`)),
    sync: !pull.enabled ? pull : target ?? can(`Pull from ${upstream}, then push if the pull works`, [ahead && `↑${ahead}`, behind && `↓${behind}`].filter(Boolean).join(" ")),
  };
}
