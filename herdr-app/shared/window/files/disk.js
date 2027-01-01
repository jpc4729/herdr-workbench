// Where a file really is on the disk of its machine.
import { exec } from "herdr";

// GNU realpath also answers for a file that is not there.
const FOLDER = 2, REAL_PATH = `[ ! -d "$1" ] || exit ${FOLDER}; [ -e "$1" ] && realpath "$1"`;

/** @param {string} path @param {string | null} on @param {number} [timeout] */
const lookUp = (path, on, timeout) => exec("sh", ["-c", REAL_PATH, "sh", path], { on, ...(timeout ? { timeout } : {}) });

/** The path without links, or null if no file is there. @param {string} path @param {string | null} on */
export async function realPath(path, on) {
  const { code, stdout } = await lookUp(path, on);
  if (code === FOLDER) throw Error("This is a folder, not a file."); // such as a submodule in Git
  return code === 0 ? stdout.replace(/\n$/, "") : null;
}

/** Also false if the machine does not answer in time. @param {string} path @param {string | null} on @param {number} timeout in ms */
export const exists = (path, on, timeout) => lookUp(path, on, timeout).then(({ code }) => code === 0, () => false);
