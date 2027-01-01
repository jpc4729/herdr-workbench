// Finds the repository of a folder, or those below it with the number of changed files in each.
import { exec } from "herdr";
import { topOf } from "../../../shared/git/checkout/facts.js";
import { repoStatus } from "../../../shared/git/checkout/refresh.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { MAX, lookArgs, reposIn } from "../model/repos.js";

/** @import { Context } from "gpui-kit" */
/** `name` is the path below the folder. `files` is null if Git cannot tell. @typedef {{ path: string, name: string, files: number | null }} Repo */
/** @import { Request } from "../../../shared/git/checkout/refresh.js" */

const AT_ONCE = 8, TIMEOUT = 10_000;
const NO_REPO = 128; // the exit code of Git outside a repository, and after some other fatal errors

/**
 * The root of the checkout of a folder, or null. `above`: the user opened a repository below that folder. It can go away,
 * and then one around it does not count.
 * @param {{ cwd: string, on: string | null, above?: string }} place
 */
export async function rootOf({ cwd, on, above }) {
  const top = await (above ? exec("git", ["-C", cwd, "rev-parse", "--show-toplevel", "--show-prefix"], { cwd: above, on }) : topOf(cwd, on, true)), end = above ? "\n\n" : "\n";
  if (top.code !== 0 && top.code !== NO_REPO) throw Error(gitError(top, "rev-parse")); // such as a lost connection
  return top.code === 0 && top.stdout.endsWith(end) ? top.stdout.slice(0, -end.length) : null;
}

/**
 * The repositories below `folder`, or null if there are none. The Explorer and Git share each scan of Git.
 * @param {string} folder @param {string | null} on @param {Request} request @param {Context} cx @param {() => boolean} current
 * @returns {Promise<{ repos: Repo[], more: number } | null>}
 */
export async function reposBelow(folder, on, request, cx, current) {
  const { code, stdout } = await exec("sh", lookArgs(folder), { cwd: folder, on, timeout: TIMEOUT });
  const names = code === 0 ? reposIn(stdout) : [], top = folder.endsWith("/") ? folder : `${folder}/`;
  const repos = names.slice(0, MAX).map((name) => /** @type {Repo} */ ({ path: top + name, name, files: null }));
  const waiting = [...repos];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let repo = waiting.shift(); repo && current(); repo = waiting.shift()) {
      const scan = await repoStatus(repo.path, on, request, cx, current);
      if (scan?.status?.code === 0) repo.files = scan.status.stdout.split("\0").filter(Boolean).length;
    }
  }));
  return repos.length ? { repos, more: names.length - repos.length } : null;
}
