// Reads the last commits.
import { logArgs, messageArgs, readCommits, readMessages } from "../model/history.js";
import { READ } from "../model/git.js";
import { git, objectOf } from "./git.js";

/** @import { Commit } from "../model/history.js" */
/** @import { At } from "./git.js" */

/** Earlier messages of this repository, the newest first. @param {At} at @returns {Promise<string[]>} */
export const messages = async (at) => await objectOf(at, "HEAD") ? readMessages(await git(at, messageArgs(100))) : [];

/** The commits that no remote has, as far as the last fetch shows. @param {At} at @param {string} from @param {number} count */
export async function unpushed(at, from, count) {
  const upstream = await objectOf(at, "@{upstream}"); // it can be a local branch
  const out = await git(at, [...READ, "rev-list", "-n", String(count), from, "--not", "--remotes", ...(upstream ? [upstream] : [])]);
  return new Set(out.split("\n").filter(Boolean));
}

/** The last commits. @param {At} at @param {number} count @returns {Promise<{ commits: Commit[], more: boolean }>} */
export async function history(at, count) {
  const head = await objectOf(at, "HEAD");
  if (!head) return { commits: [], more: false };
  const [out, local] = await Promise.all([git(at, logArgs(head, count + 1)), unpushed(at, head, count + 1)]), commits = readCommits(out, local);
  return { commits: commits.slice(0, count), more: commits.length > count };
}
