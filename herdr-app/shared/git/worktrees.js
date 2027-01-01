// The worktrees of a repo, from `git worktree list --porcelain`, and what one can lose.
import { listed } from "../words.js";

/** @typedef {ReturnType<typeof worktreeList>[number]} Worktree */

// With "-z" after them, a path with a line break is safe too. It needs Git 2.36.
export const WORKTREE_ARGS = ["worktree", "list", "--porcelain"];

// The worktrees in that text, with or without "-z", the primary one first.
// `branch` is null when detached or bare, `locked` is the reason of the lock
// ("" for none given), else null, and `prunable` is whether Git would prune
// it, as when its folder was deleted by hand.
/** @param {string} text */
export function worktreeList(text) {
  const end = text.includes("\0") ? "\0" : "\n";
  return text.split(end + end).map((entry) => {
    /** @type {Record<string, string>} */
    const fields = Object.fromEntries(entry.split(end).map((line) => {
      const [name] = line.split(" ", 1);
      return [name, line.slice(name.length + 1)];
    }));
    return {
      path: fields.worktree, branch: fields.branch?.replace(/^refs\/heads\//, "") ?? null,
      bare: "bare" in fields, detached: "detached" in fields, locked: fields.locked ?? null, prunable: "prunable" in fields,
    };
  }).filter((tree) => tree.path);
}

/** Why a worktree stays: commits of its submodules that are only there. @param {{ name: string }[]} submodules */
export const submoduleLoss = (submodules) => `${submodules.length === 1 ? "submodule" : "submodules"} ${listed(submodules.map((s) => s.name))} ${submodules.length === 1 ? "has" : "have"} commits on no remote`;
