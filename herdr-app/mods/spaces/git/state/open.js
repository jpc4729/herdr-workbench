// What a checkout opens in another program, and what it copies.
import { notify } from "herdr";
import { copyText } from "../../../../shared/window/copy.js";
import { openOutside } from "../../../../shared/window/files/outside.js";
import { errorText } from "../../../../shared/errors.js";
import { baseName } from "../../../../shared/paths.js";
import { openOnGitHub } from "../../../../shared/git/pull/github.js";
import { prTarget } from "../../../../shared/git/pull/target.js";
import { gitError } from "../../../../shared/git/checkout/state.js";
import { worktreeList } from "../../../../shared/git/worktrees.js";
import { MAIN_WORKTREE_ARGS } from "../model/commands.js";
import { warnToast } from "../../state/toasts.js";
import { absolute, gitOf, runGit, worktreeRoot } from "../data/git.js";

/** @import { Context } from "gpui-kit" */
/** @import { GitEngine } from "./engine.js" */

/** Says why a program cannot open. @param {string} what as in “Cannot open the PR on GitHub” @param {() => Promise<unknown>} opens */
async function open(what, opens) {
  try {
    await opens();
  } catch (e) {
    notify({ title: `Cannot open ${what}`, body: errorText(e), level: "error" });
  }
}

/** @param {string} path @param {{ number: number | string, repo: string }} pr */
export const browsePr = (path, { number, repo }) =>
  open("the PR on GitHub", () => openOnGitHub(repo, ["view", String(number)], path));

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
export const openInCode = (path) => open("VS Code", async () => openOutside("-a", "Visual Studio Code", await worktreeRoot(path)));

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
  return nameOnly ? baseName(root) || root : root;
}, cx);

/** The repo of a checkout is its main worktree, the primary clone, which Git lists first, also from a linked worktree. @param {string} path @param {Context} cx */
export const copyRepoPath = (path, cx) => copyFrom("repo path", async () => {
  const r = await runGit(path, MAIN_WORKTREE_ARGS);
  if (r.code !== 0) throw new Error(gitError(r, "worktree list"));
  return absolute(worktreeList(r.stdout)[0]?.path ?? "");
}, cx);
