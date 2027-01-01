// What `git status` says about one path.
import { READ } from "./git.js";

/** One path in `git status`: the letters of the index and of the folder, "." for no change. @typedef {{ raw: string, index: string, work: string, untracked: boolean, conflict: boolean, submodule: string }} Entry */

/** @param {string} path */
export const entryArgs = (path) => [...READ, "--literal-pathspecs", "status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none", "--", path];

/** What Git says about exactly this path, or null for no change. @param {string} out @param {string} path @returns {Entry | null} */
export function readEntry(out, path) {
  /** @type {Entry} */
  const entry = { raw: "", index: ".", work: ".", untracked: false, conflict: false, submodule: "" };
  for (const record of out.split("\0")) {
    const fields = record.split(" "), before = { "1": 8, u: 10, "?": 1 }[fields[0]];
    if (!before || fields.slice(before).join(" ") !== path) continue;
    entry.raw += `${record}\0`;
    if (fields[0] === "?") {
      entry.untracked = true;
      continue;
    }
    [entry.index, entry.work] = fields[1];
    entry.conflict = fields[0] === "u";
    if (fields[2].startsWith("S")) entry.submodule = fields[2];
  }
  return entry.raw ? entry : null;
}
