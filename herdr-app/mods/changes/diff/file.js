// The diff of a file or of a commit as lines, or in words why there are none: for the preview in the panel and for the tab.
import { readTextFile } from "herdr";
import { errorMessage } from "../../../shared/errors.js";
import { addedLines } from "./diff.js";
import { commitDiff, fileDiff, isTracked, sidesOf } from "../git/commands.js";
import { bodyOf } from "./patch.js";

/** @import { At } from "../git/commands.js" */
/** @import { File } from "../git/status.js" */
/** `note` says why there are no lines. `objects` are the Git objects of the two sides. @typedef {{ lines: string[], note: string, objects?: string[], mismatch?: boolean }} Diff */

const BINARY = "Binary file. No preview.", LARGE = "This file is too large for a preview.", EMPTY = "The file is empty.";

/** @param {string} note @returns {Diff} */
const nothing = (note) => ({ lines: [], note });

/** @param {At} at @param {string} path @param {number} limit @returns {Promise<Diff>} */
async function newFile({ root, on }, path, limit) {
  let text;
  try {
    text = await readTextFile(`${root}/${path}`, { on });
  } catch (e) {
    const why = String(e);
    return nothing(/valid UTF-8/.test(why) ? BINARY : /exceeds/.test(why) ? LARGE : `Cannot read this file. ${errorMessage(e)}`);
  }
  return text.includes("\0") ? nothing(BINARY) : text ? { lines: addedLines(text, limit), note: "" } : nothing(EMPTY);
}

/** @param {string} text the diff as Git gives it @param {string} body @param {string} none what to say if there is no diff at all @returns {Diff} */
const shown = (text, body, none) => body ? { lines: body.split("\n"), note: "" } : nothing(!text ? none : /^Binary files /m.test(text) ? BINARY : /^(new|deleted) file mode /m.test(text) ? EMPTY : "Only the mode of the file changed.");

/** @param {At} at @param {Pick<File, "group" | "path" | "status" | "fresh" | "raw">} file @param {number} limit lines @returns {Promise<Diff>} */
export async function readFile(at, file, limit) {
  // A new file can get staged while its diff is open.
  if (file.fresh && !await isTracked(at, file.path)) return newFile(at, file.path, limit);
  // Ask for the object IDs and the patch in the same read. The index can
  // change and change back between the list and the commit, without a watch.
  const diff = (await fileDiff(at, file, Boolean(file.raw))).replace(/\n$/, "");
  const end = file.raw ? diff.indexOf("\0\0") : -1;
  const mismatch = Boolean(file.raw && (end < 0 || diff.slice(0, end) !== file.raw + "\0" + file.path));
  const text = end < 0 ? diff : diff.slice(end + 2);
  return { ...shown(text, bodyOf(text), "This file has no more changes here."), objects: sidesOf(text).slice(1, 3), mismatch };
}

/** @param {At} at @param {string} id @returns {Promise<Diff>} */
export async function readCommit(at, id) {
  const text = (await commitDiff(at, id)).replace(/\n$/, "");
  return shown(text, text, "This commit changes no files.");
}
