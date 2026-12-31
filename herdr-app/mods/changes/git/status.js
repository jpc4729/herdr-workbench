// What the panel knows of a checkout after `git status`: its changed files in their groups, with the lines that each one
// adds and removes.
import { splitStatus } from "../../../shared/git/checkout/letters.js";
import { gitError } from "../../../shared/git/checkout/state.js";
import { GROUPS, rowKey } from "../../../shared/ui/lists/changed-files.js";
import { countArgs, newLines } from "./commands.js";

/** @import { At } from "./commands.js" */
/** @import { Letter } from "../../../shared/git/checkout/letters.js" */
/** @import { Group } from "../../../shared/ui/lists/changed-files.js" */
/** `fresh`: Git does not have the file yet. `raw`: both modes and object IDs of a staged file. @typedef {{ key: string, group: Group, path: string, status: Letter, fresh: boolean, add: number, del: number, binary?: boolean, raw?: string }} File */
/** `total` counts each path once, and `totals` the files of each group, also those that the list leaves out. @typedef {{ files: File[], total: number, totals: Partial<Record<Group, number>> }} Changed */

/** The most entries that the list has. */
const LIMIT = 1000;

/** @param {string} entry @returns {Partial<Record<Group, Letter>>} */
function groupsOf(entry) {
  const { staged, changes } = splitStatus(entry.slice(0, 2));
  return changes === "!" ? { conflicts: "!" } : { ...(staged ? { staged } : {}), ...(changes ? { changes } : {}) };
}

/** @param {At} at @param {string} status the output of `git status --porcelain -z` @returns {Promise<Changed & { stagedPaths: string[] }>} */
export async function readFiles(at, status) {
  const entries = status.split("\0").filter(Boolean), groups = entries.map(groupsOf);
  /** @type {Changed["totals"]} */
  const totals = {};
  for (const group of groups.flatMap((of) => /** @type {Group[]} */ (Object.keys(of)))) totals[group] = (totals[group] ?? 0) + 1;
  // The limit must not hide a conflict or a staged file, because the commit button goes by them.
  /** @param {(typeof groups)[number]} of */
  const first = (of) => Boolean(of.conflicts || of.staged);
  const all = entries.map((entry, i) => ({ entry, of: groups[i] }));
  const shown = all.length > LIMIT ? [...all.filter(({ of }) => first(of)), ...all.filter(({ of }) => !first(of))].slice(0, LIMIT) : all;
  const files = /** @type {Group[]} */ (Object.keys(GROUPS)).flatMap((group) => shown.flatMap(({ entry, of }) => {
    const path = entry.slice(3), letter = of[group];
    return letter ? [/** @type {File} */ ({ key: rowKey(group, path), group, path, status: letter, fresh: entry.startsWith("??"), add: 0, del: 0 })] : [];
  }));
  await count(at, files);
  const stagedPaths = all.filter(({ of }) => of.staged).map(({ entry }) => entry.slice(3));
  return { files, stagedPaths, total: new Set(entries.map((entry) => entry.slice(3))).size, totals };
}

/** @param {At} at @param {File[]} files */
async function count(at, files) {
  for (const staged of [true, false]) {
    const counted = new Map(files.filter((file) => !file.fresh && (file.group === "staged") === staged).map((file) => [file.path, file]));
    if (!counted.size) continue;
    const result = await at.exec("git", countArgs(staged ? "staged" : "changes"), { cwd: at.root, on: at.on });
    if (result.code !== 0) throw Error(gitError(result, "diff"));
    for (const entry of result.stdout.split("\0")) {
      const [add, del, ...parts] = entry.split("\t"), file = counted.get(parts.join("\t"));
      if (file) Object.assign(file, { add: file.add + (Number(add) || 0), del: file.del + (Number(del) || 0), binary: add === "-" });
    }
  }
  const fresh = files.filter((file) => file.fresh && !file.path.endsWith("/")), lines = await newLines(at, fresh.map(({ path }) => path));
  for (const file of fresh) file.add = lines.get(file.path) ?? 0;
}
