// The push of a branch without an upstream, for Push and for the commit flow. The remote gets it as a new branch, and never
// moves one that it has already. It runs nothing itself: `run` is the way of the caller to run Git in the checkout.
import { sshArgs } from "../checkout/commands.js";

/** @typedef {{ remote: string, branch: string }} Target */

/** Git asks the remote for the branches `refs`. @param {boolean} sshSet @param {string} remote @param {string[]} refs with refs/heads/ */
export const headsArgs = (sshSet, remote, ...refs) => [...sshArgs(sshSet), "ls-remote", "--heads", "--", remote, ...refs];
/** The commit of each branch in the output of headsArgs. @param {string} out @returns {Map<string, string>} */
export const remoteHeads = (out) => new Map(out.split("\n").filter(Boolean).map((row) => {
  const [id, ref] = row.split("\t");
  return [ref, id];
}));

/** Refuses if the remote has a branch of this name: nobody here saw its commits. @param {string} heads the output of headsArgs @param {Target} target */
export function checkNew(heads, { remote, branch }) {
  if (!remoteHeads(heads).has(`refs/heads/${branch}`)) return;
  throw new Error(`${remote} already has a branch “${branch}”. Nothing was pushed. If it is yours, run git push -u ${remote} ${branch} once in a terminal.`);
}

/**
 * Git publishes exactly this commit as `branch`, with no tags. `isNew`: the remote refuses if it has a branch of this name, also one that came a moment ago.
 * @param {boolean} sshSet @param {Target & { commit: string, isNew: boolean }} target
 */
export function publishArgs(sshSet, { remote, branch, commit, isNew }) {
  const ref = `refs/heads/${branch}`;
  // An empty lease needs the branch to be absent at the server.
  return [...sshArgs(sshSet), "-c", `remote.${remote}.mirror=false`, "push", ...(isNew ? [`--force-with-lease=${ref}:`] : []),
    "--no-follow-tags", "--recurse-submodules=check", "--", remote, `${commit}:${ref}`];
}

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
