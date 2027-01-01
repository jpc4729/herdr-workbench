// What a branch follows after its first push, for Push and for the Commit dialog.

/** @import { Target } from "../model/publish.js" */

/**
 * The branch follows what was published. The push worked by now, so this gives a warning and never fails.
 * @param {(args: string[]) => Promise<import("herdr").ExecResult>} run @param {Target} target @returns {Promise<string | null>}
 */
export async function follow(run, { remote, branch }) {
  /** @param {string[]} args */
  const works = async (...args) => (await run(args).catch(/** @returns {null} */ () => null))?.code === 0;
  if (await works("branch", `--set-upstream-to=refs/remotes/${remote}/${branch}`, "--", branch)) return null;
  // A clone that does not fetch this branch has nothing to follow. There `git push -u` writes only these keys, and `followed` in shared/git/checkout/state.js reads them.
  if (await works("config", `branch.${branch}.remote`, remote) && await works("config", `branch.${branch}.merge`, `refs/heads/${branch}`)) return null;
  return `Pushed, but Git could not set the upstream to ${remote}/${branch}.`;
}
