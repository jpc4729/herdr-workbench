// Reads the pull request of a checkout. All panels share one answer for each
// branch, and GitHub gets no more reads than from the sidebar.
import { exec } from "herdr";
import { gitState, trackArgs } from "./git-state.js";
import { FIELDS, NONE, READING, failedPull, openPull } from "./pr.js";
import { REFRESH, TIMEOUT, prTarget } from "./prs.js";

/** @import { Context, Task } from "gpui-kit" */
/** @import { Pull } from "./pr.js" */
/** @import { Target } from "./prs.js" */
/** `ref` is the full name of its branch, and `on` its machine, or null for this one. @typedef {{ root: string, ref: string, on: string | null }} Checkout */
/** `next`: when a new read is due. @typedef {{ next: number, pull: Pull, ended: boolean, task: Task | null }} Read */

const PULLS = "30"; // forks can have many branches with the same name
const SOON = 5000; // GitHub needs a moment to show a push

// The panels are separate mods, but they share the data of one VM.
/** @type {Map<string, Read>} */
const reads = (/** @type {any} */ (globalThis))[Symbol.for("workbench.pulls.v1")] ??= new Map();

/** @param {Checkout} checkout */
export const checkoutKey = ({ root, ref, on }) => JSON.stringify([on, root, ref]);

/** An answer from before a pause, such as a hidden panel, is too old to show. @param {Read} read */
const isOld = ({ next }) => Date.now() >= next + TIMEOUT;

/** The last answer. @param {Checkout} checkout @returns {Pull} */
export function pullOf(checkout) {
  const read = reads.get(checkoutKey(checkout));
  return read && !isOld(read) ? read.pull : READING;
}

/** @param {Checkout} checkout */
export function pullDue(checkout) {
  const read = reads.get(checkoutKey(checkout));
  // The panel that started a read can close, which ends it with no answer.
  return !read || Date.now() >= read.next || !read.ended && Boolean(read.task?.is_done());
}

/** The branch on GitHub, or null. A new branch that follows `origin/main` is not `main`, so a branch with another name there has no pull request here. Git runs on the machine of the checkout. @param {Checkout} checkout @returns {Promise<Target | null>} */
async function targetOf({ root, ref, on }) {
  /** @type {typeof exec} */
  const run = (command, args, options) => exec(command, args, { ...options, on });
  try {
    const { code, stdout } = await run("git", trackArgs(ref), { cwd: root });
    if (code !== 0) return null;
    const git = gitState(ref, stdout), target = await prTarget(git, root, run);
    return target?.head === git.branch ? target : null;
  } catch { return null; }
}

/** `gh` runs on this computer, where the user is signed in. @param {Checkout} checkout @returns {Promise<Pull>} */
async function ask(checkout) {
  const target = await targetOf(checkout);
  if (!target) return NONE;
  try {
    const { code, stdout, stderr } = await exec("gh", ["pr", "list", "--state", "open", "--head", target.head, "--json", FIELDS,
      "--limit", PULLS, "--repo", `github.com/${target.repo}`], { timeout: TIMEOUT });
    return code === 0 ? openPull(stdout, target) : failedPull(code, stderr);
  } catch (e) { return failedPull(-1, e instanceof Error ? e.message : String(e)); }
}

/** Start a read if one is due. @param {Checkout} checkout @param {Pick<Context, "spawn">} cx */
export function refreshPull(checkout, cx) {
  if (!pullDue(checkout)) return;
  /** @type {Read} */
  const read = { next: Date.now() + REFRESH, pull: pullOf(checkout), ended: false, task: null };
  for (const [key, old] of reads) if (isOld(old)) reads.delete(key);
  reads.set(checkoutKey(checkout), read);
  read.task = cx.spawn(async () => {
    const pull = await ask(checkout);
    // The same answer stays the same object, so that a panel can compare it.
    if (JSON.stringify(pull) !== JSON.stringify(read.pull)) read.pull = pull;
    read.ended = true;
  });
}

/** After a push, the answer is old. @param {Checkout} checkout */
export function refreshSoon(checkout) {
  const read = reads.get(checkoutKey(checkout));
  if (read) read.next = Math.min(read.next, Date.now() + SOON);
}
