// Reads the pull request of a checkout. All panels share one answer for each
// branch, and GitHub gets no more reads than from the sidebar.
import { exec } from "herdr";
import { gitState, trackArgs } from "../repo-spaces/git-state.js";
import { FIELDS, NO_BRANCH, READING, failedPull, openPull } from "./pr.js";
import { REFRESH, TIMEOUT, prTarget } from "../repo-spaces/prs.js";

/** @import { Context } from "gpui-kit" */
/** @import { Tree } from "./checks.js" */
/** @import { Pull } from "./pr.js" */
/** @typedef {Map<string, { next: number, pull: Pull }>} Pulls */

const PULLS = "30"; // forks can have many branches with the same name

/** @param {Tree} tree @param {string | null} on */
const keyOf = ({ root, ref }, on) => JSON.stringify([on, root, ref]);

/** @param {Pulls} pulls @param {Tree} tree @param {string | null} on */
export const pullOf = (pulls, tree, on) => pulls.get(keyOf(tree, on))?.pull ?? READING;

/** Git runs on the machine of the checkout, but `gh` on this one, where the user is signed in. @param {Tree} tree @param {string | null} on @returns {Promise<Pull>} */
async function read({ root, ref }, on) {
  if (!ref) return NO_BRANCH;
  /** @type {typeof exec} */
  const run = (command, args, options) => exec(command, args, { ...options, on });
  try {
    const { stdout: track } = await run("git", trackArgs(ref), { cwd: root });
    const target = await prTarget(gitState(ref, track), root, run);
    if (!target) return NO_BRANCH;
    const { code, stdout, stderr } = await exec("gh", ["pr", "list", "--state", "open", "--head", target.head, "--json", FIELDS,
      "--limit", PULLS, "--repo", `github.com/${target.repo}`], { timeout: TIMEOUT });
    return code === 0 ? openPull(stdout, target) : failedPull(code, stderr);
  } catch (e) { return failedPull(-1, e instanceof Error ? e.message : String(e)); }
}

/** Start a read if one is due. @param {Pulls} pulls @param {Tree} tree @param {string | null} on @param {Pick<Context, "spawn">} cx @param {() => void} changed */
export function refreshPull(pulls, tree, on, cx, changed) {
  const key = keyOf(tree, on), now = Date.now(), old = pulls.get(key);
  if (old && now < old.next) return;
  // An answer from before a pause, such as a hidden panel, is too old to show.
  for (const [key, { next }] of pulls) if (now >= next + TIMEOUT) pulls.delete(key);
  const entry = { next: now + REFRESH, pull: pulls.get(key)?.pull ?? READING };
  pulls.set(key, entry);
  if (old && old.pull !== entry.pull) changed();
  cx.spawn(async () => {
    const pull = await read(tree, on), news = JSON.stringify(pull) !== JSON.stringify(entry.pull);
    entry.pull = pull;
    if (news) changed();
  });
}
