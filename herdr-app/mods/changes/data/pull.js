// Reads the pull request of a checkout. GitHub gets no more reads than from the sidebar.
import { exceptionMessage } from "../../../shared/errors.js";
import { exec } from "herdr";
import { FIELDS, NONE, READING, failedPull, openPull } from "../model/pull.js";
import { DISCOVER, REFRESH, TIMEOUT, prTarget } from "../../../shared/git/pull/target.js";

/** @import { Context, Task } from "gpui-kit" */
/** @import { Pull } from "../model/pull.js" */
/** @import { Target } from "../../../shared/git/pull/target.js" */
/** `ref` is the full name of its branch, and `on` its machine, or null for this one. @typedef {{ root: string, ref: string, on: string | null, git: ReturnType<typeof import("../../../shared/git/checkout/state.js").gitState> & { hasRemote: boolean }, at: number }} PullCheckout */
/** `next`: when a new read is due. @typedef {{ at: number, next: number, pull: Pull, remote?: boolean, ended: boolean, task: Task | null }} Read */

const PULLS = "30"; // forks can have many branches with the same name
const SOON = 5000; // GitHub needs a moment to show a push

/** One answer for each branch, which outlives a panel that closes. @type {Map<string, Read>} */
const reads = (/** @type {any} */ (globalThis))[Symbol.for("workbench.pulls.v1")] ??= new Map();

/** @param {PullCheckout} checkout */
export const checkoutKey = ({ root, ref, on }) => JSON.stringify([on, root, ref]);

/** An answer from before a pause, such as a hidden panel, is too old to show. @param {Read} read */
const isOld = ({ next }) => Date.now() >= next + TIMEOUT;

/** The last answer. @param {PullCheckout} checkout @returns {Pull} */
export function pullOf(checkout) {
  const read = reads.get(checkoutKey(checkout));
  return read && !isOld(read) ? read.pull : READING;
}

/** @param {PullCheckout} checkout */
export function pullDue(checkout) {
  const read = reads.get(checkoutKey(checkout));
  // The panel that started a read can close, which ends it with no answer.
  if (!read || !read.ended && read.task?.is_done()) return true;
  return Date.now() >= read.next && (read.pull.state !== "none" || checkout.at > read.at || (read.remote && Date.now() >= read.next + DISCOVER - REFRESH));
}

/** The branch on GitHub, or null. A new branch that follows `origin/main` is not `main`, so a branch with another name there has no pull request here. Git runs on the machine of the checkout. @param {PullCheckout} checkout @returns {Promise<Target | null>} */
async function targetOf({ root, on, git }) {
  const target = await prTarget(git, root, { on });
  return target?.head === git.branch ? target : null;
}

/** `gh` runs on this computer, where the user is signed in. @param {PullCheckout} checkout @param {Read} read @returns {Promise<Pull>} */
async function ask(checkout, read) {
  const target = await targetOf(checkout);
  read.remote = Boolean(target || checkout.git.pushTarget || checkout.git.hasRemote);
  if (!target) return NONE;
  try {
    const { code, stdout, stderr } = await exec("gh", ["pr", "list", "--state", "open", "--head", target.head, "--json", FIELDS,
      "--limit", PULLS, "--repo", `github.com/${target.repo}`], { timeout: TIMEOUT });
    return code === 0 ? openPull(stdout, target) : failedPull(code, stderr);
  } catch (e) { return failedPull(-1, exceptionMessage(e)); }
}

/** Start a read if one is due. @param {PullCheckout} checkout @param {Pick<Context, "spawn">} cx */
export function refreshPull(checkout, cx) {
  if (!pullDue(checkout)) return;
  /** @type {Read} */
  const read = { at: checkout.at, next: Date.now() + REFRESH, pull: pullOf(checkout), ended: false, task: null };
  for (const [key, old] of reads) if (isOld(old)) reads.delete(key);
  reads.set(checkoutKey(checkout), read);
  read.task = cx.spawn(async () => {
    const pull = await ask(checkout, read);
    // The same answer stays the same object, so that a panel can compare it.
    if (JSON.stringify(pull) !== JSON.stringify(read.pull)) read.pull = pull;
    read.ended = true;
  });
}

/** After a push, the answer is old. @param {PullCheckout} checkout */
export function refreshSoon(checkout) {
  const read = reads.get(checkoutKey(checkout));
  if (read) { read.at = -1; read.next = Math.min(read.next, Date.now() + SOON); }
}
