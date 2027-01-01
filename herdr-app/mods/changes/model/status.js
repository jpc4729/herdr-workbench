// What `git status` and `git diff` print, as the files of the list.
import { splitStatus } from "../../../shared/git/checkout/letters.js";
import { GROUPS, rowKey } from "../../../shared/git/checkout/groups.js";

/** @import { Letter } from "../../../shared/git/checkout/letters.js" */
/** @import { Group } from "../../../shared/git/checkout/groups.js" */
/** `fresh`: Git does not have the file yet. `raw`: both modes and object IDs of a staged file. @typedef {{ key: string, group: Group, path: string, status: Letter, fresh: boolean, add: number, del: number, binary?: boolean, raw?: string }} File */
/** `total` counts each path once, and `totals` the files of each group, also those that the list leaves out. @typedef {{ total: number, totals: Partial<Record<Group, number>> }} Totals */

/** The most entries that the list has. */
const LIMIT = 1000;

/** @param {string} entry @returns {Partial<Record<Group, Letter>>} */
function groupsOf(entry) {
  const { staged, changes } = splitStatus(entry.slice(0, 2));
  return changes === "!" ? { conflicts: "!" } : { ...(staged ? { staged } : {}), ...(changes ? { changes } : {}) };
}

/** The files of the list, without their lines, and the paths of all staged ones. @param {string} status the output of `git status --porcelain -z` @returns {Totals & { files: File[], stagedPaths: string[] }} */
export function readStatus(status) {
  const all = status.split("\0").filter(Boolean).map((entry) => ({ entry, path: entry.slice(3), of: groupsOf(entry) }));
  /** @type {Totals["totals"]} */
  const totals = {};
  for (const group of all.flatMap(({ of }) => /** @type {Group[]} */ (Object.keys(of)))) totals[group] = (totals[group] ?? 0) + 1;
  /** The limit must not hide a conflict or a staged file, because the commit button goes by them. @param {(typeof all)[number]} one */
  const first = ({ of }) => Boolean(of.conflicts || of.staged);
  const shown = all.length > LIMIT ? [...all.filter(first), ...all.filter((one) => !first(one))].slice(0, LIMIT) : all;
  const files = /** @type {Group[]} */ (Object.keys(GROUPS)).flatMap((group) => shown.flatMap(({ entry, path, of }) => {
    const letter = of[group];
    return letter ? [/** @type {File} */ ({ key: rowKey(group, path), group, path, status: letter, fresh: entry.startsWith("??"), add: 0, del: 0 })] : [];
  }));
  return { files, stagedPaths: all.filter(({ of }) => of.staged).map(({ path }) => path), total: new Set(all.map(({ path }) => path)).size, totals };
}

/** The lines that each path adds and removes. Git names one with a conflict twice. @param {string} out the output of `git diff --numstat -z` @returns {Map<string, { add: number, del: number, binary: boolean }>} */
export function readCounts(out) {
  const lines = new Map();
  for (const entry of out.split("\0").filter(Boolean)) {
    const [add, del, ...parts] = entry.split("\t"), path = parts.join("\t"), before = lines.get(path) ?? { add: 0, del: 0 };
    lines.set(path, { add: before.add + (Number(add) || 0), del: before.del + (Number(del) || 0), binary: add === "-" });
  }
  return lines;
}

/** The modes and object IDs of each staged path. @param {string} out the output of `git diff --cached --raw -z` @returns {Map<string, string>} */
export function readStaged(out) {
  const fields = out.split("\0"), raw = new Map();
  for (let i = 0; i + 1 < fields.length; i += 2) raw.set(fields[i + 1], fields[i]);
  return raw;
}
