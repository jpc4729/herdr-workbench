// Lists the files of a folder and searches their text with rg, on the folder's machine.
import { exec, home } from "herdr";
import { checkoutRoot } from "../../../shared/git/checkout/facts.js";
import { failure, foundLines, listArgs, listOf, textArgs } from "../model/ripgrep.js";

/** @import { List, Place } from "../model/ripgrep.js" */

const TIME = 20_000;
const FOLDERS = 4; // a list can have 6 MB

/** The file names of the last folders that the finder listed, for its next start, which lists them again. @type {Map<string, List>} */
const lists = (/** @type {any} */ (globalThis))[Symbol.for("workbench-find.files")] ??= new Map();

/** @param {Place} place */
const key = ({ root, on }) => JSON.stringify([on, root]);
/** @param {Place} place */
export const savedList = (place) => lists.get(key(place)) ?? null;

/**
 * The folder to search: the repository around `cwd`, else `cwd` itself. Null for the home folder and
 * the folders above it, where a search is slow and makes macOS ask about private folders.
 * @param {string} cwd @param {string | null} on @returns {Promise<string | null>}
 */
export async function rootOf(cwd, on) {
  const root = await checkoutRoot(cwd, on) || cwd;
  if (root === "/" || (!on && `${home()}/`.startsWith(`${root}/`))) return null;
  if (!on) return root;
  const away = await exec("sh", ["-c", 'case "$HOME/" in "$1"/*) exit 1 ;; esac', "home", root], { on });
  return away.code === 0 ? root : null;
}

/** @param {string[]} args @param {string | null} on */
async function output(args, on) {
  const result = await exec("sh", args, { on, timeout: TIME }), problem = failure(result);
  if (problem) throw Error(problem);
  return result.stdout;
}

/** @param {Place} place */
export async function listFiles(place) {
  const list = listOf(await output(listArgs(place.root), place.on));
  lists.delete(key(place)); // the newest goes last
  lists.set(key(place), list);
  if (lists.size > FOLDERS) lists.delete(lists.keys().next().value);
  return list;
}

/** @param {Place} place @param {string} words */
export const searchText = async ({ root, on }, words) => foundLines(await output(textArgs(root, words), on));
