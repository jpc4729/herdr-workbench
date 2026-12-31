// What a checkout opens in another program, and what it copies.
import { exec, notify } from "herdr";
import { copyText } from "../../../shared/window/copy.js";
import { errorText } from "../../../shared/errors.js";
import { prTarget } from "../../../shared/git/pull/list.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { MAIN_WORKTREE_ARGS, mainWorktree } from "./checkout/commands.js";
import { GH_TIMEOUT, GIT_TIMEOUT, absolute, gitOf, runGit, warnToast, worktreeRoot } from "./checkout/io.js";

/** @import { Context } from "gpui-kit" */
/** @import { GitEngine } from "./engine.js" */

/** Runs a program that only has to start, and says why it cannot. @param {string} what as in “Cannot open the PR on GitHub” @param {() => Promise<string[]>} command @param {Parameters<typeof exec>[2]} options */
async function start(what, command, options) {
  try {
    const [program, ...args] = await command(), r = await exec(program, args, options);
    if (r.code !== 0) throw new Error(r.stderr.trim() || `${program.split("/").pop()} exited with ${r.code}`);
  } catch (e) {
    notify({ title: `Cannot ${what}`, body: errorText(e), level: "error" });
  }
}

/** @param {string} path @param {{ number: number | string, repo: string }} pr */
export const browsePr = (path, { number, repo }) =>
  start("open the PR on GitHub", async () => ["gh", "pr", "view", String(number), "--web", "--repo", `github.com/${repo}`], { cwd: path, timeout: GH_TIMEOUT });

/** Opens exactly what the menu showed, even if gh defaults to another repo. @param {GitEngine} engine @param {string} path @param {ReturnType<GitEngine["prOf"]>} selected */
export async function viewPr(engine, path, selected) {
  try {
    const target = await prTarget(await gitOf(path), path);
    if (!selected || target?.repo !== selected.repo || target?.head !== selected.head || engine.prOf(path)?.number !== selected.number) {
      return warnToast("The checkout or PR changed. Open the menu again.");
    }
  } catch (e) {
    return notify({ title: "Cannot check the PR on GitHub", body: errorText(e), level: "error" });
  }
  await browsePr(path, selected);
}

/** @param {string} path */
export const openInCode = (path) => start("open VS Code", async () => ["/usr/bin/open", "-a", "Visual Studio Code", await worktreeRoot(path)], { timeout: GIT_TIMEOUT });

/** Copies the text that `read` gives, and says why it cannot. @param {string} what the noun for the notice, such as “path” @param {() => Promise<string>} read @param {Context} cx */
async function copyFrom(what, read, cx) {
  try {
    copyText(cx, what, await read());
  } catch (e) {
    notify({ title: `Cannot copy the ${what}`, body: errorText(e), level: "error" });
  }
}

/** @param {string} path @param {boolean} nameOnly @param {Context} cx */
export const copyWorktree = (path, nameOnly, cx) => copyFrom(nameOnly ? "name" : "path", async () => {
  const root = await worktreeRoot(path);
  return nameOnly ? root.split("/").pop() || root : root;
}, cx);

/** The repo of a checkout is its main worktree, the primary clone, which Git lists first, also from a linked worktree. @param {string} path @param {Context} cx */
export const copyRepoPath = (path, cx) => copyFrom("repo path", async () => {
  const r = await runGit(path, MAIN_WORKTREE_ARGS);
  if (r.code !== 0) throw new Error(gitError(r, "worktree list"));
  return absolute(mainWorktree(r.stdout));
}, cx);
