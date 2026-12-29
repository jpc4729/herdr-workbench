// Lists the files of a folder and searches their text with rg, on the folder's machine.
import { exec, home } from "herdr";
import { foundLines } from "./model.js";

/** @import { Found } from "./model.js" */

const LIST_BYTES = 6_000_000, TEXT_LINES = 500, FILE_LINES = 100;
const LIST_TIME = 20_000, TEXT_TIME = 20_000;
const GONE = 3; // the exit code when the folder does not open

/** `cut`: there were more. @typedef {{ names: string[], cut: boolean }} List */
/** The file names of each folder that the finder listed, for its next start. @type {Map<string, List>} */
const lists = (/** @type {any} */ (globalThis))[Symbol.for("workbench-find.files")] ??= new Map();

/** @param {{ root: string, on: string | null }} place */
const key = ({ root, on }) => JSON.stringify([on, root]);
/** @param {{ root: string, on: string | null }} place */
export const savedList = (place) => lists.get(key(place)) ?? null;

// rg skips what Git ignores and .git itself, as VS Code does. It never follows
// a link, and `head` ends it when there is enough.
const LIST = 'cd "$1" 2>/dev/null || exit 3; command -v rg >/dev/null || exit 127; rg --files --hidden --glob "!.git" --null 2>/dev/null | head -c "$2"';
const TEXT = 'cd "$1" 2>/dev/null || exit 3; command -v rg >/dev/null || exit 127; rg --null --line-number --column --no-heading --color=never --fixed-strings --smart-case --hidden --glob "!.git" --max-count "$3" --max-columns 400 --max-columns-preview -e "$4" -- . 2>/dev/null | head -n "$2"';

/** @param {{ code: number, stderr: string }} result */
function check({ code, stderr }) {
  if (code === 127) throw Error("This needs ripgrep. Install the program rg on this computer.");
  if (code === GONE) throw Error("This folder does not open. It can be gone, or you have no permission.");
  if (code !== 0) throw Error(stderr.trim() || "The search did not run.");
}

/**
 * The folder to search: the repository around `cwd`, else `cwd` itself. Null for the home folder and
 * the folders above it, where a search is slow and makes macOS ask about private folders.
 * @param {string} cwd @param {string | null} on @returns {Promise<string | null>}
 */
export async function rootOf(cwd, on) {
  const result = await exec("git", ["rev-parse", "--show-toplevel"], { cwd, on }).catch(/** @returns {null} */ () => null);
  const root = result?.code === 0 && result.stdout.replace(/\n$/, "") || cwd;
  if (root === "/" || (!on && `${home()}/`.startsWith(`${root}/`))) return null;
  if (!on) return root;
  const away = await exec("sh", ["-c", 'case "$HOME/" in "$1"/*) exit 1 ;; esac', "home", root], { on });
  return away.code === 0 ? root : null;
}

/** @param {{ root: string, on: string | null }} place @returns {Promise<List>} */
export async function listFiles(place) {
  const result = await exec("sh", ["-c", LIST, "find", place.root, String(LIST_BYTES)], { on: place.on, timeout: LIST_TIME });
  check(result);
  const names = result.stdout.split("\0");
  // What follows the last name is empty, or a name that was cut off. The cut can also be just after a name.
  const list = { names, cut: Boolean(names.pop()) || result.stdout.length >= LIST_BYTES };
  lists.set(key(place), list);
  return list;
}

/** @param {{ root: string, on: string | null }} place @param {string} words @returns {Promise<{ found: Found[], more: boolean }>} */
export async function searchText({ root, on }, words) {
  const result = await exec("sh", ["-c", TEXT, "find", root, String(TEXT_LINES), String(FILE_LINES), words], { on, timeout: TEXT_TIME });
  check(result);
  const found = foundLines(result.stdout);
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { path } of found) counts.set(path, (counts.get(path) ?? 0) + 1);
  return { found, more: found.length >= TEXT_LINES || [...counts.values()].some((n) => n >= FILE_LINES) };
}
