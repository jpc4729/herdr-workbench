// Puts files in the index, and takes them out.
import { READ } from "../model/git.js";
import { checkConflicts, entryOf, git, objectOf } from "./git.js";

/** @import { Entry } from "../model/entry.js" */
/** @import { At, Row } from "./git.js" */

export const CHANGED = "The file changed since you chose this. Nothing was discarded.";
export const NESTED = "This folder is a Git repository of its own. Open it in a terminal.";

/** A click on a row of an old list must not mark a conflict as resolved: only a row in Conflicts asks before that. @param {Entry | null} entry @param {Row} row */
function checkRow(entry, { group }) {
  if (entry?.conflict && group !== "conflicts") throw Error("This file has a conflict now, so nothing happened. Look at it in Conflicts.");
}

/** @param {At} at @param {Row} row */
export async function stage(at, row) {
  const { path } = row;
  if (path.endsWith("/")) throw Error(NESTED);
  const entry = await entryOf(at, path);
  if (!entry) return;
  checkRow(entry, row);
  // Git can stage only the commit that a submodule is on.
  if (entry.submodule[1] === "." && entry.work === "M") throw Error("This submodule has changes of its own. Commit them there first.");
  // Without --replace, Git refuses a file in place of a folder that has staged files, and never drops those.
  await git(at, ["update-index", "--add", "--remove", "--", path]);
}

/** @param {At} at @param {Row} row @param {Entry} [expected] what must still be staged, if its text goes away after this */
export async function unstage(at, row, expected) {
  const { path } = row;
  const head = await objectOf(at, "HEAD");
  const tree = head && await git(at, ["--literal-pathspecs", "ls-tree", "-z", "--full-tree", head, "--", path]);
  const old = /^(\d+) (blob|commit) (\w+)\t/.exec(tree), entry = await entryOf(at, path); // the last look before the write
  checkRow(entry, row);
  if (expected && entry?.raw !== expected.raw) throw Error(CHANGED);
  if (old) await git(at, ["update-index", "--add", "--cacheinfo", `${old[1]},${old[3]},${path}`]);
  else await git(at, ["update-index", "--force-remove", "--", path]);
}

/** @param {At} at */
export async function stageAll(at) {
  await checkConflicts(at);
  // Git would store only a link to it. Its row says the same.
  const nested = (await git(at, [...READ, "ls-files", "--others", "--exclude-standard", "-z"])).split("\0").find((path) => path.endsWith("/"));
  if (nested) throw Error(`${nested} is a Git repository of its own. Stage the other files one by one.`);
  await git(at, ["-c", "add.ignoreErrors=false", "add", "-A"]).catch((e) => {
    throw /adding files failed/.test(String(e)) ? Error("Git cannot read one of the files. Stage them one by one to see which.") : e;
  });
}

/** @param {At} at */
export async function unstageAll(at) {
  await checkConflicts(at);
  await git(at, ["reset", "-q", "--", "."]);
}
