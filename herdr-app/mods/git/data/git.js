// The Git config of a checkout, and the log of the commands that Workbench ran.
import { appHome, exec, readTextFile } from "herdr";
import { errorText } from "../../../shared/errors.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { WORKTREE_ARGS, worktreeList } from "../../../shared/git/worktrees.js";
import { logPath } from "../../../shared/paths.js";
import { localValue, parseConfig, readArgs, writeArgs, writeFailed } from "../model/settings.js";

const TIMEOUT = 10_000;

/** Git never waits for a password here. One that cannot start gives exit code -1. @param {string[]} args */
const git = (args) => exec("env", ["GIT_TERMINAL_PROMPT=0", "git", ...args], { timeout: TIMEOUT }).catch((e) => ({ code: -1, stdout: "", stderr: errorText(e) }));

/** The root of the checkout at `folder`, the common Git folder of its repo and how many checkouts share that, or null. @param {string} folder */
export async function findCheckout(folder) {
  const { code, stdout } = await git(["-C", folder, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"]), [root, common] = stdout.trim().split("\n");
  if (code !== 0 || !common) return null;
  const list = await git(["-C", folder, ...WORKTREE_ARGS]);
  return { root, common, count: list.code === 0 ? worktreeList(list.stdout).filter((tree) => !tree.bare).length : 1 };
}

/** @param {string} checkout */
export async function readConfig(checkout) {
  const result = await git(readArgs(checkout));
  if (result.code === 1) return []; // none of the keys is set
  if (result.code !== 0) throw Error(gitError(result, "config"));
  return parseConfig(result.stdout);
}

/** Writes the keys. If one fails, the ones before it get their old values back: half of the keys would be another setting. @param {string} checkout @param {[string, string | null][]} writes */
export async function writeConfig(checkout, writes) {
  const before = writes.length > 1 ? await readConfig(checkout) : [];
  for (const [i, [key, value]] of writes.entries()) {
    const result = await git(writeArgs(checkout, key, value));
    if (!writeFailed(result.code, value)) continue;
    for (const [written] of writes.slice(0, i)) await git(writeArgs(checkout, written, localValue(before, written)));
    throw Error(gitError(result, "config"));
  }
}

export const readLog = () => readTextFile(logPath(appHome()));
