// Reads and writes the files on disk. A note must be a real file in the notes folder, also after it opened.
import { exec, readTextFile, writeTextFile } from "herdr";
import { checkNote, makeFolder } from "../../../shared/notes/folder.js";

/** `on` is its machine, or null for this one. @typedef {{ path: string, on: string | null, note: boolean }} Place */

/** The text, or null if there is no file. @param {Place} file */
export async function readFile({ path, on, note }) {
  if (note) await checkNote(path);
  const text = await readTextFile(path, { on });
  if (text?.includes("\0")) throw Error("This is not a text file. Open it in another app.");
  return text;
}

/** @param {Place} file @param {string} text @param {string | null} expected what the file must have now, or null to create it */
export async function writeFile({ path, note }, text, expected) {
  if (note) {
    if (expected === null) await makeFolder();
    await checkNote(path);
  }
  await writeTextFile(path, text, expected);
}

/** @param {string} path */
export const isReadOnly = async (path) => (await exec("test", ["-e", path, "-a", "!", "-w", path])).code === 0;

/** Whether a path is a text that the editor can show. @param {string} path */
export async function isText(path) {
  if ((await exec("test", ["-f", path])).code !== 0) return false;
  try {
    return await readFile({ path, on: null, note: false }) !== null;
  } catch {
    return false; // not UTF-8, over 1 MiB, or not readable
  }
}
