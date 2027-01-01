// Runs Git in a checkout. Each function gets `at`, the checkout and the way to run a program there, so that the tests use
// real repositories. A path from Git can have any character, and it can be a folder that hides other files. So the index
// commands take exact paths, and never a pattern.
import { exec, readTextFile } from "herdr";
import { gitError } from "../../../shared/git/checkout/state.js";
import { entryArgs, readEntry } from "../model/entry.js";
import { HERE, READ } from "../model/git.js";

/** @typedef {{ exec: typeof import("herdr").exec, root: string, on: string | null }} At */
/** @import { Group } from "../../../shared/git/checkout/groups.js" */
/** @typedef {{ group: Group, path: string }} Row */

export const TIMEOUT = 60_000;

/** @param {string} root @param {string | null} on @returns {At} */
export const checkoutAt = (root, on) => ({ exec, root, on });

/** @param {At} at @param {string[]} args @param {number[]} [allowed] exit codes that are an answer too */
export async function git({ exec, root, on }, args, allowed = []) {
  const r = await exec("git", [HERE, ...args], { cwd: root, on, timeout: TIMEOUT });
  if (r.code !== 0 && !allowed.includes(r.code)) throw Error(gitError(r, args.find((arg) => /^[a-z][a-z-]+$/.test(arg))));
  return r.stdout;
}

/** The object that a name stands for, or "" if there is none. A read that fails is an error, because a repository without commits loses other things. @param {At} at @param {string} name */
export const objectOf = async (at, name) => (await git(at, [...READ, "rev-parse", "--verify", "--quiet", `${name}^{commit}`], [1])).trim();

/** What Git says about this path now. @param {At} at @param {string} path */
export const entryOf = async (at, path) => readEntry(await git(at, entryArgs(path)), path);

/** Whether the folder has something with this name, also a link to nothing. @param {At} at @param {string} path */
export async function onDisk({ exec, root, on }, path) {
  return (await exec("sh", ["-c", `[ -e "$1" ] || [ -L "$1" ]`, "changes", `${root}/${path}`], { on })).code === 0;
}

/** The text of a file, or null if it is gone or cannot be read. @param {At} at @param {string} path */
export const textOf = ({ root, on }, path) => readTextFile(`${root}/${path}`, { on }).catch(/** @returns {null} */ () => null);

/** @param {At} at */
export async function checkConflicts(at) {
  // `add` would take a file with conflict marks as resolved, and `reset` would drop the other side.
  if (await git(at, [...READ, "ls-files", "--unmerged", "-z"])) throw Error("Resolve the conflicts first.");
}

/** The staged changes as text, to see if they changed. @param {At} at */
export const stagedNow = (at) => git(at, [...READ, "diff", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", "--ignore-submodules=none"]);
