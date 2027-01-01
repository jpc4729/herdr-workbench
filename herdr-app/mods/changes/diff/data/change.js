// Stages, unstages or discards one change of a file, if the file is still the one that the user saw.
import { readTextFile, writeTextFile } from "herdr";
import { gitError } from "../../../../shared/git/checkout/state.js";
import { TIMEOUT, entryOf, git } from "../../data/git.js";
import { HERE, READ, STALE } from "../../model/git.js";
import { changePatch, withoutChange } from "../model/change.js";
import { bodyOf, headOf, sidesOf } from "../model/diff.js";
import { fileDiff } from "./diff.js";

/** @import { At, Row } from "../../data/git.js" */
/** The files of this Mac. `write` replaces only `expected`. @typedef {{ read: (path: string) => Promise<string | null>, write: (path: string, text: string, expected: string) => Promise<unknown> }} Disk */

const PATCH_LIMIT = 40_000; // characters: Linux takes 128 KiB in one argument
const MOVED = "The file changed since you chose this, so nothing happened. Look at the diff again.";
const WHOLE = "Use the row of the file in Git.";
const NOT_TEXT = `This file has a part that is not UTF-8 text. ${WHOLE}`;
/** @type {Disk} */
export const DISK = { read: readTextFile, write: writeTextFile };

/** The diff of a changed file, if it is still the one that the user saw. @param {At} at @param {Row & { status: string }} row @param {string} seen */
async function seenDiff(at, row, seen) {
  const entry = await entryOf(at, row.path), letter = row.group === "staged" ? entry?.index : entry?.work;
  if (entry?.submodule || letter === "T") throw Error(`A submodule or a file that became a link has only one change. ${WHOLE}`);
  // A file that is new or gone by now has another kind of patch.
  if (letter === "D") throw Error(`This file was deleted. ${WHOLE}`);
  if (letter !== "M" || entry.conflict) throw Error(MOVED);
  const diff = await fileDiff(at, row);
  if (!seen || bodyOf(diff) !== seen || headOf(diff).some((line) => /^(new|deleted) file mode /.test(line))) throw Error(MOVED);
  return diff;
}

/**
 * Stages or unstages one change of a changed file.
 * @param {At} at @param {Row & { status: string }} row @param {string} seen the diff that the user saw, from its first change on @param {number} number of the change, from 0
 */
export async function toggleChange(at, row, seen, number) {
  const diff = await seenDiff(at, row, seen), back = row.group === "staged", patch = changePatch(diff, number, back), [, old, next] = sidesOf(diff);
  if (/[\0\ufffd]/.test(patch)) throw Error(NOT_TEXT);
  if (patch.length > PATCH_LIMIT) throw Error(`This change is too large to take alone. ${WHOLE}`);
  // Herdr gives a program no input, so a shell does. Git looks for the lines
  // also at other places, so the index must have the file of this diff.
  const script = `patch=$1 object=$2 path=$3; shift 3
[ "$(git ${HERE} --literal-pathspecs ls-files -s -- "$path" | cut -d " " -f 2)" = "$object" ] || exit ${STALE}
printf %s "$patch" | git ${HERE} "$@"`;
  const args = ["-c", "apply.ignoreWhitespace=no", "apply", "--cached", "--whitespace=nowarn", ...(back ? ["-R"] : []), "-"];
  const r = await at.exec("sh", ["-c", script, "changes", patch, back ? next : old, row.path, ...args], { cwd: at.root, on: at.on, timeout: TIMEOUT });
  if (r.code !== 0) throw Error(r.code === STALE ? MOVED : gitError(r, "apply"));
}

/**
 * Takes one change that is not staged out of its file. Git would write the
 * whole file again, so this writes it, and only over the text that it read.
 * @param {At & Disk} at @param {Row & { status: string }} row @param {string} seen as for toggleChange @param {number} number
 */
export async function discardChange(at, row, seen, number) {
  const path = `${at.root}/${row.path}`, text = await at.read(path), diff = await seenDiff(at, row, seen);
  const [, old, , mode] = sidesOf(diff);
  if (mode === "120000") throw Error(`A link has only one change. ${WHOLE}`);
  const [stored, plain] = await Promise.all([[], ["--no-filters"]].map((how) => git(at, ["hash-object", ...how, "--", row.path])));
  // Its old lines can have another form in the folder too, such as a secret that Git must not store.
  const [out, inside] = await Promise.all([["--filters", `--path=${row.path}`], ["blob"]].map((how) => git(at, [...READ, "cat-file", ...how, old])));
  if (stored !== plain || out !== inside) throw Error(`Git changes this file when it stores it, such as its line ends, so one change cannot go alone. ${WHOLE}`);
  if (inside.includes("\ufffd")) throw Error(NOT_TEXT); // its old lines would come back broken
  const next = text === null ? null : withoutChange(text, diff, number);
  if (next === null || await at.read(path) !== text) throw Error(MOVED);
  await at.write(path, next, text);
}
