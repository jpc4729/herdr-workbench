// The last commits of a branch: what Git is asked and what it says.
import { READ } from "./git.js";

/** @typedef {{ id: string, parents: string[], author: string, at: number, subject: string, pushed: boolean }} Commit */

export const FIRST = "This is the first commit, so there is none to go back to. Amend it instead.";

/** @param {string} head @param {number} count */
export const logArgs = (head, count) => [...READ, "log", "--no-show-signature", "-z", "-n", String(count), "--format=tformat:%H%x00%P%x00%an%x00%at%x00%s", head];

/** @param {string} out @param {Set<string>} local the IDs that no remote has @returns {Commit[]} */
export function readCommits(out, local) {
  const fields = out.split("\0"), commits = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [id, parents, author, seconds, subject] = fields.slice(i, i + 5);
    commits.push({ id, parents: parents.split(" ").filter(Boolean), author, at: Number(seconds) * 1000, subject, pushed: !local.has(id) });
  }
  return commits;
}

/** @param {number} count */
export const messageArgs = (count) => [...READ, "log", "--no-show-signature", "-z", "-n", String(count), "--format=tformat:%B", "HEAD"];

/** Each message once. @param {string} out */
export const readMessages = (out) => [...new Set(out.split("\0").map((text) => text.trim()).filter(Boolean))];
