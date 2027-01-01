// Reads the branch of a checkout, with what it follows.
import { CONFIG_ARGS, repoConfig } from "../../../shared/git/config.js";
import { branchState } from "../../../shared/git/checkout/facts.js";
import { followed, followedArgs, publishTarget } from "../../../shared/git/checkout/state.js";
import { READ } from "../model/git.js";

/** @import { Branch } from "../model/branch.js" */
/** @import { At } from "./git.js" */

/** The branch of the checkout, or null if Git does not answer. @param {At} at @returns {Promise<Branch | null>} */
export async function readBranch({ exec, root, on }) {
  /** @param {string[]} args */
  const git = (args) => exec("git", [...READ, ...args], { cwd: root, on });
  /** An unset config key is a valid answer. @param {string[]} args */
  const output = async (args) => {
    const { code, stdout, stderr } = await git(args);
    if (code !== 0 && !(args[0] === "config" && code === 1)) throw Error(stderr);
    return stdout;
  };
  try {
    const state = await branchState(root, on, git);
    if (!state) return null;
    if (state.detached) {
      const commit = (await output(["rev-parse", "--verify", "HEAD"])).trim();
      return commit ? { ...state, commit, publish: null, hasRemote: false, ffOnly: false } : null;
    }
    const { branch, commit, upstream, ahead, behind } = state, alone = branch && !upstream;
    const remotes = alone ? (await output(["remote"])).split("\n").filter(Boolean) : [];
    return {
      ...state, publish: alone ? publishTarget({ branch, commit, remotes, follows: followed(await output(followedArgs(branch))) }) : null, hasRemote: remotes.length > 0,
      ffOnly: ahead > 0 && behind > 0 && repoConfig(await output(CONFIG_ARGS)).ffOnly, // only then it matters
    };
  } catch {
    return null;
  }
}
