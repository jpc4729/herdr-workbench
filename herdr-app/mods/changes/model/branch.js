// The branch of a checkout, and what its Git actions would do.
import { branchProblem, can, cannot, transfers } from "../../../shared/git/transfers.js";

/** @import { Action, Conflict, GitOp } from "../../../shared/git/menu.js" */
/** @import { gitState, publishTarget } from "../../../shared/git/checkout/state.js" */

/**
 * `publish`: where a branch without an upstream goes. `hasRemote`: the repository has a remote for that. `ffOnly`: a pull only moves the branch forward.
 * @typedef {ReturnType<typeof gitState> & { publish: ReturnType<typeof publishTarget> | null, hasRemote: boolean, ffOnly: boolean }} Branch
 */

/** What the network actions would do, or why they cannot. The sidebar checks the checkout again. @param {Branch} branch @param {Conflict | null} conflict */
export const networkActs = (branch, conflict) => transfers({ ...branch, conflict }, { ffOnly: branch.ffOnly });

/** The Git actions as the menu of the panel shows them. The ones without a state can always run. @param {Branch} branch @param {{ files: number, conflict: Conflict | null, terminal: boolean }} state @returns {Partial<Record<GitOp, Action>>} */
export function actsOf(branch, { files, conflict, terminal }) {
  const finish = branchProblem({ ...branch, conflict }) ?? (!files ? cannot("No changes to commit", "no changes") : !terminal ? cannot("Show a terminal of this checkout first", "no terminal") : can("Review the files, then commit, push or open a pull request"));
  return { ...networkActs(branch, conflict), finish };
}
