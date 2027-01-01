// The diff of a file or of a commit as text: what Git is asked, and the parts of what it gives.
import { READ } from "../../model/git.js";

/** @import { Row } from "../../data/git.js" */

// The user's settings must not change what the reader of a diff expects.
const DIFF = ["-U3", "--full-index", "--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];

/** For one row that is not a new file. `raw`: the modes and object IDs come first. @param {Row & { status: string }} row @param {boolean} raw */
export function fileArgs({ group, path, status }, raw) {
  // For a conflict, a plain diff has two columns of marks. Compare with the last commit.
  const from = group === "staged" ? ["--cached"] : status === "!" ? ["HEAD"] : [];
  const identity = raw ? ["--raw", "-z", "--no-abbrev", "--ignore-submodules=none", "--patch"] : [];
  return [...READ, "--literal-pathspecs", "diff", ...from, "--no-renames", ...identity, ...DIFF, "--", path];
}

/** For a merge, the diff with its first parent. @param {string} id */
export const commitArgs = (id) => [...READ, "-c", "log.showRoot=true", "show", "--no-show-signature", "--format=", "-m", "--first-parent", "-M", "-p", ...DIFF, id];

/** The lines of a file's diff before its first change. @param {string} diff as Git gives it */
export function headOf(diff) {
  const lines = diff.split("\n"), first = lines.findIndex((line) => line.startsWith("@@"));
  return first < 0 ? lines : lines.slice(0, first);
}

/** The part of a file's diff that shows, from its first change on. @param {string} diff as Git gives it */
export function bodyOf(diff) {
  return diff.replace(/\n$/, "").split("\n").slice(headOf(diff).length).join("\n");
}

/** After the whole match: the objects of both sides, and the mode if it is the same. @param {string} diff */
export const sidesOf = (diff) => /^index (\w+)\.\.(\w+)(?: (\d+))?$/.exec(headOf(diff).find((line) => line.startsWith("index "))) ?? [];
