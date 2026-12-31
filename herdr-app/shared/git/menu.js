// The Git actions of a checkout. Each has one name, icon and place, in the menu of a row in Spaces, in “…” of the Git
// panel, in the messages about it and in the palette (mods/spaces/mod.json has the same words after “Git: ”).
import { spacesIcon } from "../paths.js";
import { ICON, chromeIcon } from "../ui/icon.js";
import { total } from "../words.js";

/** @import { Context } from "gpui-kit" */
/** @import { Group, Item } from "../ui/layout/menu.js" */
/** `conflicts` shows the files with conflicts. @typedef {"finish" | "sync" | "pull" | "push" | "fetch" | "stash" | "pop" | "abort" | "conflicts" | "output" | "settings"} GitOp */
/** Whether an action can run now. `busy`: it runs now. `tip` says what it would do or why it is off, and `hint` the same in one or two words, at the right in the menu. @typedef {{ enabled: boolean, busy: boolean, tip: string, hint: string }} Action */
/** A merge or a rebase that stopped, and how many files still have conflicts. @typedef {{ op: string, files: number }} Conflict */
/**
 * An action that another mod asks of the sidebar: it puts this in shared("workbench-changes.git") and runs `workbench-spaces.git`, which takes it once.
 * `path` is the root of the checkout, and `branch` (null for a detached HEAD) and `upstream` are what the user saw there. No pull, push or sync runs for
 * another upstream. `above` is the folder of the terminal if the checkout is only below it, and `cwd` the path of the checkout in that folder: an agent there can
 * edit the checkout too, so the question names it.
 * @typedef {{ op: Exclude<GitOp, "finish" | "conflicts">, path: string, branch: string | null, upstream?: string | null, at: number, above?: string, cwd?: string }} GitRequest
 */

/** @type {Record<GitOp, { label: string, icon: string }>} */
export const GIT_ACTIONS = {
  finish: { label: "Commit changes…", icon: spacesIcon("git-commit") },
  sync: { label: "Sync", icon: spacesIcon("arrow-down-up") },
  pull: { label: "Pull", icon: spacesIcon("circle-arrow-down") },
  push: { label: "Push", icon: spacesIcon("circle-arrow-up") },
  fetch: { label: "Fetch all remotes", icon: ICON.refresh },
  stash: { label: "Stash changes", icon: chromeIcon("archive") },
  pop: { label: "Pop stash", icon: spacesIcon("archive-restore") },
  conflicts: { label: "Show conflicts", icon: ICON.warning },
  abort: { label: "Abort", icon: ICON.discard },
  output: { label: "Show Git output", icon: chromeIcon("file-text") },
  settings: { label: "Open Git settings…", icon: chromeIcon("settings") },
};

/** @type {GitOp[]} */
const WORK = ["finish", "sync", "pull", "push", "fetch", "stash", "pop"];
/** What helps while a merge or a rebase waits. Git refuses the others then. @type {GitOp[]} */
const STOPPED = ["conflicts", "abort", "fetch"];

/** Such as “Merge in progress · 1 conflict”. @param {Conflict} conflict */
const conflictTitle = ({ op, files }) => `${op[0].toUpperCase()}${op.slice(1)} in progress · ${files ? total(files, "conflict") : "no conflicts"}`;

/**
 * The groups of a menu: what works on the checkout, then the settings. An action without a state in `acts` can always run. The Git panel (`panel`) shows the
 * conflicts itself, and has the output because its row has no other way to it.
 * @param {{ conflict?: Conflict | null, acts?: Partial<Record<GitOp, Action | null>>, panel?: boolean, choose: (op: GitOp, cx: Context) => void }} menu @returns {Group[]}
 */
export function gitItems({ conflict = null, acts = {}, panel = false, choose }) {
  /** @param {GitOp} op @returns {Item} */
  const item = (op) => {
    const { label, icon } = GIT_ACTIONS[op], act = acts[op];
    return {
      id: op, label: op === "abort" ? `${label} ${conflict?.op}…` : label, icon, run: (cx) => choose(op, cx),
      ...(act ? { hint: act.hint, about: act.tip, off: act.enabled ? "" : act.tip, busy: act.busy } : {}),
    };
  };
  const work = conflict ? [{ heading: conflictTitle(conflict) }, ...STOPPED.filter((op) => op !== "conflicts" || (!panel && conflict.files)).map(item)] : WORK.map(item);
  return [work, [...(panel ? [item("output")] : []), item("settings")]];
}
