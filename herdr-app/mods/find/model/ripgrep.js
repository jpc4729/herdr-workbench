// The commands of rg that list the files of a folder and search their text, and what their output says.
import { failureOf } from "../../../shared/errors.js";

/** The folder that the finder searches, and its machine. @typedef {{ root: string, on: string | null }} Place */
/** `cut`: there were more. @typedef {{ names: string[], cut: boolean }} List */
/** @typedef {{ path: string, line: number, column: number, text: string }} Found */

const LIST_BYTES = 6_000_000, TEXT_LINES = 500, FILE_LINES = 100;
const GONE = 3; // the exit code when the folder does not open

// rg skips what Git ignores and .git itself, as VS Code does. It never follows
// a link, and `head` ends it when there is enough. A file that does not open says nothing.
const LIST = 'cd "$1" 2>/dev/null || exit 3; command -v rg >/dev/null || exit 127; rg --files --hidden --glob "!.git" --null --no-messages | head -c "$2"';
const TEXT = 'cd "$1" 2>/dev/null || exit 3; command -v rg >/dev/null || exit 127; rg --null --line-number --column --no-heading --color=never --fixed-strings --smart-case --hidden --glob "!.git" --max-count "$3" --max-columns 400 --max-columns-preview --no-messages -e "$4" -- . | head -n "$2"';

/** The arguments of sh. @param {string} root */
export const listArgs = (root) => ["-c", LIST, "find", root, String(LIST_BYTES)];
/** @param {string} root @param {string} words */
export const textArgs = (root, words) => ["-c", TEXT, "find", root, String(TEXT_LINES), String(FILE_LINES), words];

/** Why a command failed, or "". The exit code is that of `head`, so what rg says counts if it gave nothing. @param {{ code: number, stdout: string, stderr: string }} result */
export function failure(result) {
  const { code } = result;
  if (code === 0 && (result.stdout || !result.stderr)) return "";
  if (code === 127) return "This needs ripgrep. Install the program rg on this computer.";
  if (code === GONE) return "This folder does not open. It can be gone, or you have no permission.";
  return failureOf(result, "The search did not run.");
}

/** @param {string} out @returns {List} */
export function listOf(out) {
  const names = out.split("\0");
  // What follows the last name is empty, or a name that was cut off. The cut can also be just after a name.
  return { names, cut: Boolean(names.pop()) || out.length >= LIST_BYTES };
}

/** The lines of `rg --null --line-number --column --no-heading`. @param {string} out @returns {Found[]} */
export function foundLines(out) {
  const list = [];
  for (const line of out.split("\n")) {
    const end = line.indexOf("\0"), [, row, column, text] = /^(\d+):(\d+):(.*)$/s.exec(line.slice(end + 1)) ?? [];
    // A last line that was cut off, or the end of a name with a line break: rg starts each name with "./".
    if (!line.startsWith("./") || end < 0 || !row) continue;
    // rg counts bytes, the editor letters. The search is for plain text, so the panel finds the letter again.
    list.push({ path: line.slice(2, end), line: Number(row), column: Number(column), text: text.replace(/\r$/, "") });
  }
  return list;
}

/** Whether these are not all lines. @param {Found[]} found */
export function hasMore(found) {
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const { path } of found) counts.set(path, (counts.get(path) ?? 0) + 1);
  return found.length >= TEXT_LINES || [...counts.values()].some((n) => n >= FILE_LINES);
}
